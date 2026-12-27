/**
 * One-click leak check: is anything about the real network escaping past a proxy or VPN?
 * It reuses the observation the persona check collects (web exits, WebRTC, DNS resolvers,
 * browser clock) but asks no target country: every check compares the signals with each other.
 */
import type { Key, Locale } from '../i18n'
import { isIP, isIPv4 } from './ip'
import { collect, evaluate, netOf, type Exit, type Observation, type Profile, type Step } from './persona'
import { formatOffset, tzOffsetMinutes } from './tz'

export type LeakId = 'exits' | 'ipv6' | 'webrtc' | 'local' | 'dns' | 'tz'
export const LEAK_IDS: LeakId[] = ['exits', 'ipv6', 'webrtc', 'local', 'dns', 'tz']

/** leak: the real network is exposed. warn: signals disagree, which a site can notice. na: could not be tested. */
export type LeakVerdict = 'pass' | 'warn' | 'leak' | 'na'

/** One observed value shown under a verdict */
export interface LeakValue {
  label?: Key
  ip?: string
  cc?: string
  text?: string
}

export interface LeakResult {
  id: LeakId
  verdict: LeakVerdict
  /** Which sentence explains the verdict: the message key is `leak.<id>.<msg>` */
  msg?: string
  values: LeakValue[]
}

/** The page where the same thing can be examined in detail */
export const DETAIL_PAGE: Record<LeakId, string> = {
  exits: '/split-tunnel',
  ipv6: '/',
  webrtc: '/stun',
  local: '/stun',
  dns: '/dns-exit-lookup',
  tz: '/persona',
}

const uniq = <T,>(a: T[]) => [...new Set(a)]
const NA: Omit<LeakResult, 'id'> = { verdict: 'na', values: [] }

/** The persona check needs a target country; the checks reused here do not look at it */
const NO_TARGET: Profile = { cc: '', languages: [], timeZones: null }

export { STEPS, type Step } from './persona'

export function observe(locale: Locale, signal: AbortSignal, onStep?: (done: Step) => void): Promise<Observation> {
  return collect(NO_TARGET, locale, signal, onStep)
}

const network = (e: Exit) => [e.asn && `AS${e.asn}`, e.org].filter(Boolean).join(' ') || undefined

export function evaluateLeaks(o: Observation): LeakResult[] {
  const exitCcs = uniq(o.exits.flatMap((e) => (e.cc ? [e.cc] : [])))
  const shared = new Map(evaluate(NO_TARGET, o).map((r) => [r.id, r.verdict]))
  const ccOf = new Map(o.exits.map((e) => [e.ip, e.cc]))

  const run: Record<LeakId, () => Omit<LeakResult, 'id'>> = {
    // Do all sites see the same exit country? Different countries mean split routing, which sites comparing notes can notice.
    exits: () => {
      if (!o.exits.length) return NA
      const values = uniq(o.exits.map((e) => e.ip)).map((ip) => ({ ip, cc: ccOf.get(ip) }))
      return { verdict: exitCcs.length > 1 ? 'warn' : 'pass', msg: exitCcs.length > 1 ? 'warn' : 'pass', values }
    },

    // A proxy that only carries IPv4 leaves IPv6 on the local network
    ipv6: () => {
      const pick = (v4: boolean) => o.exits.find((e) => e.source.startsWith('ip.sb') && isIPv4(e.ip) === v4) ?? o.exits.find((e) => isIPv4(e.ip) === v4)
      const v4 = pick(true)
      const v6 = pick(false)
      if (!v4 && !v6) return NA
      const show = (e: Exit, label: string) => ({ ip: e.ip, cc: e.cc, text: [label, network(e)].filter(Boolean).join(' · ') })
      const values = [v4 && show(v4, 'IPv4'), v6 && show(v6, 'IPv6')].filter((v) => !!v)
      // The IPv6-only probe failing means "no IPv6" only when the IPv4-only probe of the same service answered
      if (!v6) return o.exits.some((e) => e.source === 'ip.sb IPv4') ? { verdict: 'pass', msg: 'none', values } : { verdict: 'na', values }
      if (!v4) return { verdict: 'pass', msg: 'only', values }
      if (v4.cc && v6.cc && v4.cc !== v6.cc) return { verdict: 'leak', msg: 'leak', values }
      if (v4.asn && v6.asn && v4.asn !== v6.asn) return { verdict: 'warn', msg: 'warn', values }
      return { verdict: 'pass', msg: 'pass', values }
    },

    // UDP traffic that does not go through the proxy shows a different public address over WebRTC
    webrtc: () => {
      if (!o.webrtc) return { verdict: 'pass', msg: 'off', values: [] }
      const values = o.webrtc.srflx.map((ip) => ({ ip, cc: ccOf.get(ip) ?? o.srflxCc[ip] }))
      if (!values.length) return { verdict: 'pass', msg: 'none', values }
      return shared.get('webrtc') === 'leak' ? { verdict: 'leak', msg: 'leak', values } : { verdict: 'pass', msg: 'pass', values }
    },

    // Browsers normally replace the LAN address with a random mDNS name
    local: () => {
      if (!o.webrtc) return { verdict: 'pass', msg: 'off', values: [] }
      const raw = o.webrtc.host.filter(isIP)
      return raw.length ? { verdict: 'warn', msg: 'warn', values: raw.map((ip) => ({ ip })) } : { verdict: 'pass', msg: 'pass', values: [] }
    },

    // Which resolver do sites abroad see? One in a country no exit is in gives the real location away.
    dns: () => {
      const seen = o.resolvers.filter((r) => r.intl)
      if (!seen.length || !exitCcs.length) return NA
      // A resolver whose operator could not be looked up is left out of the verdict: it may well be a public one
      const known = seen.filter((r) => r.asn || r.org)
      const own = known.filter((r) => !r.public)
      // One line per network: a public resolver answers from dozens of addresses
      const nets = new Map<string, LeakValue>()
      for (const r of [...own, ...seen]) if (!nets.has(netOf(r.ip))) nets.set(netOf(r.ip), { ip: r.ip, cc: r.cc, text: r.org })
      const values = [...nets.values()]
      if (!known.length) return { verdict: 'na', values }
      if (!own.length) return { verdict: 'pass', msg: 'public', values }
      const foreign = own.some((r) => r.cc && !exitCcs.includes(r.cc))
      return { verdict: foreign ? 'leak' : 'pass', msg: foreign ? 'leak' : 'pass', values }
    },

    // The clock of the device against the time zone the exit IP is in
    tz: () => {
      const v = shared.get('ipTz')
      const e = o.exits.find((x) => x.tz && isIPv4(x.ip)) ?? o.exits.find((x) => x.tz)
      const off = e?.tz ? tzOffsetMinutes(e.tz) : null
      if (!e?.tz || off == null || !v || v === 'na') return NA
      const b = o.browser
      const values: LeakValue[] = [
        { label: 'leak.tz.ip', text: `${e.tz} (${formatOffset(off)})` },
        { label: 'leak.tz.browser', text: b.timeZone ? `${b.timeZone} (${formatOffset(b.clockOffset)})` : formatOffset(b.clockOffset) },
      ]
      return { verdict: v === 'pass' ? 'pass' : 'warn', msg: v === 'pass' ? 'pass' : 'warn', values }
    },
  }

  return LEAK_IDS.map((id) => ({ id, ...run[id]() }))
}
