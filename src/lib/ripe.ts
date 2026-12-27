import { parseV4Strict, parseV6 } from './ipcalc'
import { fetchJson } from './net'

/** RIPEstat Data API — public, CORS-enabled, no key. `sourceapp` identifies us politely. */
async function ripe<T>(endpoint: string, resource: string, signal?: AbortSignal, timeout = 20000, extra = ''): Promise<T> {
  const url = `https://stat.ripe.net/data/${endpoint}/data.json?resource=${encodeURIComponent(resource)}${extra}&sourceapp=ip-page`
  type Res = { data: T; status?: string; messages?: Array<[string, string]> }
  // RIPEstat occasionally answers 5xx under load or 429 to bursts; one delayed retry usually succeeds
  const res = await fetchJson<Res>(url, { signal, timeout }).catch(async (e) => {
    if (signal?.aborted || !/^HTTP (5\d\d|429)/.test(String(e?.message))) throw e
    await new Promise((r) => setTimeout(r, 800 + Math.random() * 800))
    return fetchJson<Res>(url, { signal, timeout })
  })
  if (res.status && res.status !== 'ok') throw new Error(res.messages?.[0]?.[1] ?? res.status)
  return res.data
}

/** Well-known transit-free (Tier 1) networks */
export const TIER1: Record<string, string> = {
  '174': 'Cogent',
  '209': 'Lumen (Qwest)',
  '701': 'Verizon',
  '1239': 'Sprint',
  '1299': 'Arelion',
  '2828': 'Verizon (XO)',
  '2914': 'NTT',
  '3257': 'GTT',
  '3320': 'Deutsche Telekom',
  '3356': 'Lumen',
  '3491': 'PCCW Global',
  '3549': 'Lumen (Level 3)',
  '5511': 'Orange',
  '6453': 'Tata',
  '6461': 'Zayo',
  '6762': 'Sparkle',
  '6830': 'Liberty Global',
  '7018': 'AT&T',
  '12956': 'Telxius',
}

export interface NetworkInfo {
  prefix?: string
  asns: string[]
}
export const networkInfo = (ip: string, signal?: AbortSignal) => ripe<NetworkInfo>('network-info', ip, signal)

export interface AsOverview {
  holder?: string
  block?: { desc?: string }
}
const asCache = new Map<string, Promise<AsOverview>>()
export function asOverview(asn: string): Promise<AsOverview> {
  let p = asCache.get(asn)
  if (!p) {
    p = ripe<AsOverview>('as-overview', `AS${asn}`)
    p.catch(() => asCache.delete(asn))
    asCache.set(asn, p)
  }
  return p
}

/** "CLOUDFLARENET - Cloudflare, Inc." / "GTT-BACKBONE GTT Communications" → the organisation name */
export function shortHolder(holder?: string): string | undefined {
  if (!holder) return undefined
  const i = holder.indexOf(' - ')
  // "CHINANET-BACKBONE - No.31,Jin-rong Street": the part after the dash is an address, keep the handle
  if (i > 0) return /^(No\.|\d)/.test(holder.slice(i + 3)) ? holder.slice(0, i) : holder.slice(i + 3)
  // Drop a leading all-caps registry handle when a real name follows it
  const m = holder.match(/^([A-Z0-9][A-Z0-9_-]+)\s+(.*[a-z].*)$/) ?? holder.match(/^([A-Z0-9_-]+-AS\d*)\s+(.+)$/)
  // …unless what follows is a street address (e.g. "CHINANET-BACKBONE No.31,Jin-rong Street")
  return m && !/^(No\.|\d)/.test(m[2]) ? m[2] : holder
}

export interface PrefixInfo {
  registry?: string
  visible?: number
  peers?: number
  firstSeen?: { time: string; origin: string }
}
export async function prefixInfo(prefix: string, signal?: AbortSignal): Promise<PrefixInfo> {
  const [ov, rs] = await Promise.allSettled([
    ripe<{ block?: { desc?: string } }>('prefix-overview', prefix, signal),
    ripe<{
      first_seen?: { time: string; origin: string }
      visibility?: Record<'v4' | 'v6', { ris_peers_seeing: number; total_ris_peers: number }>
    }>('routing-status', prefix, signal),
  ])
  const out: PrefixInfo = {}
  if (ov.status === 'fulfilled') {
    const desc = ov.value.block?.desc
    out.registry = desc?.match(/AFRINIC|APNIC|ARIN|LACNIC|RIPE NCC/)?.[0] ?? desc?.replace(/\s*\(Status:.*\)$/, '')
  }
  if (rs.status === 'fulfilled') {
    const v = rs.value.visibility?.[prefix.includes(':') ? 'v6' : 'v4']
    if (v?.total_ris_peers) {
      out.visible = v.ris_peers_seeing
      out.peers = v.total_ris_peers
    }
    out.firstSeen = rs.value.first_seen
  }
  return out
}

export interface Announcement {
  origin: string
  prefix: string
  first: string
  last: string
  days: number
  peers: number
  current: boolean
}

