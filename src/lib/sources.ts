import { cfTrace, fetchJson, fetchText } from './net'
import { joinGeo } from './ip'

export interface SourceResult {
  ip: string
  geo: string
  countryCode?: string
}

export async function fromIp138(signal?: AbortSignal): Promise<SourceResult> {
  const html = await fetchText(`https://${new Date().getFullYear()}.ip138.com/`, { signal })
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const ip = doc.querySelector('a[href*="iplookup"]')?.textContent?.trim() || html.match(/(\d{1,3}(?:\.\d{1,3}){3})/)?.[1]
  if (!ip) throw new Error('Parse error')
  const geo = [...doc.querySelectorAll('span')].map((s) => s.textContent || '').find((t) => t.includes('来自'))
  return { ip, geo: (geo || '').replace(/^.*来自[:：]/, '').trim() }
}

export async function fromIpCn(signal?: AbortSignal): Promise<SourceResult> {
  const text = await fetchText('https://my.ip.cn/', { signal })
  const m = text.match(/ip[:：]\s*([0-9a-fA-F:.]+)\s*归属地[:：]\s*(.*)/)
  if (!m) throw new Error('Parse error')
  return { ip: m[1], geo: m[2].trim() }
}

/** IPIP.net：服务器在中国大陆，location 依次是国家、省、市、区县、运营商 */
export async function fromIpip(signal?: AbortSignal): Promise<SourceResult> {
  const d = await fetchJson<{ ret?: string; data?: { ip?: string; location?: string[] } }>('https://myip.ipip.net/json', { signal })
  if (d.ret !== 'ok' || !d.data?.ip) throw new Error('Parse error')
  return { ip: d.data.ip, geo: joinGeo(...(d.data.location ?? [])) }
}

export interface CfGeo {
  ip: string
  colo?: string
  country?: string
  region?: string
  city?: string
  asn?: number
  asOrganization?: string
}

/** 优先使用自己部署的 Cloudflare Pages Function（/api/geo），失败时回退到公共 trace */
export async function fromCloudflare(signal?: AbortSignal): Promise<SourceResult> {
  try {
    const d = await fetchJson<CfGeo>('/api/geo', { signal, timeout: 6000 })
    // 本地开发时（wrangler pages dev）拿到的是回环地址，回退到公共 trace
    if (!d.ip || d.ip === '::1' || d.ip.startsWith('127.')) throw new Error()
    return {
      ip: d.ip,
      countryCode: d.country,
      geo: joinGeo(d.country, d.region, d.city, d.asn ? `AS${d.asn}` : undefined, d.asOrganization),
    }
  } catch {
    const t = await cfTrace('www.cloudflare.com')
    return { ip: t.ip, countryCode: t.loc, geo: joinGeo(t.loc, t.colo && `(${t.colo})`) }
  }
}

interface IpinfoJson {
  ip: string
  city?: string
  region?: string
  country?: string
  org?: string
}

export async function fromIpinfo(signal?: AbortSignal): Promise<SourceResult> {
  const d = await fetchJson<IpinfoJson>('https://ipinfo.io/json', { signal })
  return { ip: d.ip, countryCode: d.country, geo: joinGeo(d.country, d.city, d.org) }
}

interface IpwhoisJson {
  ip?: string
  success?: boolean
  message?: string
  country_code?: string
  region?: string
  city?: string
  connection?: { asn?: number; org?: string; isp?: string }
}

export async function fromIpwhois(signal?: AbortSignal): Promise<SourceResult> {
  const d = await fetchJson<IpwhoisJson>('https://ipwho.is/', { signal })
  if (d.success === false || !d.ip) throw new Error(d.message || 'Lookup failed')
  const c = d.connection
  return { ip: d.ip, countryCode: d.country_code, geo: joinGeo(d.country_code, d.region, d.city, c?.asn ? `AS${c.asn}` : undefined, c?.org || c?.isp) }
}

export interface IpSbSelf {
  ip: string
  country?: string
  country_code?: string
  region?: string
  city?: string
  isp?: string
  organization?: string
  asn?: number
  asn_organization?: string
  timezone?: string
  latitude?: number
  longitude?: number
}

export function fromIpSbFamily(family: 4 | 6, signal?: AbortSignal) {
  return fetchJson<IpSbSelf>(`https://api-ipv${family}.ip.sb/geoip`, { signal, timeout: 8000 })
}
