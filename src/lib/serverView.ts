import { fetchJson } from './net'

/** What /api/request echoes back: the request as this site's server received it */
export interface ServerView {
  /** Header names are lower-case and sorted by name, not in the order they were sent */
  headers: Array<[string, string]>
  connection: { httpProtocol?: string; tlsVersion?: string; tlsCipher?: string }
}

export function fetchServerView(signal?: AbortSignal): Promise<ServerView> {
  return fetchJson<ServerView>('/api/request', { signal, timeout: 8000 })
}

export type CompareId = 'userAgent' | 'languages' | 'platform' | 'brands' | 'mobile' | 'dnt' | 'gpc'

export interface CompareRow {
  id: CompareId
  /** What the page script reads; null when the browser has no such API */
  browser: string | boolean | null
  /** What the request carried; null when the header was not sent */
  server: string | boolean | null
  /** undefined: one side has nothing to compare with */
  match?: boolean
}

interface UaData {
  brands?: Array<{ brand: string; version: string }>
  mobile?: boolean
  platform?: string
}

/** What the page script can read, in the same shape as the request headers carry it */
export interface BrowserView {
  userAgent: string
  languages: string[]
  platform: string | null
  brands: string[] | null
  mobile: boolean | null
  dnt: boolean
  gpc: boolean
}

export function readBrowserView(): BrowserView {
  const nav = navigator as Navigator & { userAgentData?: UaData; globalPrivacyControl?: boolean }
  const uad = nav.userAgentData
  return {
    userAgent: navigator.userAgent,
    languages: navigator.languages?.length ? [...navigator.languages] : [navigator.language],
    platform: uad?.platform || null,
    brands: uad?.brands ? uad.brands.map((b) => `${b.brand} ${b.version}`) : null,
    mobile: typeof uad?.mobile === 'boolean' ? uad.mobile : null,
    dnt: navigator.doNotTrack === '1' || (window as unknown as { doNotTrack?: string }).doNotTrack === '1',
    gpc: nav.globalPrivacyControl === true,
  }
}

/** `"Chromium";v="130", "Not?A_Brand";v="99"` → ['Chromium 130', 'Not?A_Brand 99'] */
function parseBrands(h: string): string[] {
  return [...h.matchAll(/"((?:[^"\\]|\\.)*)"\s*;\s*v="([^"]*)"/g)].map((m) => `${m[1].replace(/\\(.)/g, '$1')} ${m[2]}`)
}

const unquote = (h: string) => h.trim().replace(/^"(.*)"$/, '$1')
const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n')
/** First language of an Accept-Language value, without its q weight */
const firstLang = (h: string) => h.split(',')[0]?.split(';')[0]?.trim().toLowerCase() ?? ''

export function compare(b: BrowserView, s: ServerView): CompareRow[] {
  const h = new Map(s.headers)
  const ua = h.get('user-agent') ?? null
  const al = h.get('accept-language') ?? null
  const chPlatform = h.get('sec-ch-ua-platform')
  const chBrands = h.get('sec-ch-ua')
  const chMobile = h.get('sec-ch-ua-mobile')
  const platform = chPlatform != null ? unquote(chPlatform) : null
  const brands = chBrands != null ? parseBrands(chBrands) : null
  const mobile = chMobile != null ? chMobile.trim() === '?1' : null
  const dnt = h.get('dnt') === '1'
  const gpc = h.get('sec-gpc') === '1'
  const both = <T,>(x: T | null, y: T | null, eq: (x: T, y: T) => boolean) => (x == null || y == null ? undefined : eq(x, y))

  return [
    { id: 'userAgent', browser: b.userAgent, server: ua, match: both(b.userAgent, ua, (x, y) => x === y) },
    // 有的浏览器只把第一种语言放进请求头，所以只比较首选语言
    { id: 'languages', browser: b.languages.join(', '), server: al, match: both(b.languages[0] ?? null, al, (x, y) => x.toLowerCase() === firstLang(y)) },
    { id: 'platform', browser: b.platform, server: platform, match: both(b.platform, platform, (x, y) => x === y) },
    { id: 'brands', browser: b.brands?.join(', ') ?? null, server: brands?.join(', ') ?? null, match: both(b.brands, brands, sameSet) },
    { id: 'mobile', browser: b.mobile, server: mobile, match: both(b.mobile, mobile, (x, y) => x === y) },
    // 这两个头只在开启时才发送，没有收到就等于「否」
    { id: 'dnt', browser: b.dnt, server: dnt, match: b.dnt === dnt },
    { id: 'gpc', browser: b.gpc, server: gpc, match: b.gpc === gpc },
  ]
}
