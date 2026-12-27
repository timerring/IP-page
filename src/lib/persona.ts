/**
 * Persona check: does this browser look like a local of a chosen country?
 *
 * Signals are collected from the network (exit IPs, IP type, WebRTC, DNS resolvers) and from the
 * browser itself (time zone, languages, fonts, regional formats), then compared with what a
 * typical local machine of that country would show. Everything is evaluated in the browser.
 */
import type { Key, Locale } from '../i18n'
import { runDnsExit } from './dnsExit'
import { probeFonts } from './fingerprint'
import { isIP, isIPv4, isPrivateIP, lookupGeo } from './ip'
import { cfTrace, fetchJson, sleep } from './net'
import { fromIpSbFamily } from './sources'
import { browserTimeZone, formatOffset, tzOffsetMinutes } from './tz'
import { gatherAll, type Gathered } from './webrtc'

/* ---------- country profile ---------- */

/**
 * Languages residents commonly run their devices in, in addition to the one CLDR considers most
 * likely for the country. Only countries where a second language is really common on local machines.
 */
const EXTRA_LANGUAGES: Record<string, string[]> = {
  AE: ['en'], BD: ['en'], BE: ['fr', 'de'], BY: ['be', 'ru'], CA: ['en', 'fr'], CH: ['de', 'fr', 'it'], CM: ['en', 'fr'],
  CY: ['el', 'tr', 'en'], DZ: ['fr'], EE: ['ru'], ES: ['ca', 'eu', 'gl'], FI: ['sv'], GH: ['en'], HK: ['zh', 'en'], IE: ['en', 'ga'],
  IL: ['he', 'ar', 'ru', 'en'], IN: ['hi', 'en'], KE: ['sw', 'en'], KG: ['ky', 'ru'], KZ: ['kk', 'ru'], LB: ['fr', 'en'],
  LK: ['si', 'ta', 'en'], LU: ['lb', 'fr', 'de'], LV: ['ru'], MA: ['fr'], MD: ['ro', 'ru'], MO: ['zh', 'pt', 'en'], MT: ['mt', 'en'],
  MY: ['ms', 'en', 'zh'], NG: ['en'], NO: ['nb', 'nn'], NZ: ['en', 'mi'], PH: ['fil', 'en'], PK: ['ur', 'en'], PR: ['es', 'en'],
  QA: ['en'], RW: ['rw', 'en', 'fr'], SG: ['en', 'zh', 'ms', 'ta'], TN: ['fr'], TZ: ['sw', 'en'], UA: ['uk', 'ru'], UG: ['en', 'sw'],
  US: ['en', 'es'], UZ: ['uz', 'ru'], ZA: ['en', 'af', 'zu'],
}

/** Legacy and macro-language codes browsers still report */
const LANG_ALIAS: Record<string, string> = { iw: 'he', in: 'id', tl: 'fil', no: 'nb', cmn: 'zh', yue: 'zh', mo: 'ro' }
const baseLang = (tag: string) => {
  const b = tag.toLowerCase().split(/[-_]/)[0]
  return LANG_ALIAS[b] ?? b
}

/**
 * Fonts that show a machine was set up for a writing system: the ones Windows adds with a language
 * pack, the system fonts of macOS / iOS and the usual Linux packages. Fonts that every Windows
 * install carries regardless of language (Microsoft YaHei, Yu Gothic, Malgun Gothic, Nirmala UI…)
 * are left out because they would pass for everyone. Latin, Cyrillic and Greek have no entry:
 * every system renders them.
 */
