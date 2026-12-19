import { fetchJson } from './net'

const V4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
export const isIPv4 = (s: string) => V4.test(s.trim())
export function isIPv6(s: string): boolean {
  const v = s.trim()
  if (!v.includes(':')) return false
  try {
    new URL(`http://[${v}]/`)
    return true
  } catch {
    return false
  }
}
export const isIP = (s: string) => isIPv4(s) || isIPv6(s)

/** 内网 / 保留地址（不可能是公网出口） */
export function isPrivateIP(ip: string): boolean {
  if (isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number)
    return a === 10 || a === 127 || a === 0 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224
  }
  const v = ip.toLowerCase()
  return v === '::1' || v === '::' || v.startsWith('fe80:') || v.startsWith('fc') || v.startsWith('fd')
}

/** 隐藏 IP：保留前半部分 */
export function maskIP(ip: string): string {
  if (isIPv4(ip)) return ip.split('.').slice(0, 2).join('.') + '.*.*'
  if (isIPv6(ip)) return ip.split(':').slice(0, 2).join(':') + ':*:*:*'
  return '*'
}

export function flagEmoji(cc?: string | null): string {
  if (!cc || !/^[A-Za-z]{2}$/.test(cc)) return '🏳️'
  const up = cc.toUpperCase()
  return String.fromCodePoint(...[...up].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65))
}

/** 国家/地区代码 → 中文名称 */
export const regionName = (() => {
  try {
    const dn = new Intl.DisplayNames(['zh-Hans'], { type: 'region' })
    return (cc: string) => dn.of(cc.toUpperCase()) ?? cc
  } catch {
    return (cc: string) => cc
  }
})()

export function joinGeo(...parts: Array<string | number | null | undefined>): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of parts) {
    if (p == null) continue
    const s = String(p).trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out.join(' ')
}

export interface IpSbGeo {
  ip: string
  country?: string
  country_code?: string
  region?: string
  city?: string
  isp?: string
  organization?: string
  asn?: number
  asn_organization?: string
}

export interface GeoSummary {
  ip: string
  countryCode?: string
  geoString: string
  asn?: number
  org?: string
}

const geoCache = new Map<string, Promise<GeoSummary>>()

/** 通过 api.ip.sb 查询任意 IP 的归属地（带内存缓存） */
export function lookupGeo(ip: string): Promise<GeoSummary> {
  let p = geoCache.get(ip)
  if (!p) {
    p = fetchJson<IpSbGeo>(`https://api.ip.sb/geoip/${encodeURIComponent(ip)}`, { timeout: 8000 }).then((d) => ({
      ip,
      countryCode: d.country_code,
      geoString: joinGeo(d.country, d.region !== d.city ? d.region : undefined, d.city, d.isp || d.organization),
      asn: d.asn,
      org: d.asn_organization || d.organization,
    }))
    p.catch(() => geoCache.delete(ip))
    geoCache.set(ip, p)
  }
  return p
}
