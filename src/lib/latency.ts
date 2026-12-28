import { sleep } from './net'

export type Continent = 'AF' | 'AS' | 'EU' | 'NA' | 'OC' | 'SA'
export const CONTINENTS: Continent[] = ['AS', 'EU', 'NA', 'SA', 'OC', 'AF']

export type Proto = 'icmp' | 'tcp'
export type Mode = 'ping' | 'mtr' | 'http' | 'dns'
export const MODES: Mode[] = ['ping', 'mtr', 'http', 'dns']

export type HttpMethod = 'HEAD' | 'GET'
export const HTTP_METHODS: HttpMethod[] = ['HEAD', 'GET']
export type HttpProto = 'HTTPS' | 'HTTP' | 'HTTP2'
export const HTTP_PROTOS: HttpProto[] = ['HTTPS', 'HTTP', 'HTTP2']

export const DNS_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT', 'SOA', 'HTTPS', 'SRV', 'PTR'] as const
export type DnsType = (typeof DNS_TYPES)[number]

/** HTTP mode: what one probe got back */
export interface HttpInfo {
  code: number
  codeName?: string
  /** ms spent in each phase; a phase that did not happen (TLS on plain HTTP) is undefined */
  dns?: number
  tcp?: number
  tls?: number
  firstByte?: number
  download?: number
  headers?: string
  cert?: {
    /** whether the probe trusts the certificate chain */
    authorized: boolean
    protocol?: string
    cipher?: string
    issuer?: string
    subject?: string
    /** epoch ms */
    expiresAt?: number
  }
}

export interface DnsAnswer {
  name: string
  type: string
  ttl: number
  value: string
}

/** DNS mode: what one probe's resolver answered */
export interface DnsInfo {
  /** DNS response code name: NOERROR, NXDOMAIN, SERVFAIL… */
  code: string
  answers: DnsAnswer[]
  /** resolver address, or null when the probe used a resolver on its private network */
  resolver: string | null
}

/** One hop of an MTR trace */
export interface Hop {
  /** null when the hop never answered (shown as ***) */
  address: string | null
  hostname: string | null
  asns: number[]
  loss: number
  sent: number
  rcv: number
  avg?: number
  min?: number
  max?: number
  stDev?: number
}

/** One probe's result */
export interface Row {
  key: string
  cc: string
  city: string
  continent?: Continent
  asn?: number
  network?: string
  /** where Globalping says the probe is (city level) */
  lat?: number
  lon?: number
  status: 'pending' | 'ok' | 'failed'
  address?: string
  min?: number
  avg?: number
  max?: number
  loss?: number
  error?: string
  /** MTR only */
  hops?: Hop[]
  /** MTR only: whether the last hop is the target itself */
  reached?: boolean
  /** HTTP only; `avg` then holds the total request time */
  http?: HttpInfo
  /** DNS only; `avg` then holds the query time */
  dns?: DnsInfo
  raw?: string
}

export interface Quota {
  limit: number
  remaining: number
  /** epoch ms when the hourly window resets */
  resetAt: number
}

export class GlobalpingError extends Error {
  type: string
  status: number
  resetAt?: number
  constructor(type: string, message: string, status: number, resetAt?: number) {
    super(message)
    this.type = type
    this.status = status
    this.resetAt = resetAt
  }
}

// ---------- locations ----------

export type Location = { magic?: string; country?: string; continent?: Continent; limit?: number }

export type Preset = 'world' | 'continents' | 'china' | 'asia' | 'europe' | 'americas' | 'custom'
export const PRESETS: Preset[] = ['world', 'continents', 'china', 'asia', 'europe', 'americas', 'custom']

const COUNTRIES: Partial<Record<Preset, string[]>> = {
  china: ['CN', 'HK', 'TW', 'MO'],
  asia: ['CN', 'HK', 'TW', 'JP', 'KR', 'SG', 'IN', 'ID', 'VN', 'TH', 'MY', 'AU'],
  europe: ['DE', 'GB', 'FR', 'NL', 'SE', 'PL', 'IT', 'ES', 'RU', 'TR'],
  americas: ['US', 'CA', 'MX', 'BR', 'AR', 'CL'],
}

/**
 * Spread the probe budget over the preset's locations. Globalping silently skips locations
 * without probes, so the real count can be lower; it never exceeds the budget much.
 */
export function buildLocations(preset: Preset, budget: number, custom: string): Location[] {
  const spread = (n: number) => Math.max(1, Math.round(budget / n))
  if (preset === 'world') return [{ magic: 'world', limit: budget }]
  if (preset === 'continents') return CONTINENTS.map((continent) => ({ continent, limit: spread(CONTINENTS.length) }))
  if (preset === 'custom') {
    const parts = custom
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20)
    return parts.length ? parts.map((magic) => ({ magic, limit: spread(parts.length) })) : [{ magic: 'world', limit: budget }]
  }
  const list = COUNTRIES[preset] ?? []
  return list.map((country) => ({ country, limit: spread(list.length) }))
}