const SCRIPT_FONTS: Record<string, { fonts: string[]; sample: string }> = {
  Jpan: { fonts: ['Hiragino Sans', 'Hiragino Kaku Gothic ProN', 'Hiragino Mincho ProN', 'Meiryo', 'MS Mincho', 'MS PGothic', 'Yu Mincho', 'BIZ UDGothic', 'Noto Sans CJK JP', 'Noto Sans JP', 'IPAGothic', 'TakaoGothic', 'VL Gothic'], sample: 'あア漢' },
  Hans: { fonts: ['PingFang SC', 'Songti SC', 'STHeiti', 'Hiragino Sans GB', 'SimHei', 'KaiTi', 'FangSong', 'DengXian', 'Noto Sans CJK SC', 'Noto Sans SC', 'Source Han Sans SC', 'WenQuanYi Micro Hei', 'WenQuanYi Zen Hei'], sample: '汉字简体' },
  Hant: { fonts: ['PingFang TC', 'PingFang HK', 'Heiti TC', 'Songti TC', 'MingLiU', 'PMingLiU', 'MingLiU_HKSCS', 'DFKai-SB', 'Noto Sans CJK TC', 'Noto Sans TC', 'Noto Sans HK', 'Source Han Sans TC'], sample: '漢字繁體' },
  Kore: { fonts: ['Apple SD Gothic Neo', 'AppleGothic', 'Gulim', 'Dotum', 'Batang', 'Gungsuh', 'Noto Sans CJK KR', 'Noto Sans KR', 'NanumGothic', 'NanumMyeongjo', 'UnDotum'], sample: '한글' },
  Arab: { fonts: ['Geeza Pro', 'Al Nile', 'Baghdad', 'Damascus', 'Traditional Arabic', 'Arabic Typesetting', 'Simplified Arabic', 'Sakkal Majalla', 'Aldhabi', 'Noto Sans Arabic', 'Noto Naskh Arabic', 'Amiri', 'KacstOne'], sample: 'عربي' },
  Hebr: { fonts: ['Arial Hebrew', 'New Peninim MT', 'Raanana', 'David', 'Miriam', 'Gisha', 'FrankRuehl', 'Narkisim', 'Noto Sans Hebrew', 'Noto Serif Hebrew'], sample: 'עברית' },
  Thai: { fonts: ['Thonburi', 'Sukhumvit Set', 'Ayuthaya', 'Angsana New', 'Cordia New', 'Browallia New', 'DilleniaUPC', 'Noto Sans Thai', 'Noto Serif Thai', 'Loma', 'Garuda'], sample: 'ไทย' },
  Deva: { fonts: ['Kohinoor Devanagari', 'Devanagari Sangam MN', 'Devanagari MT', 'Mangal', 'Aparajita', 'Kokila', 'Utsaah', 'Noto Sans Devanagari', 'Lohit Devanagari'], sample: 'हिन्दी' },
  Beng: { fonts: ['Kohinoor Bangla', 'Bangla Sangam MN', 'Bangla MN', 'Vrinda', 'Shonar Bangla', 'Noto Sans Bengali', 'Lohit Bengali'], sample: 'বাংলা' },
  Taml: { fonts: ['Tamil Sangam MN', 'Tamil MN', 'InaiMathi', 'Latha', 'Vijaya', 'Noto Sans Tamil', 'Lohit Tamil'], sample: 'தமிழ்' },
  Telu: { fonts: ['Kohinoor Telugu', 'Telugu Sangam MN', 'Telugu MN', 'Gautami', 'Vani', 'Noto Sans Telugu', 'Lohit Telugu'], sample: 'తెలుగు' },
  Knda: { fonts: ['Kannada Sangam MN', 'Kannada MN', 'Tunga', 'Noto Sans Kannada'], sample: 'ಕನ್ನಡ' },
  Mlym: { fonts: ['Malayalam Sangam MN', 'Malayalam MN', 'Kartika', 'Noto Sans Malayalam'], sample: 'മലയാളം' },
  Gujr: { fonts: ['Gujarati Sangam MN', 'Gujarati MT', 'Shruti', 'Noto Sans Gujarati'], sample: 'ગુજરાતી' },
  Guru: { fonts: ['Gurmukhi MN', 'Gurmukhi Sangam MN', 'Raavi', 'Noto Sans Gurmukhi'], sample: 'ਪੰਜਾਬੀ' },
  Sinh: { fonts: ['Sinhala Sangam MN', 'Sinhala MN', 'Iskoola Pota', 'Noto Sans Sinhala'], sample: 'සිංහල' },
  Mymr: { fonts: ['Myanmar Sangam MN', 'Myanmar MN', 'Myanmar Text', 'Noto Sans Myanmar', 'Padauk'], sample: 'မြန်မာ' },
  Khmr: { fonts: ['Khmer Sangam MN', 'Khmer MN', 'DaunPenh', 'MoolBoran', 'Noto Sans Khmer'], sample: 'ខ្មែរ' },
  Laoo: { fonts: ['Lao Sangam MN', 'Lao MN', 'DokChampa', 'Noto Sans Lao'], sample: 'ລາວ' },
  Ethi: { fonts: ['Kefa', 'Nyala', 'Noto Sans Ethiopic', 'Abyssinica SIL'], sample: 'አማርኛ' },
  Geor: { fonts: ['Noto Sans Georgian', 'Noto Serif Georgian', 'BPG Glaho', 'DejaVu Sans'], sample: 'ქართული' },
  Armn: { fonts: ['Mshtakan', 'Noto Sans Armenian', 'Noto Serif Armenian'], sample: 'Հայերեն' },
}

