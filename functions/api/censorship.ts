/**
 * GET /api/censorship?host=www.example.com&days=30 —— 某个主机名最近 N 天在各国的
 * 封锁观测数据，来自 OONI 的公开聚合接口（web_connectivity 测试，按
 * 国家 × 封锁方式 分组）。
 *
 * OONI 的接口不允许浏览器跨域调用，所以由这里代发。几点约束决定了接口的形状：
 *   - OONI 按「被测的完整主机名」匹配，`bbc.com` 和 `www.bbc.com` 是两份数据；
 *     每次请求只查一个主机名，由前端依次查询后合并。
 *   - OONI 的数据库查询有约 10 秒的上限，热门域名查 30 天经常超时
 *     （返回 400 "Database query error"）；并发查询会互相拖慢。所以窗口大小由
 *     前端决定（30 → 14 → 7 天逐级回退），这里只做一次查询。
 *   - 成功结果在边缘缓存 12 小时；失败缓存 10 分钟，让后来的访客直接跳到
 *     更小的窗口，而不是再等一次超时。
 *
 * 日期按 UTC 天对齐，所以同一天内缓存键稳定。
 */

export interface CensorshipRow {
  /** ISO 3166-1 alpha-2 */
  cc: string
  /** OONI blocking_type: "dns" | "tcp_ip" | "http-failure" | "http-diff" | "" */
  type: string
  measurements: number
  ok: number
  anomaly: number
  confirmed: number
  failure: number
}

export interface CensorshipAnswer {
  host: string
  days: number
  since: string
  until: string
  rows: CensorshipRow[]
}

const OONI = 'https://api.ooni.io/api/v1/aggregation'
const WINDOWS = [30, 14, 7]
const OK_TTL = 12 * 60 * 60
const FAIL_TTL = 10 * 60
const UPSTREAM_TIMEOUT_MS = 15_000
const FAIL_HEADER = 'x-upstream-failed'

const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/

const utcDay = (d: Date) => d.toISOString().slice(0, 10)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  })

async function queryOoni(host: string, since: string, until: string): Promise<CensorshipRow[]> {
  const params = new URLSearchParams({
    domain: host,
    test_name: 'web_connectivity',
    since,
    until,
    axis_x: 'probe_cc',
    axis_y: 'blocking_type',
  })
  const res = await fetch(`${OONI}?${params}`, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`OONI HTTP ${res.status}`)
  const body = (await res.json()) as { result?: unknown }
  if (!Array.isArray(body?.result)) throw new Error('Unexpected OONI response')
  return (body.result as Array<Record<string, unknown>>)
    .filter((r) => typeof r?.probe_cc === 'string' && /^[A-Z]{2}$/.test(r.probe_cc))
    .map((r) => ({
      cc: r.probe_cc as string,
      type: typeof r.blocking_type === 'string' ? r.blocking_type : '',
      measurements: num(r.measurement_count),
      ok: num(r.ok_count),
      anomaly: num(r.anomaly_count),
      confirmed: num(r.confirmed_count),
      failure: num(r.failure_count),
    }))
    .filter((r) => r.measurements > 0)
}

export const onRequestGet: PagesFunction = async ({ request, waitUntil }) => {
  const url = new URL(request.url)
  const host = (url.searchParams.get('host') ?? '').trim().toLowerCase()
  const days = Number(url.searchParams.get('days') ?? WINDOWS[0])
  if (!HOST_RE.test(host)) return json({ error: 'invalid_host' }, 400)
  if (!WINDOWS.includes(days)) return json({ error: 'invalid_days' }, 400)

  const now = new Date()
  const until = utcDay(now)
  const since = utcDay(new Date(now.getTime() - days * 86_400_000))

  const cache = (caches as unknown as { default: Cache }).default
  const cacheKey = new Request(new URL(`/api/censorship?host=${host}&since=${since}&until=${until}`, request.url).toString())
  const hit = await cache.match(cacheKey)
  if (hit) {
    // A remembered failure is stored as a cacheable 200 and turned back into a 502 here.
    return hit.headers.has(FAIL_HEADER) ? json({ error: 'upstream', message: await hit.text() }, 502) : hit
  }

  try {
    const rows = await queryOoni(host, since, until)
    const answer: CensorshipAnswer = { host, days, since, until, rows }
    const res = json(answer, 200, { 'cache-control': `public, max-age=${OK_TTL}` })
    waitUntil(cache.put(cacheKey, res.clone()))
    return res
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    waitUntil(
      cache.put(
        cacheKey,
        new Response(message, { headers: { 'cache-control': `public, max-age=${FAIL_TTL}`, [FAIL_HEADER]: '1' } }),
      ),
    )
    return json({ error: 'upstream', message }, 502)
  }
}