export const estimateProbes = (locs: Location[]) => locs.reduce((n, l) => n + (l.limit ?? 1), 0)

// ---------- Globalping ----------

const GP = 'https://api.globalping.io/v1'

const authHeaders = (token?: string): Record<string, string> => (token ? { authorization: `Bearer ${token}` } : {})

function quotaFrom(h: Headers): Quota | undefined {
  const limit = Number(h.get('x-ratelimit-limit'))
  const remaining = Number(h.get('x-ratelimit-remaining'))
  const reset = Number(h.get('x-ratelimit-reset'))
  if (!h.has('x-ratelimit-limit') || Number.isNaN(limit) || Number.isNaN(remaining)) return
  return { limit, remaining, resetAt: Date.now() + (Number.isNaN(reset) ? 3600 : reset) * 1000 }
}

export async function fetchQuota(token?: string, signal?: AbortSignal): Promise<Quota | undefined> {
  const res = await fetch(`${GP}/limits`, { headers: authHeaders(token), signal })
  if (!res.ok) return
  const d = (await res.json()) as { rateLimit?: { measurements?: { create?: { limit: number; remaining: number; reset: number } } } }
  const c = d.rateLimit?.measurements?.create
  return c ? { limit: c.limit, remaining: c.remaining, resetAt: Date.now() + c.reset * 1000 } : undefined
}

interface GpResult {
  probe: { continent: Continent; country: string; city: string; asn: number; network: string; latitude?: number; longitude?: number }
  result: {
    status: 'in-progress' | 'finished' | 'failed' | 'offline'
    resolvedAddress?: string | null
    stats?: { min: number | null; avg: number | null; max: number | null; loss: number }
    rawOutput?: string
    hops?: GpHop[]
    // http and dns
    statusCode?: number | null
    statusCodeName?: string | null
    timings?: Partial<Record<'total' | 'dns' | 'tcp' | 'tls' | 'firstByte' | 'download', number | null>>
    // http
    rawHeaders?: string | null
    tls?: GpTls | null
    // dns
    answers?: DnsAnswer[]
    resolver?: string
  }
}

interface GpTls {
  authorized: boolean
  protocol?: string
  cipherName?: string
  expiresAt?: string
  issuer?: { O?: string; CN?: string }
  subject?: { CN?: string }
}

interface GpHop {
  asn: number[]
  resolvedAddress: string | null
  resolvedHostname: string | null
  stats: { min: number; max: number; avg: number; total: number; loss: number; rcv: number; stDev: number }
}

/** What every mode knows about a probe before its result arrives */
function baseRow(r: GpResult, i: number): Row {
  const p = r.probe
  return { key: `gp${i}`, cc: p.country, city: p.city, continent: p.continent, asn: p.asn, network: p.network, lat: p.latitude, lon: p.longitude, status: 'pending' }
}

const round1 = (n: number | null | undefined) => (n == null ? undefined : Math.round(n * 10) / 10)

function gpRow(r: GpResult, i: number): Row {
  const base = baseRow(r, i)
  const res = r.result
  if (res.status === 'in-progress') return base
  const s = res.stats
  if (res.status !== 'finished' || !s || s.avg == null) {
    const line = res.rawOutput?.trim().split('\n').pop()
    return { ...base, status: 'failed', address: res.resolvedAddress ?? undefined, loss: s?.loss ?? 100, error: line || res.status }
  }
  return { ...base, status: 'ok', address: res.resolvedAddress ?? undefined, min: round1(s.min), avg: round1(s.avg), max: round1(s.max), loss: s.loss }
}

function hopOf(h: GpHop): Hop {
  const s = h.stats
  const answered = s.rcv > 0
  return {
    address: h.resolvedAddress,
    hostname: h.resolvedHostname && h.resolvedHostname !== h.resolvedAddress ? h.resolvedHostname : null,
    asns: h.asn ?? [],
    loss: s.loss,
    sent: s.total,
    rcv: s.rcv,
    avg: answered ? round1(s.avg) : undefined,
    min: answered ? round1(s.min) : undefined,
    max: answered ? round1(s.max) : undefined,
    stDev: answered ? round1(s.stDev) : undefined,
  }
}