export interface Profile {
  cc: string
  /** Languages a local plausibly uses, most likely first */
  languages: string[]
  /** Writing system of the main language when it needs dedicated fonts */
  fontScript?: string
  /** IANA zones used in the country; null when the browser cannot tell */
  timeZones: string[] | null
}

export function buildProfile(cc: string): Profile {
  const languages: string[] = []
  let fontScript: string | undefined
  try {
    const max = new Intl.Locale('und', { region: cc }).maximize()
    if (max.language && max.language !== 'und') languages.push(baseLang(max.language))
    if (max.script && SCRIPT_FONTS[max.script]) fontScript = max.script
  } catch {
    /* unknown region */
  }
  for (const l of EXTRA_LANGUAGES[cc] ?? []) if (!languages.includes(l)) languages.push(l)

  let timeZones: string[] | null = null
  try {
    // getTimeZones() is the current spec; .timeZones is what older Chrome / Safari shipped
    const loc = new Intl.Locale('und', { region: cc }) as Intl.Locale & { getTimeZones?: () => string[]; timeZones?: string[] }
    const z = loc.getTimeZones?.() ?? loc.timeZones
    if (Array.isArray(z) && z.length) timeZones = z
  } catch {
    /* unsupported */
  }
  return { cc, languages, fontScript, timeZones }
}

/* ---------- observation ---------- */

export interface Exit {
  source: string
  ip: string
  cc?: string
  tz?: string
  asn?: number
  org?: string
}

export interface IpFlags {
  hosting: boolean
  vpn: boolean
  proxy: boolean
  tor: boolean
  mobile: boolean
}

export interface Resolver {
  ip: string
  cc?: string
  asn?: number
  org?: string
  /** Seen by a detection service outside mainland China, so it is the resolver overseas sites are reached through */
  intl: boolean
  /** A global anycast resolver (Google, Cloudflare…): where its node sits says nothing about the user */
  public: boolean
}

export interface BrowserObs {
  languages: string[]
  timeZone?: string
  /** Offset of the JavaScript clock from UTC, minutes */
  clockOffset: number
  /** Offset the reported time zone name should have right now, minutes */
  zoneOffset: number | null
  /** Locale the browser formats numbers and dates in by default */
  locale: string
}

export interface Observation {
  exits: Exit[]
  ipType: IpFlags | null
  /** null: WebRTC is unavailable in this browser */
  webrtc: Gathered | null
  /** Country of each public address WebRTC revealed */
  srflxCc: Record<string, string | undefined>
  resolvers: Resolver[]
  browser: BrowserObs
  /** Marker fonts found for the profile's script; null when no script needs checking */
  fonts: string[] | null
}

const validCc = (cc?: string | null) => (cc && /^[A-Za-z]{2}$/.test(cc) && !/^(xx|t1)$/i.test(cc) ? cc.toUpperCase() : undefined)

/** Cloudflare-fronted sites whose /cdn-cgi/trace shows the exit used to reach them */
const TRACE_HOSTS = ['www.cloudflare.com', 'chatgpt.com', 'x.com', 'gateway.discord.gg']

