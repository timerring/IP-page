/**
 * Reverse DNS for one address: its PTR hostnames, each checked by resolving it forward again
 * (forward-confirmed reverse DNS). Queries go straight from the browser over DNS-over-HTTPS.
 */
import { RR_TYPES, base64url, decodeMessage, encodeQuery, rcodeName, type DnsMessage } from './dns'
import { formatV4, formatV6, parseV4Strict, parseV6, ptrV4, ptrV6, type Family } from './ipcalc'
import { fetchWithTimeout } from './net'

/** Tried in order; the later ones are for networks where the first cannot be reached */
const RESOLVERS = [
  { name: 'Cloudflare', url: 'https://cloudflare-dns.com/dns-query' },
  { name: 'Google', url: 'https://dns.google/dns-query' },
  { name: 'DNSPod', url: 'https://sm2.doh.pub/dns-query' },
]

/** More PTR records than this on one address are not checked (some addresses carry hundreds) */
export const MAX_HOSTS = 10

export type ForwardStatus = 'match' | 'mismatch' | 'none' | 'error'

export interface PtrHost {
  host: string
  status: ForwardStatus
  /** What the hostname resolves to in the address family of the queried IP */
  addresses: string[]
}

export interface ReverseResult {
  /** The in-addr.arpa / ip6.arpa name that was queried */
  arpa: string
  /** Forward record type used for the check: A for IPv4, AAAA for IPv6 */
  forwardType: 'A' | 'AAAA'
  resolver: string
  hosts: PtrHost[]
  /** PTR records beyond MAX_HOSTS that were left out */
  omitted: number
}

function parse(ip: string): { value: bigint; family: Family } | null {
  const v4 = parseV4Strict(ip.trim())
  if (v4 != null) return { value: v4, family: 4 }
  const v6 = parseV6(ip.trim())
  return v6 ? { value: v6.value, family: 6 } : null
}

async function ask(url: string, name: string, type: number, signal: AbortSignal): Promise<DnsMessage> {
  const res = await fetchWithTimeout(`${url}?dns=${base64url(encodeQuery(name, type))}`, { timeout: 8000, signal, headers: { accept: 'application/dns-message' } })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return decodeMessage(new Uint8Array(await res.arrayBuffer()))
}

const NOERROR = 0
const SERVFAIL = 2
const NXDOMAIN = 3

export async function reverseLookup(ip: string, signal: AbortSignal): Promise<ReverseResult> {
  const addr = parse(ip)
  if (!addr) throw new Error('Invalid IP address')
  const arpa = addr.family === 4 ? ptrV4(addr.value) : ptrV6(addr.value)
  const forwardType = addr.family === 4 ? 'A' : 'AAAA'

  // 第一个能连上的解析器负责后面所有查询；SERVFAIL 可能只是这一家的问题，换下一家再试
  let resolver = RESOLVERS[0]
  let msg: DnsMessage | undefined
  let lastError: unknown
  for (const r of RESOLVERS) {
    try {
      const m = await ask(r.url, arpa, RR_TYPES.PTR, signal)
      resolver = r
      msg = m
      if (m.rcode !== SERVFAIL) break
    } catch (e) {
      if (signal.aborted) throw e
      lastError = e
    }
  }
  if (!msg) throw lastError instanceof Error ? lastError : new Error(String(lastError))
  if (msg.rcode !== NOERROR && msg.rcode !== NXDOMAIN) throw new Error(rcodeName(msg.rcode))

  const names = [...new Set(msg.answers.filter((a) => a.type === RR_TYPES.PTR).map((a) => a.data.replace(/\.$/, '').toLowerCase()))].filter(Boolean)
  const hosts = await Promise.all(
    names.slice(0, MAX_HOSTS).map(async (host): Promise<PtrHost> => {
      try {
        const m = await ask(resolver.url, host, RR_TYPES[forwardType], signal)
        if (m.rcode !== NOERROR && m.rcode !== NXDOMAIN) return { host, status: 'error', addresses: [] }
        const found = m.answers.filter((a) => a.type === RR_TYPES[forwardType]).map((a) => parse(a.data)).filter((a) => a != null)
        const addresses = [...new Set(found.map((a) => (a.family === 4 ? formatV4(a.value) : formatV6(a.value))))]
        const status = !found.length ? 'none' : found.some((a) => a.value === addr.value) ? 'match' : 'mismatch'
        return { host, status, addresses }
      } catch (e) {
        if (signal.aborted) throw e
        return { host, status: 'error', addresses: [] }
      }
    }),
  )
  return { arpa, forwardType, resolver: resolver.name, hosts, omitted: Math.max(0, names.length - MAX_HOSTS) }
}

export interface ForwardResult {
  resolver: string
  /** False when the resolver answered NXDOMAIN: the name itself does not exist */
  exists: boolean
  v4: string[]
  v6: string[]
}

/**
 * A and AAAA records of a hostname, asked straight from the browser. This is the public resolver's
 * view: a name behind a CDN resolves to other addresses on other networks.
 */
export async function resolveHost(host: string, signal: AbortSignal): Promise<ForwardResult> {
  let lastError: unknown
  for (const r of RESOLVERS) {
    try {
      const [a, aaaa] = await Promise.all([ask(r.url, host, RR_TYPES.A, signal), ask(r.url, host, RR_TYPES.AAAA, signal)])
      // SERVFAIL 可能只是这一家的问题，换下一家再试
      if (a.rcode === SERVFAIL || aaaa.rcode === SERVFAIL) {
        lastError = new Error(rcodeName(SERVFAIL))
        continue
      }
      for (const m of [a, aaaa]) if (m.rcode !== NOERROR && m.rcode !== NXDOMAIN) throw new Error(rcodeName(m.rcode))
      const pick = (m: DnsMessage, type: number, family: Family) => [
        ...new Set(
          m.answers
            .filter((x) => x.type === type)
            .map((x) => parse(x.data))
            .filter((x) => x != null && x.family === family)
            .map((x) => (family === 4 ? formatV4(x!.value) : formatV6(x!.value))),
        ),
      ]
      return { resolver: r.name, exists: a.rcode !== NXDOMAIN, v4: pick(a, RR_TYPES.A, 4), v6: pick(aaaa, RR_TYPES.AAAA, 6) }
    } catch (e) {
      if (signal.aborted) throw e
      lastError = e
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}