function toBig(ip: string): { v: bigint; bits: number } | null {
  const v4 = parseV4Strict(ip)
  if (v4 != null) return { v: v4, bits: 32 }
  const v6 = parseV6(ip)
  return v6 ? { v: v6.value, bits: 128 } : null
}

/** Does `prefix` (e.g. 1.1.1.0/24) cover `ip`? */
export function covers(prefix: string, ip: string): boolean {
  const [net, len] = prefix.split('/')
  const a = toBig(net)
  const b = toBig(ip)
  if (!a || !b || a.bits !== b.bits) return false
  const shift = BigInt(a.bits - Number(len))
  return a.v >> shift === b.v >> shift
}

/** Who has announced a prefix covering `ip` over time (the routed prefix's more-specifics for other IPs are dropped) */
export async function prefixHistory(prefix: string, ip: string, signal?: AbortSignal): Promise<Announcement[]> {
  const d = await ripe<{
    query_endtime: string
    by_origin: Array<{
      origin: string
      prefixes: Array<{ prefix: string; timelines: Array<{ starttime: string; endtime: string; full_peers_seeing: number }> }>
    }>
  }>('routing-history', prefix, signal, 30000)
  const end = Date.parse(d.query_endtime + 'Z')
  const out: Announcement[] = []
  for (const o of d.by_origin) {
    for (const p of o.prefixes) {
      // Covering announcements shorter than /8 (v4) or /16 (v6) are leaks or bogus aggregates, not real holders
      const len = Number(p.prefix.split('/')[1])
      if (!p.timelines.length || len < (p.prefix.includes(':') ? 16 : 8) || !covers(p.prefix, ip)) continue
      const first = p.timelines[0].starttime
      const last = p.timelines[p.timelines.length - 1].endtime
      const days = p.timelines.reduce((n, t) => n + (Date.parse(t.endtime + 'Z') - Date.parse(t.starttime + 'Z')) / 864e5, 0)
      out.push({
        origin: o.origin,
        prefix: p.prefix,
        first: first.slice(0, 10),
        last: last.slice(0, 10),
        days: Math.max(1, Math.round(days)),
        peers: Math.round(Math.max(...p.timelines.map((t) => t.full_peers_seeing))),
        current: end - Date.parse(last + 'Z') < 3 * 864e5,
      })
    }
  }
  return out.sort((a, b) => Number(b.current) - Number(a.current) || b.last.localeCompare(a.last) || b.days - a.days)
}

/** AS paths towards the prefix as seen by RIPE RIS collectors, ordered collector-peer → origin, prepends removed */
export async function asPaths(prefix: string, signal?: AbortSignal): Promise<string[][]> {
  const d = await ripe<{ rrcs: Array<{ peers: Array<{ as_path: string; prefix: string }> }> }>('looking-glass', prefix, signal, 30000)
  const out: string[][] = []
  for (const r of d.rrcs)
    for (const p of r.peers) {
      if (p.prefix !== prefix) continue
      const hops = p.as_path.split(/\s+/).filter((a) => /^\d+$/.test(a))
      out.push(hops.filter((a, i) => a !== hops[i - 1]))
    }
  return out
}

export interface TopoNode {
  asn: string
  col: number
  weight: number
  tier1: boolean
}
export interface TopoEdge {
  from: string
  to: string
  weight: number
}
export interface Topology {
  nodes: TopoNode[]
  edges: TopoEdge[]
  paths: number
  used: number
  /** true when no path reached a Tier 1 and only the nearest hops are shown */
  fallback: boolean
}

/**
 * Upstream graph: every RIS path is reversed to origin → … and cut at the first Tier 1.
 * Paths that never reach a Tier 1 are direct peerings seen by collectors, not transit, so they are skipped.
 * The most common chains are kept until `maxNodes` is reached.
 */