async function collectExits(signal: AbortSignal): Promise<Exit[]> {
  const ipSb = (family: 4 | 6) => async (): Promise<Exit> => {
    const d = await fromIpSbFamily(family, signal)
    return { source: `ip.sb IPv${family}`, ip: d.ip, cc: validCc(d.country_code), tz: d.timezone, asn: d.asn, org: d.asn_organization || d.isp || d.organization }
  }
  const own = async (): Promise<Exit> => {
    const d = await fetchJson<{ ip?: string; country?: string; timezone?: string }>('/api/geo', { signal, timeout: 6000 })
    // wrangler pages dev answers with a loopback address
    if (!d.ip || d.ip === '::1' || d.ip.startsWith('127.')) throw new Error('loopback')
    return { source: 'Cloudflare', ip: d.ip, cc: validCc(d.country), tz: d.timezone }
  }
  const ipinfo = async (): Promise<Exit> => {
    const d = await fetchJson<{ ip: string; country?: string; timezone?: string }>('https://ipinfo.io/json', { signal })
    return { source: 'IPinfo', ip: d.ip, cc: validCc(d.country), tz: d.timezone }
  }
  const trace = (host: string) => async (): Promise<Exit> => {
    const t = await cfTrace(host, 6000)
    return { source: host, ip: t.ip, cc: validCc(t.loc) }
  }
  const settled = await Promise.allSettled([ipSb(4), ipSb(6), own, ipinfo, ...TRACE_HOSTS.map(trace)].map((f) => f()))
  return settled.flatMap((r) => (r.status === 'fulfilled' && isIP(r.value.ip) ? [r.value] : []))
}

type IpapiIs = { is_datacenter?: boolean; is_vpn?: boolean; is_proxy?: boolean; is_tor?: boolean; is_mobile?: boolean }

/**
 * ipapi.is classifies the caller's own address and can be asked straight from the browser, but it
 * leaves the flags out for some callers and is on several block lists. ip-api.com (through this
 * site's proxy, it has no HTTPS on the free tier) is the fallback; its "proxy" covers VPN and Tor too.
 */
async function collectIpType(exits: Exit[], signal: AbortSignal): Promise<IpFlags | null> {
  const d = await fetchJson<IpapiIs>('https://api.ipapi.is/', { signal, timeout: 8000 }).catch(() => null)
  if (d && typeof d.is_datacenter === 'boolean') {
    return { hosting: d.is_datacenter, vpn: d.is_vpn === true, proxy: d.is_proxy === true, tor: d.is_tor === true, mobile: d.is_mobile === true }
  }
  const ip = (exits.find((e) => isIPv4(e.ip)) ?? exits[0])?.ip
  if (!ip) return null
  const r = await fetchJson<{ status?: string; hosting?: boolean; proxy?: boolean; mobile?: boolean }>(`/api/lookup?provider=ip-api&ip=${encodeURIComponent(ip)}`, { signal, timeout: 8000 }).catch(() => null)
  if (r?.status !== 'success' || typeof r.hosting !== 'boolean') return null
  return { hosting: r.hosting, vpn: false, proxy: r.proxy === true, tor: false, mobile: r.mobile === true }
}

/** DNS detection has no natural end (some services answer slowly or never), so stop after a deadline */
const DNS_DEADLINE = 12000

