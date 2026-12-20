/**
 * GET /api/outages —— 全球互联网中断事件（最近 30 天）。
 *
 * 数据来自 Cloudflare Radar（CC BY-NC 4.0），合并两个接口：
 *   - /radar/annotations/outages  人工核实过的中断事件，带原因和范围
 *   - /radar/traffic_anomalies    自动检测到的流量异常
 * 同一事件常常先以「流量异常」出现、核实后再登记为「中断」，所以和某条中断
 * 主体相同且开始时间相近的异常会被去掉。
 *
 * Radar 需要 API Token（Pages 环境变量 CLOUDFLARE_RADAR_TOKEN，权限 Radar: Read），
 * Token 只在这里使用，不会暴露给前端。Radar 冷查询很慢且有限流，
 * 结果在边缘缓存 15 分钟。
 */
interface Env {
  CLOUDFLARE_RADAR_TOKEN?: string
}

interface Asn {
  asn: number
  name: string
}

export interface OutageEvent {
  kind: 'outage' | 'anomaly'
  id: string
  startDate: string
  /** null = still ongoing */
  endDate: string | null
  /** ISO 3166-1 alpha-2 codes */
  locations: string[]
  asns: Asn[]
  /** Cloud regions and similar, e.g. "Google Cloud europe-west2" */
  origins: string[]
  cause: string | null
  level: string | null
  description: string | null
  scope: string | null
  url: string | null
}

const API = 'https://api.cloudflare.com/client/v4'
const DATE_RANGE = '30d'
const MAX_EVENTS = 60
const CACHE_TTL = 15 * 60
const UPSTREAM_TIMEOUT_MS = 25_000
const DEDUPE_WINDOW_MS = 24 * 60 * 60 * 1000

type Raw = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const httpUrl = (v: unknown): string | null => {
  const s = str(v)
  return s && /^https?:\/\//i.test(s) ? s : null
}
const asnOf = (d: Raw | undefined): Asn | null => {
  const asn = Number(d?.asn)
  return Number.isInteger(asn) && asn > 0 ? { asn, name: str(d?.name) ?? '' } : null
}
const notNull = <T,>(v: T | null): v is T => v !== null

function normalizeOutage(e: Raw): OutageEvent {
  return {
    kind: 'outage',
    id: `o-${e.id}`,
    startDate: e.startDate,
    endDate: str(e.endDate),
    locations: ((e.locationsDetails as Raw[]) ?? []).map((l) => str(l?.code)).filter(notNull),
    asns: ((e.asnsDetails as Raw[]) ?? []).map(asnOf).filter(notNull),
    origins: ((e.originsDetails as Raw[]) ?? []).map((o) => str(o?.name) ?? str(o?.origin)).filter(notNull),
    cause: str(e.outage?.outageCause) ?? 'UNKNOWN',
    level: str(e.outage?.outageType),
    description: str(e.description),
    scope: str(e.scope),
    url: httpUrl(e.linkedUrl),
  }
}

function normalizeAnomaly(e: Raw): OutageEvent {
  const asn = asnOf(e.asnDetails)
  const origin = str(e.originDetails?.name) ?? str(e.originDetails?.origin)
  const cc = str(e.locationDetails?.code)
  return {
    kind: 'anomaly',
    id: `a-${e.uuid}`,
    startDate: e.startDate,
    endDate: str(e.endDate),
    locations: cc ? [cc] : [],
    asns: asn ? [asn] : [],
    origins: origin ? [origin] : [],
    cause: null,
    level: null,
    description: null,
    scope: null,
    url: null,
  }
}

const hasSubject = (e: OutageEvent) =>
  e.locations.length > 0 || e.asns.length > 0 || e.origins.length > 0 || !!e.description || !!e.scope

function merge(outages: OutageEvent[], anomalies: OutageEvent[]): OutageEvent[] {
  const duplicate = (a: OutageEvent) =>
    outages.some(
      (o) =>
        Math.abs(Date.parse(a.startDate) - Date.parse(o.startDate)) <= DEDUPE_WINDOW_MS &&
        (a.locations.some((c) => o.locations.includes(c)) ||
          a.asns.some((x) => o.asns.some((y) => y.asn === x.asn)) ||
          a.origins.some((x) => o.origins.includes(x))),
    )
  return [...outages, ...anomalies.filter((a) => !duplicate(a))]
    .filter((e) => hasSubject(e) && !Number.isNaN(Date.parse(e.startDate)))
    .sort((a, b) => Date.parse(b.startDate) - Date.parse(a.startDate))
    .slice(0, MAX_EVENTS)
}

async function radar(path: string, token: string): Promise<Raw> {
  const res = await fetch(`${API}${path}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`Radar HTTP ${res.status}`)
  const body = (await res.json()) as Raw
  if (body?.success === false) throw new Error('Radar returned an error')
  return body.result ?? {}
}

const json = (data: unknown, status = 200, maxAge = 0) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
    },
  })

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const token = env.CLOUDFLARE_RADAR_TOKEN
  if (!token) return json({ error: 'not_configured' }, 503)

  const cache = (caches as unknown as { default: Cache }).default
  const cacheKey = new Request(new URL('/api/outages', request.url).toString())
  const hit = await cache.match(cacheKey)
  if (hit) return hit

  const [outages, anomalies] = await Promise.allSettled([
    radar(`/radar/annotations/outages?dateRange=${DATE_RANGE}&limit=50&format=json`, token),
    radar(`/radar/traffic_anomalies?dateRange=${DATE_RANGE}&limit=100&format=json`, token),
  ])
  if (outages.status === 'rejected' && anomalies.status === 'rejected') {
    return json({ error: 'upstream', message: String(outages.reason?.message ?? outages.reason) }, 502)
  }

  const partial = outages.status === 'rejected' || anomalies.status === 'rejected'
  const events = merge(
    outages.status === 'fulfilled' ? ((outages.value.annotations as Raw[]) ?? []).map(normalizeOutage) : [],
    anomalies.status === 'fulfilled' ? ((anomalies.value.trafficAnomalies as Raw[]) ?? []).map(normalizeAnomaly) : [],
  )
  // A half-failed answer is cached only briefly so the missing source comes back soon.
  const res = json({ events, partial, updatedAt: new Date().toISOString() }, 200, partial ? 60 : CACHE_TTL)
  waitUntil(cache.put(cacheKey, res.clone()))
  return res
}
