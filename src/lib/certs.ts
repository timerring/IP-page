/**
 * Certificates issued for a domain, read from public Certificate Transparency logs.
 * Both sources are asked straight from the visitor's browser:
 *  - Cert Spotter: fast, but lists only certificates that have not expired and allows few
 *    requests per visitor
 *  - crt.sh: the full history including expired certificates, slow and often overloaded
 */
import { parseTarget } from './ip'
import { fetchWithTimeout, sleep } from './net'

export type CertSource = 'certspotter' | 'crtsh'

export interface Cert {
  id: string
  /** DNS names in the certificate that belong to the searched domain, lower case */
  names: string[]
  /** Short issuer name, e.g. "Let's Encrypt" */
  issuer: string
  notBefore: number
  notAfter: number
  revoked: boolean
  /** Where the full certificate can be read */
  link: string
}

export interface CertResult {
  domain: string
  source: CertSource
  certs: Cert[]
  /** There are more certificates than were read */
  truncated: boolean
}

export type CertErrorKind = 'rate' | 'unsupported' | 'crtsh' | 'other'

export class CertError extends Error {
  kind: CertErrorKind
  constructor(kind: CertErrorKind, message: string) {
    super(message)
    this.kind = kind
  }
}

/**
 * Cert Spotter answers an unauthenticated visitor only a handful of times, and the last page of
 * a result can only be recognised by asking for the next one. So one search reads at most this
 * many pages.
 */
export const MAX_PAGES = 4

/** The domain to search for, or null when the input is not a domain name. Accepts a pasted URL. */
export function parseDomain(input: string): string | null {
  const t = parseTarget(input.trim().replace(/^\*\./, ''))
  if (!t || t.kind !== 'host') return null
  // www 只是主机名：按它搜只会得到 www 自己的证书
  return t.host.replace(/^www\./, '')
}

const within = (name: string, domain: string) => name === domain || name.endsWith(`.${domain}`)

function cleanNames(raw: unknown[], domain: string): string[] {
  const out = new Set<string>()
  for (const r of raw) {
    const n = String(r ?? '').trim().toLowerCase().replace(/\.$/, '')
    // 一张证书常常同时覆盖别的域名，这里只留属于所查域名的
    if (n && within(n.replace(/^\*\./, ''), domain)) out.add(n)
  }
  return [...out]
}

/** The organisation (O=) of a distinguished name, falling back to its common name */
function issuerOf(dn: string): string {
  const pick = (k: string) => dn.match(new RegExp(`(?:^|,\\s*)${k}=("([^"]*)"|[^,]*)`))
  const m = pick('O') ?? pick('CN')
  return (m?.[2] ?? m?.[1] ?? dn).trim() || dn
}

interface SpotterIssuance {
  id: string
  cert_sha256?: string
  dns_names?: string[]
  issuer?: { friendly_name?: string; name?: string }
  not_before: string
  not_after: string
  revoked?: boolean | null
}

async function fromCertSpotter(domain: string, signal: AbortSignal, onPage?: (page: number) => void): Promise<CertResult> {
  const certs: Cert[] = []
  let after = ''
  let truncated = false
  for (let page = 1; ; page++) {
    onPage?.(page)
    const url = `https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(domain)}&include_subdomains=true&expand=dns_names&expand=issuer${after && `&after=${after}`}`
    const res = await fetchWithTimeout(url, { signal, timeout: 20000 })
    if (res.status === 429) throw new CertError('rate', 'HTTP 429')
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { code?: string; message?: string } | null
      if (body?.code === 'rate_limited') throw new CertError('rate', body.message ?? 'rate limited')
      if (body?.code === 'not_allowed_by_plan' || body?.code === 'invalid_domain') throw new CertError('unsupported', body.message ?? body.code)
      throw new CertError('other', body?.message || `HTTP ${res.status}`)
    }
    const rows = (await res.json()) as SpotterIssuance[]
    if (!Array.isArray(rows) || !rows.length) break
    for (const r of rows) {
      const names = cleanNames(r.dns_names ?? [], domain)
      if (!names.length) continue
      certs.push({
        id: r.id,
        names,
        issuer: r.issuer?.friendly_name || issuerOf(r.issuer?.name ?? ''),
        notBefore: Date.parse(r.not_before),
        notAfter: Date.parse(r.not_after),
        revoked: r.revoked === true,
        link: r.cert_sha256 ? `https://crt.sh/?q=${r.cert_sha256}` : `https://crt.sh/?q=${encodeURIComponent(domain)}`,
      })
    }
    after = rows[rows.length - 1].id
    if (page >= MAX_PAGES) {
      truncated = true
      break
    }
  }
  return { domain, source: 'certspotter', certs, truncated }
}

interface CrtShRow {
  id: number
  issuer_ca_id?: number
  issuer_name?: string
  name_value?: string
  common_name?: string
  not_before: string
  not_after: string
  serial_number?: string
}

async function crtShQuery(q: string, signal: AbortSignal): Promise<CrtShRow[]> {
  let last = ''
  // crt.sh 经常回 502 / 429，隔几秒再试通常就好了
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(4000)
    if (signal.aborted) throw signal.reason
    try {
      const res = await fetchWithTimeout(`https://crt.sh/?q=${encodeURIComponent(q)}&output=json`, { signal, timeout: 60000 })
      if (res.ok) return (await res.json()) as CrtShRow[]
      last = `HTTP ${res.status}`
    } catch (e) {
      if (signal.aborted) throw e
      last = e instanceof Error ? e.message : String(e)
    }
  }
  throw new CertError('crtsh', last)
}