async function collectResolvers(signal: AbortSignal, locale: Locale): Promise<Resolver[]> {
  const ctrl = new AbortController()
  signal.addEventListener('abort', () => ctrl.abort(), { once: true })
  const seen = new Map<string, { cc?: string; name?: string }>()
  const intl = new Set<string>()
  const done = runDnsExit((ip, _provider, domestic, extra) => {
    if (!isIP(ip) || isPrivateIP(ip)) return
    if (!domestic) intl.add(ip)
    const cur = seen.get(ip)
    seen.set(ip, { cc: cur?.cc ?? validCc(extra?.cc), name: cur?.name ?? (extra?.geo || undefined) })
  }, ctrl.signal, locale)
  await Promise.race([done, sleep(DNS_DEADLINE)])
  ctrl.abort()

  // A public resolver answers from dozens of addresses in a handful of networks, and the geolocation
  // source refuses after a burst of lookups. So: one answer per network, taken from what the detection
  // service already said about any address in it; only networks nobody described are looked up, a few at most.
  const nets = new Map<string, { cc?: string; name?: string }>()
  for (const [ip, v] of seen) {
    const cur = nets.get(netOf(ip))
    nets.set(netOf(ip), { cc: cur?.cc ?? v.cc, name: cur?.name ?? v.name })
  }
  let lookups = 0
  const byNet = new Map<string, Promise<{ cc?: string; asn?: number; org?: string }>>()
  const describe = (ip: string) => {
    const net = netOf(ip)
    let p = byNet.get(net)
    if (!p) {
      const told = nets.get(net)
      p =
        told?.name || lookups >= MAX_DNS_LOOKUPS
          ? Promise.resolve({ cc: told?.cc, org: told?.name })
          : (lookups++, lookupGeo(ip).then((g) => ({ cc: validCc(g.countryCode) ?? told?.cc, asn: g.asn, org: g.org }), () => ({ cc: told?.cc })))
      byNet.set(net, p)
    }
    return p
  }
  return Promise.all(
    [...seen.keys()].map(async (ip): Promise<Resolver> => {
      const d = await describe(ip)
      return { ip, cc: d.cc, asn: d.asn, org: d.org, intl: intl.has(ip), public: (!!d.asn && PUBLIC_DNS_ASN.has(d.asn)) || (!!d.org && PUBLIC_DNS_NAME.test(d.org)) }
    }),
  )
}

/** How many resolver networks are geolocated when the detection services did not describe them */
const MAX_DNS_LOOKUPS = 6

/** The network an address is in, coarsely: its /24 for IPv4, its first three groups for IPv6 */
export const netOf = (ip: string) => (isIPv4(ip) ? ip.split('.').slice(0, 3).join('.') : ip.toLowerCase().split(':').slice(0, 3).join(':'))

export function observeBrowser(): BrowserObs {
  const timeZone = browserTimeZone()
  let locale = 'en'
  try {
    locale = new Intl.DateTimeFormat().resolvedOptions().locale
  } catch {
    /* keep default */
  }
  return {
    languages: [...(navigator.languages?.length ? navigator.languages : [navigator.language])].filter(Boolean),
    timeZone,
    clockOffset: -new Date().getTimezoneOffset(),
    zoneOffset: timeZone ? tzOffsetMinutes(timeZone) : null,
    locale,
  }
}

/** The parts of the collection the page shows progress for */
export type Step = 'ip' | 'webrtc' | 'dns' | 'browser'
export const STEPS: Step[] = ['ip', 'webrtc', 'dns', 'browser']

export async function collect(profile: Profile, locale: Locale, signal: AbortSignal, onStep?: (done: Step) => void): Promise<Observation> {
  const mark = <T,>(step: Step, p: Promise<T>) =>
    p.finally(() => {
      if (!signal.aborted) onStep?.(step)
    })
  const webrtcP: Promise<Gathered | null> = typeof RTCPeerConnection === 'undefined' ? Promise.resolve(null) : gatherAll().catch(() => ({ host: [], srflx: [] }))
  const exitsP = collectExits(signal)
  const typeP = exitsP.then((e) => collectIpType(e, signal))
  const [exits, ipType, webrtc, resolvers] = await Promise.all([exitsP, mark('ip', typeP), mark('webrtc', webrtcP), mark('dns', collectResolvers(signal, locale))])
  const srflxCc: Record<string, string | undefined> = {}
  const webIps = new Set(exits.map((e) => e.ip))
  await Promise.all(
    (webrtc?.srflx ?? [])
      .filter((ip) => !webIps.has(ip))
      .map(async (ip) => {
        srflxCc[ip] = validCc((await lookupGeo(ip).catch(() => null))?.countryCode)
      }),
  )
  const script = profile.fontScript && SCRIPT_FONTS[profile.fontScript]
  const browser = observeBrowser()
  const fonts = script ? probeFonts(script.fonts, `mmmmmmmmmmlli ${script.sample}`) : null
  if (!signal.aborted) onStep?.('browser')
  return { exits, ipType, webrtc, srflxCc, resolvers, browser, fonts }
}