/** MTR row: the summary numbers come from the last hop, which is the target when the trace got through */
function mtrRow(r: GpResult, i: number): Row {
  const base = baseRow(r, i)
  const res = r.result
  const hops = (res.hops ?? []).map(hopOf)
  if (res.status === 'in-progress') return { ...base, hops }
  const last = hops[hops.length - 1]
  const address = res.resolvedAddress ?? undefined
  const reached = !!last && !!address && last.address === address && last.rcv > 0
  const common = { ...base, hops, reached, address, raw: res.rawOutput }
  if (res.status !== 'finished' || !reached) {
    const line = res.rawOutput?.trim().split('\n').pop()
    return { ...common, status: 'failed', loss: last?.loss ?? 100, error: hops.length ? undefined : line || res.status }
  }
  return { ...common, status: 'ok', min: last.min, avg: last.avg, max: last.max, loss: last.loss }
}

const ms = (n: number | null | undefined) => n ?? undefined
const lastLine = (raw: string | undefined) => raw?.trim().split('\n').pop()

/** HTTP row: any HTTP response counts as an answer, whatever its status code */
function httpRow(r: GpResult, i: number): Row {
  const base = baseRow(r, i)
  const res = r.result
  if (res.status === 'in-progress') return base
  const address = res.resolvedAddress ?? undefined
  if (res.statusCode == null) return { ...base, status: 'failed', address, error: lastLine(res.rawOutput) || res.status, raw: res.rawOutput }
  const tm = res.timings ?? {}
  const c = res.tls
  const expires = c?.expiresAt ? Date.parse(c.expiresAt) : NaN
  return {
    ...base,
    status: 'ok',
    address,
    avg: ms(tm.total),
    raw: res.rawOutput,
    http: {
      code: res.statusCode,
      codeName: res.statusCodeName ?? undefined,
      dns: ms(tm.dns),
      tcp: ms(tm.tcp),
      tls: ms(tm.tls),
      firstByte: ms(tm.firstByte),
      download: ms(tm.download),
      headers: res.rawHeaders ?? undefined,
      cert: c
        ? {
            authorized: c.authorized,
            protocol: c.protocol,
            cipher: c.cipherName,
            issuer: [c.issuer?.O, c.issuer?.CN].filter(Boolean).join(' · ') || undefined,
            subject: c.subject?.CN,
            expiresAt: Number.isNaN(expires) ? undefined : expires,
          }
        : undefined,
    },
  }
}

/** DNS row: an NXDOMAIN or an empty answer is still an answer from the resolver */
function dnsRow(r: GpResult, i: number): Row {
  const base = baseRow(r, i)
  const res = r.result
  if (res.status === 'in-progress') return base
  if (res.statusCode == null) return { ...base, status: 'failed', error: lastLine(res.rawOutput) || res.status, raw: res.rawOutput }
  return {
    ...base,
    status: 'ok',
    avg: ms(res.timings?.total),
    raw: res.rawOutput,
    dns: {
      code: res.statusCodeName || `RCODE ${res.statusCode}`,
      answers: res.answers ?? [],
      resolver: !res.resolver || res.resolver === 'private' ? null : res.resolver,
    },
  }
}

/** The answers a DNS row is judged by: records of the asked type, or everything when there are none (e.g. only a CNAME) */
export function dnsValues(row: Row, type: string): string[] {
  const all = row.dns?.answers ?? []
  const own = all.filter((a) => a.type === type)
  return (own.length ? own : all).map((a) => a.value)
}

/**
 * Whether a probe's result counts as a success: a reply for ping and MTR, a 2xx/3xx response for HTTP,
 * at least one record for DNS.
 */
export function isGood(row: Row): boolean {
  if (row.status !== 'ok') return false
  if (row.http) return row.http.code < 400
  if (row.dns) return row.dns.code === 'NOERROR' && row.dns.answers.length > 0
  return true
}

export interface HttpTarget {
  host: string
  port?: number
  path: string
  query: string
  /** only set when the user typed one */
  scheme?: 'http' | 'https'
}

