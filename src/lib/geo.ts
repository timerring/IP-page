/** Web Mercator cannot represent the poles */
const MAX_LAT = 85.0511

export const TILE = 256

/**
 * Position of a point on the Web Mercator world map, as fractions of the world's width and height
 * (0..1 from the antimeridian eastwards and from the north edge southwards). Multiply by
 * `2 ** zoom` for XYZ (slippy map) tile coordinates. `x` is not wrapped, so a longitude outside
 * ±180 lands outside 0..1.
 */
export function mercator(lat: number, lon: number) {
  const rad = (Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180
  return {
    x: (lon + 180) / 360,
    y: (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2,
  }
}

/** Great-circle distance in kilometres */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** A usable latitude / longitude pair, or undefined. Accepts numbers and numeric strings. */
export function coords(lat: unknown, lon: unknown): { lat: number; lon: number } | undefined {
  const parse = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)
  const a = parse(lat)
  const o = parse(lon)
  if (!Number.isFinite(a) || !Number.isFinite(o) || Math.abs(a) > 90 || Math.abs(o) > 180) return undefined
  // 0,0 是很多接口在没有数据时填的占位值，那里是几内亚湾的海面，不会是真实的定位结果
  if (a === 0 && o === 0) return undefined
  return { lat: a, lon: o }
}