/* ---------- evaluation ---------- */

export type CheckId = 'ipCountry' | 'ipType' | 'tzTarget' | 'lang' | 'fonts' | 'formats' | 'exits' | 'ipTz' | 'tzReal' | 'webrtc' | 'dns'
/** match: do I look like the target country? coherence: do my signals agree with each other? leak: is my real location escaping? */
export type Axis = 'match' | 'coherence' | 'leak'
/** public: any site sees it; probed: needs an active probe; risk: only anti-fraud stacks look this deep */
export type Visibility = 'public' | 'probed' | 'risk'
export type Verdict = 'pass' | 'mismatch' | 'unnatural' | 'leak' | 'na'
export type IpTypeName = 'hosting' | 'vpn' | 'proxy' | 'tor' | 'mobile' | 'residential'

/** A value shown in the report; the page turns codes into localized names */
export type Val =
  | { k: 'cc'; v: string }
  | { k: 'lang'; v: string }
  | { k: 'script'; v: string }
  | { k: 'type'; v: IpTypeName }
  | { k: 'key'; v: Key }
  | { k: 'text'; v: string }

export interface CheckResult {
  id: CheckId
  axis: Axis
  vis: Visibility
  verdict: Verdict
  expected?: Val[]
  actual?: Val[]
}

const CHECKS: Array<{ id: CheckId; axis: Axis; vis: Visibility }> = [
  { id: 'ipCountry', axis: 'match', vis: 'public' },
  { id: 'ipType', axis: 'match', vis: 'risk' },
  { id: 'tzTarget', axis: 'match', vis: 'public' },
  { id: 'lang', axis: 'match', vis: 'public' },
  { id: 'fonts', axis: 'match', vis: 'probed' },
  { id: 'formats', axis: 'match', vis: 'risk' },
  { id: 'exits', axis: 'coherence', vis: 'risk' },
  { id: 'ipTz', axis: 'coherence', vis: 'public' },
  { id: 'tzReal', axis: 'coherence', vis: 'probed' },
  { id: 'webrtc', axis: 'leak', vis: 'probed' },
  { id: 'dns', axis: 'leak', vis: 'probed' },
]

/** Anycast public resolvers: their exit address says nothing about where the user is */
/** The same operators by name, for resolvers described only by the detection service's text */
const PUBLIC_DNS_NAME = /cloudflare|google|opendns|cisco|quad9|nextdns|adguard|control ?d|cleanbrowsing/i

export const PUBLIC_DNS_ASN = new Set([15169, 13335, 36692, 19281, 42, 34939, 212772])

const uniq = <T,>(a: T[]) => [...new Set(a)]
const text = (v: string): Val => ({ k: 'text', v })
const ccVals = (ccs: string[]): Val[] => ccs.map((v) => ({ k: 'cc', v }))

/** How a locale writes a number, a date and the clock: the three things regional settings change */
function formatSignature(locale: string): string | null {
  try {
    const num = new Intl.NumberFormat(locale).format(1234567.89)
    const date = new Intl.DateTimeFormat(locale, { timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 11, 25)))
    const hc = (new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions() as { hourCycle?: string }).hourCycle
    return `${num} · ${date} · ${hc === 'h11' || hc === 'h12' ? '12h' : '24h'}`
  } catch {
    return null
  }
}

function scriptOf(lang: string): string | undefined {
  try {
    return new Intl.Locale(lang).maximize().script
  } catch {
    return undefined
  }
}

type Outcome = { verdict: Verdict; expected?: Val[]; actual?: Val[] }
const NA: Outcome = { verdict: 'na' }