/** Read what people paste in HTTP mode: a full URL, or host[:port][/path][?query] */
export function parseHttpTarget(input: string): HttpTarget | null {
  let s = input.trim()
  if (!s) return null
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s)
  if (!hasScheme) {
    // a bare IPv6 address needs brackets before URL can read it
    const host = s.split(/[/?#]/)[0]
    if (!host.startsWith('[') && (host.match(/:/g) ?? []).length > 1) s = `[${host}]${s.slice(host.length)}`
  }
  try {
    const u = new URL(hasScheme ? s : `https://${s}`)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
    if (!host) return null
    return {
      host,
      port: u.port ? Number(u.port) : undefined,
      path: u.pathname || '/',
      query: u.search.slice(1),
      scheme: hasScheme ? (u.protocol === 'http:' ? 'http' : 'https') : undefined,
    }
  } catch {
    return null
  }
}

/** The scheme-less form kept in the address bar: host[:port][/path][?query] */
export function formatHttpTarget(t: HttpTarget): string {
  const host = t.host.includes(':') ? `[${t.host}]` : t.host
  const path = t.path !== '/' || t.query ? t.path : ''
  return `${host}${t.port ? `:${t.port}` : ''}${path}${t.query ? `?${t.query}` : ''}`
}

export interface RunOptions {
  mode: Mode
  /** bare host or IP; for HTTP the rest of the URL goes in `http` */
  target: string
  proto: Proto
  port: number
  http?: { method: HttpMethod; protocol: HttpProto; port?: number; path: string; query: string }
  dns?: { type: DnsType; resolver?: string }
  /** where to run it, or the id of an earlier measurement to reuse the very same probes */
  locations: Location[] | string
  token?: string
  signal: AbortSignal
  onRows: (rows: Row[]) => void
  onQuota: (q: Quota) => void
}

/** Resolves with the measurement id once every probe is done (or the wait runs out) */
export async function runGlobalping(o: RunOptions): Promise<string> {
  let measurementOptions: Record<string, unknown>
  if (o.mode === 'http') {
    const h = o.http ?? { method: 'HEAD', protocol: 'HTTPS', path: '/', query: '' }
    // Globalping rejects an empty query string, so leave it out
    measurementOptions = {
      protocol: h.protocol,
      ...(h.port ? { port: h.port } : {}),
      request: { method: h.method, path: h.path || '/', ...(h.query ? { query: h.query } : {}) },
    }
  } else if (o.mode === 'dns') {
    measurementOptions = { query: { type: o.dns?.type ?? 'A' }, ...(o.dns?.resolver ? { resolver: o.dns.resolver } : {}) }
  } else {
    measurementOptions = o.proto === 'tcp' ? { packets: 3, protocol: 'TCP', port: o.port } : { packets: 3 }
  }
  const body = { type: o.mode, target: o.target, inProgressUpdates: true, locations: o.locations, measurementOptions }
  const toRow = { ping: gpRow, mtr: mtrRow, http: httpRow, dns: dnsRow }[o.mode]
  const res = await fetch(`${GP}/measurements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(o.token) },
    body: JSON.stringify(body),
    signal: o.signal,
  })
  const quota = quotaFrom(res.headers)
  if (quota) o.onQuota(quota)
  if (!res.ok) {
    const d = (await res.json().catch(() => ({}))) as { error?: { type?: string; message?: string; params?: Record<string, string> } }
    const detail = d.error?.params ? Object.values(d.error.params).join('; ') : d.error?.message
    const retry = Number(res.headers.get('retry-after'))
    throw new GlobalpingError(d.error?.type ?? `http_${res.status}`, detail ?? `HTTP ${res.status}`, res.status, retry ? Date.now() + retry * 1000 : quota?.resetAt)
  }
  const { id } = (await res.json()) as { id: string }

  // results stream in with inProgressUpdates; poll until every probe is done
  // MTR traces take noticeably longer than ping, so allow ~2 min before giving up
  for (let i = 0; i < 180; i++) {
    await sleep(i === 0 ? 300 : 700)
    const r = await fetch(`${GP}/measurements/${id}`, { signal: o.signal })
    if (!r.ok) continue
    const m = (await r.json()) as { status: string; results: GpResult[] }
    o.onRows(m.results.map(toRow))
    if (m.status !== 'in-progress') return id
  }
  return id
}

// ---------- helpers ----------

/** Strip scheme, path and port from what people paste; Globalping wants a bare host or IP */
export function normalizeTarget(input: string): string {
  let s = input.trim()
  if (!s) return ''
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = new URL(s).hostname
  } catch {
    /* keep as typed */
  }
  s = s.split(/[/?#]/)[0].replace(/^\[([^\]]*)\](:\d*)?$/, '$1')
  // host:port (but not a bare IPv6 address)
  if ((s.match(/:/g) ?? []).length === 1) s = s.split(':')[0]
  return s.replace(/\.$/, '').toLowerCase()
}

export function latencyTone(ms: number | undefined): string {
  if (ms == null) return 'bg-gray-200'
  if (ms < 50) return 'bg-emerald-500'
  if (ms < 120) return 'bg-lime-500'
  if (ms < 200) return 'bg-amber-400'
  if (ms < 300) return 'bg-orange-500'
  return 'bg-rose-500'
}

/** Colour for a request time: `scale` stretches the ping thresholds for slower kinds of measurement */
export const timeTone = (ms: number | undefined, scale = 1) => latencyTone(ms == null ? undefined : ms / scale)

export function median(xs: number[]): number | undefined {
  if (!xs.length) return
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