export function buildTopology(origin: string, paths: string[][], maxNodes = 18): Topology {
  const fromOrigin = paths.map((p) => [...p].reverse()).filter((r) => r[0] === origin)
  const chains = new Map<string, number>()
  let used = 0
  const add = (c: string[]) => {
    used++
    const key = c.join(' ')
    chains.set(key, (chains.get(key) ?? 0) + 1)
  }
  for (const r of fromOrigin) {
    const i = r.findIndex((a) => a in TIER1)
    if (i >= 0) add(r.slice(0, i + 1))
  }
  // No path reaches a Tier 1 (common for big Asian clouds): fall back to the two nearest upstream hops
  const fallback = !used && !(origin in TIER1)
  if (fallback) for (const r of fromOrigin) if (r.length > 1) add(r.slice(0, 3))
  const sorted = [...chains].sort((a, b) => b[1] - a[1] || a[0].split(' ').length - b[0].split(' ').length)
  const nodeW = new Map<string, number>([[origin, used]])
  const edgeW = new Map<string, number>()
  for (const [key, n] of sorted) {
    const c = key.split(' ')
    const fresh = c.filter((a) => !nodeW.has(a))
    if (nodeW.size + fresh.length > maxNodes && nodeW.size > 1) continue
    c.forEach((a, j) => {
      if (j) nodeW.set(a, (nodeW.get(a) ?? 0) + n)
      if (j) edgeW.set(`${c[j - 1]}>${a}`, (edgeW.get(`${c[j - 1]}>${a}`) ?? 0) + n)
    })
  }
  // Column = shortest hop distance from the origin; Tier 1s all go in the last column
  const dist = new Map<string, number>([[origin, 0]])
  const adj = new Map<string, string[]>()
  for (const k of edgeW.keys()) {
    const [a, b] = k.split('>')
    adj.set(a, [...(adj.get(a) ?? []), b])
  }
  const queue = [origin]
  while (queue.length) {
    const a = queue.shift()!
    for (const b of adj.get(a) ?? [])
      if (!dist.has(b)) {
        dist.set(b, dist.get(a)! + 1)
        queue.push(b)
      }
  }
  const isT1 = (a: string) => a in TIER1 && a !== origin
  const lastCol = Math.max(0, ...[...dist].filter(([a]) => !isT1(a)).map(([, d]) => d)) + 1
  const nodes: TopoNode[] = [...nodeW].map(([asn, weight]) => ({
    asn,
    weight,
    tier1: isT1(asn),
    col: isT1(asn) ? lastCol : (dist.get(asn) ?? 0),
  }))
  const edges = [...edgeW].map(([k, weight]) => {
    const [from, to] = k.split('>')
    return { from, to, weight }
  })
  return { nodes, edges, paths: paths.length, used, fallback }
}

export interface AsNeighbour {
  asn: string
  /** left: seen between this AS and the collectors' core (upstream side); right: behind this AS (downstream side) */
  type: 'left' | 'right' | 'uncertain'
  power: number
}
export interface AsNeighbours {
  counts: { left: number; right: number; uncertain: number }
  list: AsNeighbour[]
}
/** Networks seen next to an AS in the BGP paths collected by RIPE RIS */
export async function asNeighbours(asn: string, signal?: AbortSignal): Promise<AsNeighbours> {
  const d = await ripe<{
    neighbour_counts?: { left?: number; right?: number; uncertain?: number }
    neighbours?: Array<{ asn: number; type: AsNeighbour['type']; power: number }>
  }>('asn-neighbours', `AS${asn}`, signal, 30000)
  const c = d.neighbour_counts ?? {}
  return {
    counts: { left: c.left ?? 0, right: c.right ?? 0, uncertain: c.uncertain ?? 0 },
    list: (d.neighbours ?? []).map((n) => ({ asn: String(n.asn), type: n.type, power: n.power })).sort((a, b) => b.power - a.power),
  }
}

/** Prefixes an AS currently originates, as seen by RIPE RIS (no RPKI state) */
export async function announcedPrefixes(asn: string, signal?: AbortSignal): Promise<string[]> {
  // Two weeks back by default; a short window keeps withdrawn prefixes out
  const d = await ripe<{ prefixes?: Array<{ prefix: string; timelines?: Array<{ endtime: string }> }>; query_endtime?: string }>(
    'announced-prefixes',
    `AS${asn}`,
    signal,
    30000,
  )
  const end = d.query_endtime ? Date.parse(d.query_endtime + 'Z') : Date.now()
  return (d.prefixes ?? [])
    .filter((p) => {
      const last = p.timelines?.[p.timelines.length - 1]?.endtime
      return !last || end - Date.parse(last + 'Z') < 2 * 864e5
    })
    .map((p) => p.prefix)
}

/**
 * Address space registered to organisations in a country (ISO 3166-1 alpha-2), from the RIR
 * delegation files. This is the country of registration, not where the addresses are used.
 * Large countries are big answers: the United States is about 80,000 prefixes and 2 MB.
 */
export async function countryPrefixes(cc: string, signal?: AbortSignal): Promise<string[]> {
  const d = await ripe<{ resources?: { ipv4?: string[]; ipv6?: string[] } }>('country-resource-list', cc.toUpperCase(), signal, 90000, '&v4_format=prefix')
  return [...(d.resources?.ipv4 ?? []), ...(d.resources?.ipv6 ?? [])]
}

export interface Registration {
  /** The block as the registry delegated it, which is usually wider than the routed prefix */
  prefix: string
  /** ISO 3166-1 alpha-2 code from the delegation record; a few old blocks carry a region code such as EU or AP instead */
  cc: string
  rir?: string
}

/**
 * Where an address is registered, from the delegation statistics the five regional registries publish.
 * Null for space that is reserved or not delegated to anyone.
 */
export async function registration(ip: string, signal?: AbortSignal): Promise<Registration | null> {
  const [stats, rir] = await Promise.all([
    ripe<{ located_resources?: Array<{ resource?: string; location?: string }> }>('rir-stats-country', ip, signal),
    // 注册机构的名字只是补充信息，拿不到也不影响结论
    ripe<{ rirs?: Array<{ rir?: string }> }>('rir', ip, signal).catch(() => null),
  ])
  const r = stats.located_resources?.[0]
  if (!r?.location) return null
  return { prefix: r.resource ?? '', cc: r.location.toUpperCase(), rir: rir?.rirs?.[0]?.rir }
}
