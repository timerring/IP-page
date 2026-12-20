import { sleep } from './net'

export type Continent = 'AF' | 'AS' | 'EU' | 'NA' | 'OC' | 'SA'
export const CONTINENTS: Continent[] = ['AS', 'EU', 'NA', 'SA', 'OC', 'AF']

export type Proto = 'icmp' | 'tcp'
export type Mode = 'ping' | 'mtr'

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

type Location = { magic?: string; country?: string; continent?: Continent; limit?: number }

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
  probe: { continent: Continent; country: string; city: string; asn: number; network: string }
  result: {
    status: 'in-progress' | 'finished' | 'failed' | 'offline'
    resolvedAddress?: string | null
    stats?: { min: number | null; avg: number | null; max: number | null; loss: number }
    rawOutput?: string
    hops?: GpHop[]
  }
}

interface GpHop {
  asn: number[]
  resolvedAddress: string | null
  resolvedHostname: string | null
  stats: { min: number; max: number; avg: number; total: number; loss: number; rcv: number; stDev: number }
}

const round1 = (n: number | null | undefined) => (n == null ? undefined : Math.round(n * 10) / 10)

function gpRow(r: GpResult, i: number): Row {
  const p = r.probe
  const base: Row = { key: `gp${i}`, cc: p.country, city: p.city, continent: p.continent, asn: p.asn, network: p.network, status: 'pending' }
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
  const p = r.probe
  const base: Row = { key: `gp${i}`, cc: p.country, city: p.city, continent: p.continent, asn: p.asn, network: p.network, status: 'pending' }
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

export interface RunOptions {
  mode: Mode
  target: string
  proto: Proto
  port: number
  locations: Location[]
  token?: string
  signal: AbortSignal
  onRows: (rows: Row[]) => void
  onQuota: (q: Quota) => void
}

export async function runGlobalping(o: RunOptions): Promise<void> {
  const body = {
    type: o.mode,
    target: o.target,
    inProgressUpdates: true,
    locations: o.locations,
    measurementOptions: o.proto === 'tcp' ? { packets: 3, protocol: 'TCP', port: o.port } : { packets: 3 },
  }
  const toRow = o.mode === 'mtr' ? mtrRow : gpRow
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
    if (m.status !== 'in-progress') return
  }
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
  s = s.replace(/^\[(.*)\]$/, '$1').split('/')[0]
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

export function median(xs: number[]): number | undefined {
  if (!xs.length) return
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
