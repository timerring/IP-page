
/** "AS13335", "as 13335", "13335" → "13335"; null when it is not a valid 32-bit AS number */
export function parseAsn(input: string): string | null {
  const m = input.trim().match(/^(?:asn?\s*)?(\d{1,10})$/i)
  if (!m) return null
  const n = Number(m[1])
  return n >= 1 && n <= 4294967295 ? String(n) : null
}

// ---------- Cloudflare Radar and CAIDA AS Rank, through this site's /api/asn ----------

export type Rpki = 'V' | 'I' | 'U'
export interface AsRank {
  rank: number | null
  name: string | null
  country: string | null
  registry: string | null
  cone: { asns: number | null; prefixes: number | null; addresses: number | null }
  degree: { providers: number | null; peers: number | null; customers: number | null }
}

export interface RadarProfile {
  asn: number
  /** false when the deployment has no Radar token: only `rank` is filled in */
  radar: boolean
  /** CAIDA AS Rank; null when it does not know the AS or could not be reached */
  rank: AsRank | null
  info: {
    name: string | null
    aka: string | null
    org: string | null
    country: string | null
    registry: string | null
    category: string | null
    website: string | null
    users: number | null
    userLocations: Array<{ cc: string; users: number }>
    related: Array<{ asn: number; name: string | null; users: number | null }>
  } | null
  traffic: Record<'ipVersion' | 'httpProtocol' | 'deviceType' | 'botClass', Record<string, number> | null>
  quality: Record<'download' | 'upload' | 'latencyIdle' | 'latencyLoaded' | 'jitterIdle' | 'packetLoss', number | null> | null
  prefixes: { peers: number | null; dataTime: string | null; list: Array<[prefix: string, rpki: Rpki, peers: number]> } | null
  failed: string[]
}

/** null when /api is not running (as in `npm run dev`) */
export async function radarProfile(asn: string, signal?: AbortSignal): Promise<RadarProfile | null> {
  const res = await fetch(`/api/asn?asn=${asn}`, { signal })
  const type = res.headers.get('content-type') ?? ''
  if (res.status === 404 || !type.includes('json')) return null
  const body = await res.json()
  if (!res.ok) throw new Error((body as { message?: string }).message ?? `HTTP ${res.status}`)
  return body as RadarProfile
}

// ---------- PeeringDB (public API, CORS-enabled, anonymous) ----------

export interface PeeringNet {
  id: number
  name: string
  website: string | null
  policy: string | null
  traffic: string | null
  ratio: string | null
  scope: string | null
  type: string | null
  irrAsSet: string | null
  lookingGlass: string | null
  exchanges: Array<{ id: number; name: string; speed: number; v4: string | null; v6: string | null; routeServer: boolean }>
  facilities: Array<{ id: number; name: string; city: string | null; country: string | null }>
}

/** null when the network has no PeeringDB record */
export async function peeringDb(asn: string, signal?: AbortSignal): Promise<PeeringNet | null> {
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  type Net = Record<string, any>
  const res = await fetch(`https://www.peeringdb.com/api/net?asn=${asn}&depth=2`, { signal })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const n = ((await res.json()) as { data?: Net[] }).data?.[0]
  if (!n) return null
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  // One row per exchange: a network often has several ports on the same IX
  const byIx = new Map<number, PeeringNet['exchanges'][number]>()
  for (const x of (n.netixlan_set as Net[]) ?? []) {
    if (x.status && x.status !== 'ok') continue
    const cur = byIx.get(x.ix_id)
    if (cur) {
      cur.speed += Number(x.speed) || 0
      cur.routeServer ||= !!x.is_rs_peer
    } else {
      byIx.set(x.ix_id, { id: x.ix_id, name: String(x.name), speed: Number(x.speed) || 0, v4: str(x.ipaddr4), v6: str(x.ipaddr6), routeServer: !!x.is_rs_peer })
    }
  }
  return {
    id: n.id,
    name: String(n.name),
    website: str(n.website),
    policy: str(n.policy_general),
    traffic: str(n.info_traffic),
    ratio: str(n.info_ratio),
    scope: str(n.info_scope),
    type: str(n.info_type),
    irrAsSet: str(n.irr_as_set),
    lookingGlass: str(n.looking_glass),
    exchanges: [...byIx.values()].sort((a, b) => b.speed - a.speed || a.name.localeCompare(b.name)),
    facilities: ((n.netfac_set as Net[]) ?? [])
      .filter((f) => !f.status || f.status === 'ok')
      .map((f) => ({ id: f.fac_id, name: String(f.name), city: str(f.city), country: str(f.country) }))
      .sort((a, b) => (a.country ?? '').localeCompare(b.country ?? '') || a.name.localeCompare(b.name)),
  }
}

/** 10000 → "10G", 400000 → "400G", 1000 → "1G", 100 → "100M" */
export function portSpeed(mbps: number): string {
  if (!mbps) return ''
  if (mbps >= 1e6) return `${+(mbps / 1e6).toFixed(1)}T`
  if (mbps >= 1000) return `${+(mbps / 1000).toFixed(1)}G`
  return `${mbps}M`
}
