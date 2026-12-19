/**
 * GET /api/checkhost?host=<domain or IP>&type=ping|tcp&port=<1-65535>
 *
 * Fallback for the global latency page when Globalping is rate-limited or unreachable.
 * check-host.net sends no CORS headers, so the browser cannot call it directly: this relays
 * one check, waits for the nodes to report (up to ~15 s) and returns normalized rows.
 */

interface Row {
  node: string
  cc: string
  country: string
  city: string
  asn: string
  status: 'ok' | 'failed' | 'pending'
  address?: string
  min?: number
  avg?: number
  max?: number
  loss?: number
  error?: string
}

type NodeInfo = [cc: string, country: string, city: string, ip: string, asn: string]
type PingPacket = [status: string, seconds: number, address?: string] | null
type TcpResult = { time?: number; address?: string; error?: string }

const BASE = 'https://check-host.net'
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$|^[0-9.]{7,15}$|^[0-9a-f:]{2,39}$/i

const ms = (s: number) => Math.round(s * 10000) / 10

function pingRow(base: Row, v: unknown): Row {
  // [[["OK", 0.08, "1.2.3.4"], ["OK", 0.08], ...]] ; [null] = cannot resolve ; null = still running
  if (v == null) return { ...base, status: 'pending' }
  const packets = (Array.isArray(v) ? v[0] : null) as PingPacket[] | null
  if (!packets) return { ...base, status: 'failed', error: 'unresolved' }
  const ok = packets.filter((p): p is [string, number, string?] => !!p && p[0] === 'OK').map((p) => ms(p[1]))
  const address = packets.find((p) => p?.[2])?.[2]
  const loss = packets.length ? Math.round(((packets.length - ok.length) / packets.length) * 100) : 100
  if (!ok.length) return { ...base, status: 'failed', address, loss: 100, error: 'timeout' }
  return {
    ...base,
    status: 'ok',
    address,
    min: Math.min(...ok),
    max: Math.max(...ok),
    avg: Math.round((ok.reduce((a, b) => a + b, 0) / ok.length) * 10) / 10,
    loss,
  }
}

function tcpRow(base: Row, v: unknown): Row {
  if (v == null) return { ...base, status: 'pending' }
  const r = (Array.isArray(v) ? v[0] : null) as TcpResult | null
  if (!r || r.error || r.time == null) return { ...base, status: 'failed', address: r?.address, loss: 100, error: r?.error ?? 'failed' }
  const t = ms(r.time)
  return { ...base, status: 'ok', address: r.address, min: t, avg: t, max: t, loss: 0 }
}

export const onRequestGet: PagesFunction = async ({ request }) => {
  const url = new URL(request.url)
  const host = (url.searchParams.get('host') ?? '').trim().toLowerCase()
  const type = url.searchParams.get('type') === 'tcp' ? 'tcp' : 'ping'
  const port = Number(url.searchParams.get('port') ?? 443)
  if (!HOST_RE.test(host)) return json({ error: 'invalid host' }, 400)
  if (type === 'tcp' && !(Number.isInteger(port) && port > 0 && port < 65536)) return json({ error: 'invalid port' }, 400)

  const target = type === 'tcp' ? `${host.includes(':') ? `[${host}]` : host}:${port}` : host
  const headers = { accept: 'application/json' }
  let start: { ok?: number; request_id?: string; nodes?: Record<string, NodeInfo>; error?: string }
  try {
    const res = await fetch(`${BASE}/check-${type}?host=${encodeURIComponent(target)}&max_nodes=40`, { headers, signal: AbortSignal.timeout(8000) })
    if (res.status === 429) return json({ error: 'rate limited' }, 429)
    if (!res.ok) return json({ error: `upstream HTTP ${res.status}` }, 502)
    start = await res.json()
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 504)
  }
  if (!start.ok || !start.request_id || !start.nodes) return json({ error: start.error ?? 'upstream error' }, 502)

  const nodes = Object.entries(start.nodes)
  const build = (data: Record<string, unknown>) =>
    nodes.map(([node, [cc, country, city, , asn]]) => {
      const base: Row = { node, cc: cc.toUpperCase(), country, city, asn, status: 'pending' }
      return type === 'tcp' ? tcpRow(base, data[node]) : pingRow(base, data[node])
    })

  let rows = build({})
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500))
    try {
      const res = await fetch(`${BASE}/check-result/${start.request_id}`, { headers, signal: AbortSignal.timeout(5000) })
      if (res.ok) rows = build(await res.json())
    } catch {
      /* keep polling */
    }
    if (rows.every((r) => r.status !== 'pending')) break
  }
  return json({ id: start.request_id, rows: rows.map((r) => (r.status === 'pending' ? { ...r, status: 'failed', error: 'timeout' } : r)) })
}
