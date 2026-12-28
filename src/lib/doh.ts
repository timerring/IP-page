/**
 * One DNS question asked straight from the browser over DNS-over-HTTPS, with a fallback chain of
 * public resolvers. Nothing goes through this site's own Functions.
 */
import { base64url, decodeMessage, encodeQuery, rcodeName, type DnsMessage } from './dns'
import { fetchWithTimeout } from './net'

/** Tried in order; the later ones are for networks where the first cannot be reached */
export const DOH_RESOLVERS = [
  { name: 'Cloudflare', url: 'https://cloudflare-dns.com/dns-query' },
  { name: 'Google', url: 'https://dns.google/dns-query' },
  { name: 'DNSPod', url: 'https://sm2.doh.pub/dns-query' },
]

export const NOERROR = 0
export const SERVFAIL = 2
export const NXDOMAIN = 3

export interface DohAnswer {
  msg: DnsMessage
  resolver: string
}

async function ask(url: string, name: string, type: number, signal: AbortSignal): Promise<DnsMessage> {
  const res = await fetchWithTimeout(`${url}?dns=${base64url(encodeQuery(name, type))}`, { timeout: 8000, signal, headers: { accept: 'application/dns-message' } })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return decodeMessage(new Uint8Array(await res.arrayBuffer()))
}

/** The resolver that answered last is asked first next time, so one check does not walk the chain for every question */
let preferred = 0

/**
 * Resolves `name`/`type`. Moves on to the next resolver when one is unreachable or answers SERVFAIL
 * (which may be that resolver's problem only). Throws when every resolver failed; NXDOMAIN and an
 * empty answer are returned, not thrown.
 */
export async function dohQuery(name: string, type: number, signal: AbortSignal): Promise<DohAnswer> {
  let lastError: unknown
  let servfail: DohAnswer | undefined
  for (let i = 0; i < DOH_RESOLVERS.length; i++) {
    const idx = (preferred + i) % DOH_RESOLVERS.length
    const r = DOH_RESOLVERS[idx]
    try {
      const msg = await ask(r.url, name, type, signal)
      if (msg.rcode === SERVFAIL) {
        servfail = { msg, resolver: r.name }
        continue
      }
      preferred = idx
      return { msg, resolver: r.name }
    } catch (e) {
      if (signal.aborted) throw e
      lastError = e
    }
  }
  if (servfail) throw new Error(rcodeName(SERVFAIL))
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

/** A TXT record's presentation form (`"part one" "part two"`) joined back into the text it carries */
export function txtValue(data: string): string {
  const parts: string[] = []
  const re = /"((?:[^"\\]|\\.)*)"/g
  let m: RegExpExecArray | null
  while ((m = re.exec(data))) parts.push(m[1].replace(/\\(.)/g, '$1'))
  return parts.length ? parts.join('') : data
}