export function evaluate(profile: Profile, o: Observation): CheckResult[] {
  const target = profile.cc
  const exitCcs = uniq(o.exits.flatMap((e) => (e.cc ? [e.cc] : [])))
  const b = o.browser

  const run: Record<CheckId, () => Outcome> = {
    ipCountry: () => {
      if (!exitCcs.length) return NA
      return { verdict: exitCcs.every((c) => c === target) ? 'pass' : 'mismatch', expected: ccVals([target]), actual: ccVals(exitCcs) }
    },

    ipType: () => {
      const f = o.ipType
      if (!f) return NA
      const bad = (['hosting', 'vpn', 'proxy', 'tor'] as const).filter((k) => f[k])
      const actual: IpTypeName[] = bad.length ? bad : [f.mobile ? 'mobile' : 'residential']
      return { verdict: bad.length ? 'mismatch' : 'pass', expected: [{ k: 'type', v: 'residential' }], actual: actual.map((v) => ({ k: 'type', v })) }
    },

    tzTarget: () => {
      const zones = profile.timeZones
      if (!b.timeZone || !zones) return NA
      // browsers may report an alias (Asia/Calcutta for Asia/Kolkata), so an equal offset also counts
      const ok = zones.includes(b.timeZone) || (b.zoneOffset != null && zones.some((z) => tzOffsetMinutes(z) === b.zoneOffset))
      const shown = zones.slice(0, 3).join(', ') + (zones.length > 3 ? ` +${zones.length - 3}` : '')
      return { verdict: ok ? 'pass' : 'mismatch', expected: [text(shown)], actual: [text(b.timeZone)] }
    },

    lang: () => {
      if (!profile.languages.length || !b.languages.length) return NA
      const primary = baseLang(b.languages[0])
      return {
        verdict: profile.languages.includes(primary) ? 'pass' : 'mismatch',
        expected: profile.languages.map((v) => ({ k: 'lang', v })),
        actual: [text(b.languages.slice(0, 4).join(', '))],
      }
    },

    fonts: () => {
      if (!profile.fontScript || !o.fonts) return NA
      // someone browsing in another local language written in a different script (English in India) needs no such fonts
      const primary = b.languages[0] && baseLang(b.languages[0])
      if (primary && profile.languages.includes(primary) && scriptOf(primary) !== profile.fontScript && profile.languages[0] !== primary) return NA
      return {
        verdict: o.fonts.length ? 'pass' : 'mismatch',
        expected: [{ k: 'script', v: profile.fontScript }],
        actual: [text(o.fonts.length ? o.fonts.slice(0, 3).join(', ') + (o.fonts.length > 3 ? ` +${o.fonts.length - 3}` : '') : '—')],
      }
    },

    formats: () => {
      const actual = formatSignature(b.locale)
      if (!actual || !profile.languages.length) return NA
      // compare within the browser's own language when locals use it too, so only the region part is judged
      const lang = baseLang(b.locale)
      const langs = profile.languages.includes(lang) ? [lang] : profile.languages
      const expected = uniq(langs.flatMap((l) => formatSignature(`${l}-${target}`) ?? []))
      if (!expected.length) return NA
      return { verdict: expected.includes(actual) ? 'pass' : 'mismatch', expected: [text(expected[0])], actual: [text(actual)] }
    },

    exits: () => {
      if (o.exits.filter((e) => e.cc).length < 2) return NA
      return { verdict: exitCcs.length > 1 ? 'unnatural' : 'pass', actual: ccVals(exitCcs) }
    },

    ipTz: () => {
      const e = o.exits.find((x) => x.tz && isIPv4(x.ip)) ?? o.exits.find((x) => x.tz)
      const off = e?.tz ? tzOffsetMinutes(e.tz) : null
      if (!e?.tz || off == null) return NA
      return {
        verdict: off === b.clockOffset ? 'pass' : 'unnatural',
        expected: [text(`${e.tz} (${formatOffset(off)})`)],
        actual: [text(b.timeZone ? `${b.timeZone} (${formatOffset(b.clockOffset)})` : formatOffset(b.clockOffset))],
      }
    },

    tzReal: () => {
      if (!b.timeZone || b.zoneOffset == null) return NA
      return {
        verdict: b.zoneOffset === b.clockOffset ? 'pass' : 'unnatural',
        expected: [text(`${b.timeZone} = ${formatOffset(b.zoneOffset)}`)],
        actual: [text(formatOffset(b.clockOffset))],
      }
    },

    webrtc: () => {
      const srflx = o.webrtc?.srflx ?? []
      if (!srflx.length) return NA
      const webIps = new Set(o.exits.map((e) => e.ip))
      const families = new Set(o.exits.map((e) => isIPv4(e.ip)))
      const leaked = srflx.filter((ip) => {
        if (webIps.has(ip)) return false
        // a web exit of the same IP version is known and differs: UDP bypasses the proxy
        if (families.has(isIPv4(ip))) return true
        // no web exit of that version to compare with: judge by country
        const cc = o.srflxCc[ip]
        return !!cc && exitCcs.length > 0 && !exitCcs.includes(cc)
      })
      const show = (ip: string) => text(o.srflxCc[ip] ? `${ip} (${o.srflxCc[ip]})` : ip)
      return leaked.length ? { verdict: 'leak', actual: leaked.map(show) } : { verdict: 'pass', actual: srflx.map(show) }
    },

    dns: () => {
      if (!o.resolvers.length) return NA
      const local = o.resolvers.filter((r) => !r.public)
      const ccs = uniq(local.flatMap((r) => (r.cc ? [r.cc] : [])))
      const actual: Val[] = ccVals(ccs)
      if (local.length < o.resolvers.length) actual.push({ k: 'key', v: 'persona.publicDns' })
      const foreign = ccs.filter((c) => c !== target)
      // a resolver in a country your IP is not in gives away another location; one that merely follows your IP is just not local
      const verdict: Verdict = !foreign.length ? 'pass' : foreign.some((c) => !exitCcs.includes(c)) ? 'leak' : 'mismatch'
      return { verdict, expected: ccVals([target]), actual }
    },
  }

  return CHECKS.map((c) => ({ ...c, ...run[c.id]() }))
}

