/**
 * GET /api/asn?asn=13335 — the Cloudflare Radar part of the ASN profile page:
 * who the network is, what its traffic looks like, measured connection quality,
 * and every prefix it originates with its RPKI validation state.
 *
 * Radar needs an API token (permission "Radar: Read"), configured as the Pages
 * secret CLOUDFLARE_RADAR_TOKEN. Without it the answer carries `radar: false`
 * and the page falls back to the keyless sources it queries from the browser.
 *
 * CAIDA AS Rank (global rank, customer cone, neighbour counts) is fetched here
 * too: its API needs no key, but it is not reachable from every visitor's network.
 */
interface Env {
  CLOUDFLARE_RADAR_TOKEN?: string
}

const API = 'https://api.cloudflare.com/client/v4/radar'
const ASRANK = 'https://api.asrank.caida.org/v2/restful/asns'
const UPSTREAM_TIMEOUT_MS = 20000
const CACHE_TTL = 6 * 3600
const PARTIAL_TTL = 300
const MAX_ASN = 4294967295

type Raw = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const json = (data: unknown, status = 200, maxAge = 0) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
    },
  })

class RadarError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

async function radar(path: string, token: string): Promise<Raw> {
  const res = await fetch(`${API}${path}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  })
  if (!res.ok) throw new RadarError(`Radar HTTP ${res.status}`, res.status)
  const body = (await res.json()) as Raw
  if (body?.success === false) throw new RadarError('Radar returned an error', 502)
  return body.result ?? {}
}

/** { IPv4: "77.38", IPv6: "22.61" } → { IPv4: 77.38, IPv6: 22.61 }; null when Radar has no data */
function shares(result: Raw): Record<string, number> | null {
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries((result.summary_0 as Raw) ?? {})) {
    const n = Number(v)
    if (Number.isFinite(n)) out[k] = n
  }
  return Object.keys(out).length ? out : null
}

const num = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

function normalizeInfo(a: Raw) {
  const locations = ((a.estimatedUsers?.locations as Raw[]) ?? [])
    .filter((l) => l.estimatedUsers != null && l.locationAlpha2)
    .map((l) => ({ cc: String(l.locationAlpha2), users: Number(l.estimatedUsers) }))
    .sort((x, y) => y.users - x.users)
    .slice(0, 8)
  return {
    name: (a.name as string) || null,
    aka: (a.aka as string) || null,
    org: (a.orgName as string) || null,
    country: (a.country as string) || null,
    registry: (a.source as string) || null,
    category: (a.category as string) || null,
    website: (a.website as string) || null,
    users: num(a.estimatedUsers?.estimatedUsers),
    userLocations: locations,
    related: ((a.related as Raw[]) ?? []).slice(0, 12).map((r) => ({
      asn: Number(r.asn),
      name: (r.aka as string) || (r.name as string) || null,
      users: num(r.estimatedUsers),
    })),
  }
}

/** null when AS Rank does not know the AS */
async function asRank(asn: string) {
  const res = await fetch(`${ASRANK}/${asn}`, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`AS Rank HTTP ${res.status}`)
  const a = ((await res.json()) as Raw)?.data?.asn as Raw | null | undefined
  if (!a) return null
  return {
    rank: num(a.rank),
    name: (a.asnName as string) || null,
    country: (a.country?.iso as string) || null,
    registry: (a.source as string) || null,
    cone: { asns: num(a.cone?.numberAsns), prefixes: num(a.cone?.numberPrefixes), addresses: num(a.cone?.numberAddresses) },
    degree: { providers: num(a.asnDegree?.provider), peers: num(a.asnDegree?.peer), customers: num(a.asnDegree?.customer) },
  }
}

const RPKI: Record<string, 'V' | 'I' | 'U'> = { Valid: 'V', Invalid: 'I' }

function normalizePrefixes(r: Raw) {
  const list = ((r.prefix_origins as Raw[]) ?? []).map(
    (p) => [String(p.prefix), RPKI[p.rpki_validation as string] ?? 'U', Number(p.peer_count) || 0] as const,
  )
  return { peers: num(r.meta?.total_peers), dataTime: (r.meta?.data_time as string) || null, list }
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const raw = (new URL(request.url).searchParams.get('asn') ?? '').trim().replace(/^as/i, '')
  if (!/^\d{1,10}$/.test(raw) || Number(raw) < 1 || Number(raw) > MAX_ASN) return json({ error: 'invalid' }, 400)
  const asn = String(Number(raw))

  const cache = (caches as unknown as { default: Cache }).default
  const cacheKey = new Request(new URL(`/api/asn?asn=${asn}`, request.url).toString())
  const hit = await cache.match(cacheKey)
  if (hit) return hit

  const token = env.CLOUDFLARE_RADAR_TOKEN
  const paths = {
    info: `/entities/asns/${asn}`,
    ipVersion: `/http/summary/ip_version?asn=${asn}&dateRange=7d`,
    httpProtocol: `/http/summary/http_protocol?asn=${asn}&dateRange=7d`,
    deviceType: `/http/summary/device_type?asn=${asn}&dateRange=7d`,
    botClass: `/http/summary/bot_class?asn=${asn}&dateRange=7d`,
    quality: `/quality/speed/summary?asn=${asn}`,
    prefixes: `/bgp/routes/pfx2as?origin=${asn}`,
  }
  const keys = Object.keys(paths) as Array<keyof typeof paths>
  const [rankRes, ...settled] = await Promise.allSettled([
    asRank(asn),
    ...(token ? keys.map((k) => radar(paths[k], token)) : []),
  ])
  const got = {} as Record<keyof typeof paths, Raw | undefined>
  const failed: string[] = []
  settled.forEach((s, i) => {
    const k = keys[i]
    if (s.status === 'fulfilled') got[k] = s.value as Raw
    // Radar answers 404 for an AS it has never seen: that is "nothing", not a failure
    else if (!(s.reason instanceof RadarError && s.reason.status === 404)) failed.push(k)
  })
  if (rankRes.status === 'rejected') failed.push('rank')
  if (failed.length === settled.length + 1) {
    const first = settled.find((s) => s.status === 'rejected') ?? rankRes
    return json({ error: 'upstream', message: String((first as PromiseRejectedResult).reason?.message ?? 'failed') }, 502)
  }

  const q = (got.quality?.summary_0 as Raw) ?? {}
  const quality = {
    download: num(q.bandwidthDownload),
    upload: num(q.bandwidthUpload),
    latencyIdle: num(q.latencyIdle),
    latencyLoaded: num(q.latencyLoaded),
    jitterIdle: num(q.jitterIdle),
    packetLoss: num(q.packetLoss),
  }
  const body = {
    asn: Number(asn),
    radar: !!token,
    rank: rankRes.status === 'fulfilled' ? rankRes.value : null,
    info: got.info?.asn ? normalizeInfo(got.info.asn as Raw) : null,
    traffic: {
      ipVersion: got.ipVersion ? shares(got.ipVersion) : null,
      httpProtocol: got.httpProtocol ? shares(got.httpProtocol) : null,
      deviceType: got.deviceType ? shares(got.deviceType) : null,
      botClass: got.botClass ? shares(got.botClass) : null,
    },
    quality: Object.values(quality).some((v) => v != null) ? quality : null,
    prefixes: got.prefixes ? normalizePrefixes(got.prefixes) : null,
    failed,
    updatedAt: new Date().toISOString(),
  }
  // An answer with a failed section is cached only briefly so the missing part comes back soon.
  const res = json(body, 200, failed.length ? PARTIAL_TTL : CACHE_TTL)
  waitUntil(cache.put(cacheKey, res.clone()))
  return res
}
