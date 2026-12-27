import type { FlatCity } from './mmdb'

/**
 * City databases that have finished loading in this tab, kept apart from mmdb.ts so that other
 * pages can use an already loaded database without pulling the mmdb reader and its Buffer
 * polyfill into their own bundle.
 */
type CityReader = { get: (ip: string) => FlatCity | null }
const loaded = new Map<string, CityReader>()

export function registerCityDb(name: string, family: 4 | 6, reader: CityReader) {
  loaded.set(`${name}-${family}`, reader)
}

/**
 * Look an address up in the offline databases the visitor has already downloaded on the IP Insight
 * page. `undefined` means no database for this IP version is loaded, `null` that the address is in none of them.
 */
export function lookupLoadedCity(ip: string, family: 4 | 6): { record: FlatCity; db: string } | null | undefined {
  let any = false
  for (const name of ['geolite2', 'dbip']) {
    const reader = loaded.get(`${name}-${family}`)
    if (!reader) continue
    any = true
    try {
      const record = reader.get(ip)
      if (record) return { record, db: name }
    } catch {
      /* a malformed address is simply not in the database */
    }
  }
  return any ? null : undefined
}
