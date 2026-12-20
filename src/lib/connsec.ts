import { blockedByClient, cfTrace, fetchWithTimeout, sleep } from './net'

export type CheckId = 'tls' | 'h3' | 'ech' | 'pq' | 'dnssec' | 'rpki'
export type Verdict = 'pass' | 'fail' | 'unknown'
export interface CheckResult {
  verdict: Verdict
  /** Raw observation shown next to the verdict (negotiated protocol, key exchange, network name…) */
  value?: string
}

export const CHECK_IDS: CheckId[] = ['tls', 'h3', 'ech', 'pq', 'dnssec', 'rpki']

const UNKNOWN: CheckResult = { verdict: 'unknown' }

/**
 * crypto.cloudflare.com publishes an ECH config in its HTTPS DNS record, so its trace
 * tells whether this browser really used ECH (sni=encrypted), plus the negotiated TLS
 * version and key exchange. The trace is shared by three checks, so it is fetched once.
 */
async function tlsChecks(): Promise<Pick<Record<CheckId, CheckResult>, 'tls' | 'ech' | 'pq'>> {
  let t: Record<string, string>
  try {
    t = await cfTrace('crypto.cloudflare.com')
  } catch {
    return { tls: UNKNOWN, ech: UNKNOWN, pq: UNKNOWN }
  }
  return {
    tls: t.tls ? { verdict: t.tls === 'TLSv1.3' ? 'pass' : 'fail', value: t.tls } : UNKNOWN,
    ech: t.sni ? { verdict: t.sni === 'encrypted' ? 'pass' : 'fail', value: `SNI: ${t.sni}` } : UNKNOWN,
    // Hybrid groups are named X25519MLKEM768, SecP256r1MLKEM768, X25519Kyber768Draft00…
    pq: t.kex ? { verdict: /mlkem|kyber/i.test(t.kex) ? 'pass' : 'fail', value: t.kex } : UNKNOWN,
  }
}

/**
 * A browser learns that a site speaks HTTP/3 from its HTTPS DNS record or from an
 * Alt-Svc header, so the first request to a host often still goes over HTTP/2.
 * Ask a few HTTP/3-enabled hosts, some of them twice, and pass on the first http/3.
 */
async function h3Check(): Promise<CheckResult> {
  const hosts = ['cloudflare-quic.com', location.host, 'cloudflare-quic.com', 'www.cloudflare.com', location.host]
  const seen = new Set<string>()
  for (const [i, host] of hosts.entries()) {
    if (i > 0) await sleep(400)
    try {
      const { http } = await cfTrace(host, 6000)
      if (!http) continue
      if (http === 'http/3') return { verdict: 'pass', value: http }
      seen.add(http)
    } catch {
      /* local dev has no same-origin trace; a blocked host just does not count */
    }
  }
  return seen.size ? { verdict: 'fail', value: [...seen].join(', ') } : UNKNOWN
}

const loads = (url: string, timeout: number) =>
  fetchWithTimeout(url, { mode: 'no-cors', timeout, referrerPolicy: 'no-referrer' }).then(
    () => true,
    () => false,
  )

/**
 * Each pair is a correctly signed domain and one with a deliberately broken DNSSEC
 * signature, both served over HTTPS. A validating resolver answers SERVFAIL for the
 * broken one, so it cannot load; if the control does not load either, the pair says nothing.
 */
const DNSSEC_PAIRS = [
  { ok: 'https://sigok.ippacket.stream/', bad: 'https://sigfail.ippacket.stream/' },
  { ok: 'https://www.nic.cz/', bad: 'https://www.rhybar.cz/' },
]

async function dnssecCheck(): Promise<CheckResult> {
  for (const p of DNSSEC_PAIRS) {
    const [ok, bad] = await Promise.all([loads(p.ok, 8000), loads(p.bad, 8000)])
    if (ok) return { verdict: bad ? 'fail' : 'pass' }
  }
  return UNKNOWN
}

/**
 * Cloudflare's "Is BGP safe yet" test: invalid.rpki.isbgpsafeyet.com lives in a prefix
 * announced with an RPKI-invalid origin. Networks that drop invalid routes cannot reach it.
 */
async function rpkiCheck(): Promise<CheckResult> {
  let value: string | undefined
  try {
    const res = await fetchWithTimeout('https://valid.rpki.isbgpsafeyet.com/', { timeout: 8000 })
    if (!res.ok) return UNKNOWN
    const j = (await res.json()) as { asn?: number; name?: string }
    value = [j.asn && `AS${j.asn}`, j.name].filter(Boolean).join(' ') || undefined
  } catch {
    return UNKNOWN
  }
  const invalid = 'https://invalid.rpki.isbgpsafeyet.com/'
  if (await loads(invalid, 6000)) return { verdict: 'fail', value }
  // An ad blocker refusing the request must not be read as "the route was filtered"
  if (await blockedByClient(invalid)) return UNKNOWN
  return { verdict: 'pass', value }
}

/** Runs every check; `onResult` fires as each one settles. */
export function runChecks(onResult: (id: CheckId, r: CheckResult) => void): Promise<unknown> {
  const single = (id: CheckId, p: Promise<CheckResult>) => p.catch(() => UNKNOWN).then((r) => onResult(id, r))
  return Promise.all([
    tlsChecks().then((r) => (['tls', 'ech', 'pq'] as const).forEach((id) => onResult(id, r[id]))),
    single('h3', h3Check()),
    single('dnssec', dnssecCheck()),
    single('rpki', rpkiCheck()),
  ])
}
