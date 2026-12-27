import { coords, distanceKm } from './geo'
import { isIPv6, isPrivateIP } from './ip'
import type { Hop } from './latency'
import { lookupLoadedCity } from './mmdb-loaded'
import { fetchJson } from './net'

/** Where a geolocation source puts a router */
export interface Place {
  lat: number
  lon: number
  cc?: string
  city?: string
  /** which source said so, shown under the map */
  source: string
}

const OFFLINE: Record<string, string> = { geolite2: 'GeoLite2', dbip: 'DB-IP Lite' }

/** Answers we are sure of; `null` means every source was asked and none knows the address */
const cache = new Map<string, Place | null>()
/** Set once ipwho.is says this visitor is over its quota, so the rest of the session goes straight to GeoJS */
let ipwhoBlocked = false

const POOL = 4

interface IpWho {
  success?: boolean
  message?: string
  country_code?: string
  city?: string
  latitude?: number
  longitude?: number
}

interface GeoJs {
  ip?: string
  country_code?: string
  city?: string
  latitude?: string
  longitude?: string
  accuracy?: number
}

/** GeoJS falls back to the middle of the country when it knows no more; that would draw a hop in the wrong place */
const GEOJS_MAX_RADIUS_KM = 200

function fromOffline(ip: string): Place | null | undefined {
  const hit = lookupLoadedCity(ip, isIPv6(ip) ? 6 : 4)
  if (!hit) return hit
  const c = coords(hit.record.latitude, hit.record.longitude)
  if (!c) return null
  return { ...c, cc: hit.record.country_code, city: hit.record.city || hit.record.state1, source: `${OFFLINE[hit.db] ?? hit.db} (offline)` }
}

/** `undefined`: no usable answer from this source (failed, over quota, or unknown to it) */
async function fromIpWho(ip: string, signal: AbortSignal): Promise<Place | undefined> {
  if (ipwhoBlocked) return
  try {
    const d = await fetchJson<IpWho>(`https://ipwho.is/${encodeURIComponent(ip)}?fields=success,message,country_code,city,latitude,longitude`, { signal, timeout: 8000 })
    if (!d.success) {
      if (/limit|quota/i.test(d.message ?? '')) ipwhoBlocked = true
      return
    }
    const c = coords(d.latitude, d.longitude)
    return c && { ...c, cc: d.country_code, city: d.city, source: 'ipwho.is' }
  } catch (e) {
    if (signal.aborted) throw e
    // a 429 / 403 here means the same thing as the quota message above
    if (e instanceof Error && /HTTP (429|403)/.test(e.message)) ipwhoBlocked = true
  }
}

/** One request for all addresses. Resolves to the answered ones, or `undefined` when the request itself failed. */
async function fromGeoJs(ips: string[], signal: AbortSignal): Promise<Map<string, Place | null> | undefined> {
  try {
    const d = await fetchJson<GeoJs | GeoJs[]>(`https://get.geojs.io/v1/ip/geo.json?ip=${ips.map(encodeURIComponent).join(',')}`, { signal, timeout: 10000 })
    const out = new Map<string, Place | null>()
    for (const ip of ips) out.set(ip, null)
    for (const r of Array.isArray(d) ? d : [d]) {
      if (!r.ip || !out.has(r.ip)) continue
      const c = coords(r.latitude, r.longitude)
      const precise = !!r.city || (r.accuracy != null && r.accuracy <= GEOJS_MAX_RADIUS_KM)
      if (c && precise) out.set(r.ip, { ...c, cc: r.country_code, city: r.city, source: 'GeoJS' })
    }
    return out
  } catch (e) {
    if (signal.aborted) throw e
  }
}

/**
 * Locate router addresses without going through this site's server: an offline database the
 * visitor already loaded, else ipwho.is, else GeoJS, both called straight from the browser so
 * each visitor spends their own quota. Addresses are looked up once per tab.
 * `failed` is true when some address got no answer from any source (e.g. the visitor is offline).
 */
export async function locateHops(ips: string[], signal: AbortSignal): Promise<{ places: Map<string, Place | null>; failed: boolean }> {
  const places = new Map<string, Place | null>()
  const todo: string[] = []
  for (const ip of new Set(ips)) {
    if (cache.has(ip)) {
      places.set(ip, cache.get(ip)!)
      continue
    }
    const local = fromOffline(ip)
    if (local) {
      cache.set(ip, local)
      places.set(ip, local)
    } else todo.push(ip)
  }

  const missed: string[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(POOL, todo.length) }, async () => {
      while (next < todo.length) {
        const ip = todo[next++]
        const p = await fromIpWho(ip, signal)
        if (p) {
          cache.set(ip, p)
          places.set(ip, p)
        } else missed.push(ip)
      }
    }),
  )

  let failed = false
  if (missed.length) {
    const second = await fromGeoJs(missed, signal)
    for (const ip of missed) {
      const p = second?.get(ip)
      places.set(ip, p ?? null)
      // only remember a "nobody knows" when the second source really answered
      if (second) cache.set(ip, p ?? null)
      else failed = true
    }
  }
  return { places, failed }
}

/** What the map does with one hop */
export type Spot =
  | { kind: 'none' }
  | { kind: 'private' }
  | { kind: 'unknown' }
  /** located, but too far from the probe for the hop's latency */
  | { kind: 'far'; place: Place; km: number; maxKm: number; ms: number }
  | { kind: 'ok'; place: Place }

/** Light in fibre covers about 200 km per millisecond, so a reply that took 1 ms came from at most ~100 km away */
const KM_PER_RTT_MS = 100
/** Geolocation is city-level at best, for the probe as well as for the router */
const SLACK_KM = 300

/**
 * Decide which hops can be drawn. Latency gives a hard upper bound on how far a router can be from the
 * probe; a database location beyond it is wrong (anycast, or a backbone router registered at head office)
 * and is kept off the map. A hop cannot be slower than the hops behind it, so the bound uses the best
 * time seen from that hop onwards: routers often answer their own pings slowly.
 */
export function placeHops(hops: Hop[], origin: { lat: number; lon: number } | undefined, places: Map<string, Place | null>): Spot[] {
  const best: Array<number | undefined> = []
  let low: number | undefined
  for (let i = hops.length - 1; i >= 0; i--) {
    const m = hops[i].min
    if (m != null && (low == null || m < low)) low = m
    best[i] = low
  }
  return hops.map((h, i): Spot => {
    if (!h.address) return { kind: 'none' }
    if (isPrivateIP(h.address)) return { kind: 'private' }
    const place = places.get(h.address)
    if (!place) return { kind: 'unknown' }
    const ms = best[i]
    if (origin && ms != null) {
      const km = distanceKm(origin, place)
      const maxKm = ms * KM_PER_RTT_MS + SLACK_KM
      if (km > maxKm) return { kind: 'far', place, km, maxKm: ms * KM_PER_RTT_MS, ms }
    }
    return { kind: 'ok', place }
  })
}

/** The public addresses of a trace, in hop order, each once */
export const routeAddresses = (hops: Hop[]) => [...new Set(hops.map((h) => h.address).filter((a): a is string => !!a && !isPrivateIP(a)))]