const utc = (s: string) => Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`)

async function fromCrtSh(domain: string, signal: AbortSignal): Promise<CertResult> {
  // % 是通配：一次查子域名，一次查域名本身；分开发是因为 crt.sh 对并发请求限流
  const rows = [...(await crtShQuery(`%.${domain}`, signal)), ...(await crtShQuery(domain, signal))]
  // 同一张证书在日志里有预签证书和正式证书两条记录，序列号相同
  const seen = new Map<string, Cert>()
  for (const r of rows) {
    const names = cleanNames([...(r.name_value ?? '').split('\n'), r.common_name], domain)
    if (!names.length) continue
    const key = r.serial_number ? `${r.issuer_ca_id}:${r.serial_number}` : `id:${r.id}`
    const prev = seen.get(key)
    if (prev) {
      prev.names = [...new Set([...prev.names, ...names])]
      continue
    }
    seen.set(key, {
      id: String(r.id),
      names,
      issuer: issuerOf(r.issuer_name ?? ''),
      notBefore: utc(r.not_before),
      notAfter: utc(r.not_after),
      revoked: false,
      link: `https://crt.sh/?id=${r.id}`,
    })
  }
  return { domain, source: 'crtsh', certs: [...seen.values()], truncated: false }
}

/**
 * A repeated search within this time is answered from the tab's session storage instead of the
 * network: Cert Spotter's allowance is small, and reloading the page should not spend it again.
 */
const CACHE_MS = 30 * 60 * 1000
const CACHE_PREFIX = 'certs:'

function cached(key: string): CertResult | null {
  try {
    const raw = sessionStorage.getItem(CACHE_PREFIX + key)
    if (!raw) return null
    const hit = JSON.parse(raw) as { at: number; result: CertResult }
    return Date.now() - hit.at < CACHE_MS ? hit.result : null
  } catch {
    return null
  }
}

function remember(key: string, result: CertResult) {
  try {
    sessionStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ at: Date.now(), result }))
  } catch {
    // 存储已满或被禁用：下次再查一遍即可
  }
}

export async function fetchCerts(domain: string, source: CertSource, signal: AbortSignal, onPage?: (page: number) => void): Promise<CertResult> {
  const key = `${source}|${domain}`
  const hit = cached(key)
  if (hit) return hit
  const result = source === 'crtsh' ? await fromCrtSh(domain, signal) : await fromCertSpotter(domain, signal, onPage)
  result.certs.sort((a, b) => b.notBefore - a.notBefore)
  remember(key, result)
  return result
}

export type CertStatus = 'valid' | 'soon' | 'expired' | 'revoked'

/** A certificate this close to its end counts as expiring soon */
export const SOON_DAYS = 30
const DAY = 86400000

export function certStatus(c: Cert, now: number): CertStatus {
  if (c.revoked) return 'revoked'
  if (c.notAfter <= now) return 'expired'
  return c.notAfter - now <= SOON_DAYS * DAY ? 'soon' : 'valid'
}

export interface NameInfo {
  name: string
  wildcard: boolean
  /** Certificates that list this exact name */
  count: number
  /** Start of the earliest and of the latest certificate listing it */
  first: number
  last: number
  /** End of the valid certificate that covers this name the longest; null when none is valid now */
  coveredUntil: number | null
}

export interface CertSummary {
  names: NameInfo[]
  issuers: Array<{ name: string; count: number }>
  valid: number
  /** The covered name whose certificates run out first */
  next: NameInfo | null
}

/** Sort key that keeps a domain next to its subdomains: labels from the right */
const nameKey = (n: string) => n.replace(/^\*\./, '').split('.').reverse().join('.') + (n.startsWith('*.') ? '.~' : '')

export function summarize(certs: Cert[], now: number): CertSummary {
  const names = new Map<string, NameInfo>()
  const issuers = new Map<string, number>()
  /** Longest-running valid certificate per listed name, wildcards included */
  const until = new Map<string, number>()
  let valid = 0
  for (const c of certs) {
    issuers.set(c.issuer, (issuers.get(c.issuer) ?? 0) + 1)
    const live = !c.revoked && c.notBefore <= now && c.notAfter > now
    if (live) valid++
    for (const name of c.names) {
      const n = names.get(name)
      if (n) {
        n.count++
        n.first = Math.min(n.first, c.notBefore)
        n.last = Math.max(n.last, c.notBefore)
      } else {
        names.set(name, { name, wildcard: name.startsWith('*.'), count: 1, first: c.notBefore, last: c.notBefore, coveredUntil: null })
      }
      if (live) until.set(name, Math.max(until.get(name) ?? 0, c.notAfter))
    }
  }
  for (const n of names.values()) {
    // 通配符证书覆盖它下面一级的所有名字
    const viaWildcard = n.wildcard ? undefined : until.get(`*.${n.name.split('.').slice(1).join('.')}`)
    const end = Math.max(until.get(n.name) ?? 0, viaWildcard ?? 0)
    n.coveredUntil = end || null
  }
  const list = [...names.values()].sort((a, b) => (nameKey(a.name) < nameKey(b.name) ? -1 : 1))
  const covered = list.filter((n) => n.coveredUntil != null)
  return {
    names: list,
    issuers: [...issuers].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    valid,
    next: covered.length ? covered.reduce((a, b) => (b.coveredUntil! < a.coveredUntil! ? b : a)) : null,
  }
}

/** CSV of the name table. Dates are ISO days in UTC. */
export function namesCsv(names: NameInfo[]): string {
  const day = (ms: number | null) => (ms == null ? '' : new Date(ms).toISOString().slice(0, 10))
  const rows = names.map((n) => [n.name, n.wildcard ? 'yes' : 'no', n.count, day(n.first), day(n.last), day(n.coveredUntil)].join(','))
  return ['name,wildcard,certificates,first_seen,last_issued,covered_until', ...rows].join('\n') + '\n'
}