/* ---------- grade ---------- */

export type Grade = 'A' | 'B' | 'C' | 'D' | 'unknown'

/** Below this many measured checks the picture is too thin to grade */
const MIN_MEASURED = 5

export const PENALTY = { leak: 40, unnatural: 25, mismatchPublic: 20, mismatchOther: 10 } as const

export function gradeOf(results: CheckResult[]): { grade: Grade; score: number; pass: number; issues: number; skipped: number } {
  let score = 100
  let pass = 0
  let issues = 0
  let skipped = 0
  let leak = false
  for (const r of results) {
    if (r.verdict === 'na') skipped++
    else if (r.verdict === 'pass') pass++
    else {
      issues++
      if (r.verdict === 'leak') {
        leak = true
        score -= PENALTY.leak
      } else if (r.verdict === 'unnatural') score -= PENALTY.unnatural
      else score -= r.vis === 'public' ? PENALTY.mismatchPublic : PENALTY.mismatchOther
    }
  }
  score = Math.max(0, score)
  let grade: Grade = score >= 90 ? 'A' : score >= 70 ? 'B' : score >= 45 ? 'C' : 'D'
  // an exposed real location is never "mostly fine", whatever else matches
  if (leak && (grade === 'A' || grade === 'B')) grade = 'C'
  if (pass + issues < MIN_MEASURED) grade = 'unknown'
  return { grade, score, pass, issues, skipped }
}

/** ISO 3166-1 alpha-2 codes offered in the country picker */
export const COUNTRIES =
  'AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FR GA GB GD GE GH GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KM KR KW KZ LA LB LK LR LS LT LU LV LY MA MC MD ME MG MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NZ OM PA PE PG PH PK PL PR PS PT PY QA RO RS RU RW SA SC SD SE SG SI SK SL SN SO SR SV SY SZ TD TG TH TJ TM TN TR TT TW TZ UA UG US UY UZ VE VN YE ZA ZM ZW'.split(' ')
