import { Suspense, lazy, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { GeoPoint } from '../components/GeoSpreadMap'
import { Card, CopyButton, ErrorText, Flag, PageHeader, Skeleton, cx, td } from '../components/ui'
import { useI18n, type Key, type Label } from '../i18n'
import { useAsync } from '../lib/hooks'
import { cloudMeta, lookupCloud } from '../lib/cloud'
import { coords } from '../lib/geo'
import { isIPv6, parseTarget } from '../lib/ip'
import { fetchJson, fetchWithTimeout } from '../lib/net'
import { lookupMmdb, type MmdbName } from '../lib/mmdb'
import { resolveHost, reverseLookup, type ForwardStatus } from '../lib/rdns'
import { registration } from '../lib/ripe'

const AsnInfo = lazy(() => import('../components/AsnInfo'))
const GeoSpreadMap = lazy(() => import('../components/GeoSpreadMap'))

interface Row {
  cc?: string
  country?: string
  region?: string
  city?: string
  asn?: string
  asOrg?: string
  isp?: string
  /** Where the provider places the address; absent when it gives no coordinates */
  lat?: number
  lon?: number
  flags?: Flags
}

/**
 * What a provider itself says about the address. `undefined` means the provider has no such field,
 * which is not the same as "no": the table shows a dash for it.
 */
interface Flags {
  hosting?: boolean
  vpn?: boolean
  proxy?: boolean
  tor?: boolean
  /** The provider's own combined "proxy, VPN or Tor" flag */
  anon?: boolean
  mobile?: boolean
  /** The provider's own 0-100 risk score */
  score?: number
  extra?: Label[]
}

const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const labels = (...l: Array<Label | false | null | undefined | ''>) => l.filter(Boolean) as Label[]

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const asn = (v: unknown) => (v == null || v === '' ? undefined : String(v).toUpperCase().startsWith('AS') ? String(v) : `AS${v}`)

interface Provider {
  name: string
  note?: Key
  /** Set on providers that return type / risk flags: a sentence on how this provider reports them */
  how?: Key
  run: (ip: string) => Promise<Row>
}

const enc = encodeURIComponent

const ONLINE: Provider[] = [
  {
    name: 'IP.SB',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://api.ip.sb/geoip/${enc(ip)}`)
      return { cc: d.country_code, country: d.country, region: d.region, city: d.city, asn: asn(d.asn), asOrg: d.asn_organization, isp: d.isp, ...coords(d.latitude, d.longitude) }
    },
  },
  {
    name: 'IPQuery.io',
    how: 'risk.how.ipquery',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://api.ipquery.io/${enc(ip)}`)
      const r = d.risk
      return {
        cc: d.location?.country_code, country: d.location?.country, region: d.location?.state, city: d.location?.city, asn: asn(d.isp?.asn), asOrg: d.isp?.org, isp: d.isp?.isp, ...coords(d.location?.latitude, d.location?.longitude),
        flags: r && { hosting: bool(r.is_datacenter), vpn: bool(r.is_vpn), proxy: bool(r.is_proxy), tor: bool(r.is_tor), mobile: bool(r.is_mobile), score: num(r.risk_score) },
      }
    },
  },
  {
    name: 'GeoJS.io',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://get.geojs.io/v1/ip/geo/${enc(ip)}.json`)
      return { cc: d.country_code, country: d.country, region: d.region, city: d.city, asn: asn(d.asn), asOrg: d.organization_name, ...coords(d.latitude, d.longitude) }
    },
  },
  {
    name: 'IP-API.com',
    note: 'query.proxied',
    how: 'risk.how.ipapi',
    run: async (ip) => {
      const d = await fetchJson<J>(`/api/lookup?provider=ip-api&ip=${enc(ip)}`)
      if (d.status !== 'success') throw new Error(d.message || 'Lookup failed')
      return {
        cc: d.countryCode, country: d.country, region: d.regionName, city: d.city, asn: d.as?.split(' ')[0], asOrg: d.asname || d.as?.split(' ').slice(1).join(' '), isp: d.isp, ...coords(d.lat, d.lon),
        // ip-api 的 proxy 是「代理 / VPN / Tor 出口」合在一起的一个标记，所以归到 anon 列
        flags: { hosting: bool(d.hosting), anon: bool(d.proxy), mobile: bool(d.mobile) },
      }
    },
  },
  {
    name: 'IPInfo.io',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://ipinfo.io/${enc(ip)}/json`)
      if (d.bogon) throw new Error('Bogon address')
      const [a, ...org] = String(d.org ?? '').split(' ')
      const [lat, lon] = String(d.loc ?? '').split(',')
      return { cc: d.country, country: d.country, region: d.region, city: d.city, asn: a || undefined, asOrg: org.join(' ') || undefined, ...coords(lat, lon) }
    },
  },
  {
    name: 'IPInfo.ES',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://api.ipinfo.es/ipinfo?ip=${enc(ip)}`)
      return { cc: d.country, country: d.country_name, city: d.city || undefined, asn: d.asn, asOrg: d.as_name }
    },
  },
  {
    name: 'ipwho.is',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://ipwho.is/${enc(ip)}`)
      if (d.success === false) throw new Error(d.message || 'Lookup failed')
      return { cc: d.country_code, country: d.country, region: d.region, city: d.city, asn: asn(d.connection?.asn), asOrg: d.connection?.org, isp: d.connection?.isp, ...coords(d.latitude, d.longitude) }
    },
  },
  {
    name: 'IPLocate.io',
    how: 'risk.how.iplocate',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://www.iplocate.io/api/lookup/${enc(ip)}`)
      const p = d.privacy
      return {
        cc: d.country_code, country: d.country, region: d.subdivision, city: d.city, asn: d.asn?.asn, asOrg: d.asn?.name, isp: d.company?.name, ...coords(d.latitude, d.longitude),
        flags: p && {
          hosting: bool(p.is_hosting), vpn: bool(p.is_vpn), proxy: bool(p.is_proxy), tor: bool(p.is_tor), anon: bool(p.is_anonymous),
          extra: labels(
            p.is_abuser === true && ['risk.x.abuser'],
            p.is_icloud_relay === true && ['risk.x.relay'],
            d.hosting?.provider && ['risk.x.hostedBy', { name: String(d.hosting.provider) }],
            d.asn?.type && ['risk.x.netType', { type: String(d.asn.type) }],
          ),
        },
      }
    },
  },
  {
    name: 'ipapi.is',
    note: 'query.proxied',
    run: async (ip) => {
      const d = await fetchJson<J>(`/api/lookup?provider=ipapi.is&ip=${enc(ip)}`)
      if (d.error) throw new Error(d.error)
      // ipapi.is 会按请求方返回嵌套或扁平两种格式，这里都兼容
      if (d.location) {
        return { cc: d.location.country_code, country: d.location.country, region: d.location.state, city: d.location.city, asn: asn(d.asn?.asn), asOrg: d.asn?.org, isp: d.company?.name, ...coords(d.location.latitude, d.location.longitude) }
      }
      const [a, ...org] = String(d.asn ?? '').split(' ')
      return { country: d.country, region: d.region, city: d.city, asn: a || undefined, asOrg: org.join(' ') || undefined, isp: d.company, ...coords(d.lat, d.lon) }
    },
  },
  {
    name: 'FreeIPAPI',
    how: 'risk.how.freeipapi',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://free.freeipapi.com/api/json/${enc(ip)}`)
      return { cc: d.countryCode, country: d.countryName, region: d.regionName, city: d.cityName, asn: asn(d.asn), asOrg: d.asnOrganization, ...coords(d.latitude, d.longitude), flags: { proxy: bool(d.isProxy) } }
    },
  },
  {
    name: 'WP Statistics (DB-IP)',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://geo.wp-statistics.com/api/lookup?ip=${enc(ip)}&db=dbip`, { headers: { Accept: 'application/json' } })
      return { cc: d.country_code, country: d.country, region: d.region, city: d.city, ...coords(d.latitude, d.longitude) }
    },
  },
]

/** The lookup table and the flags table read the same response, so each provider is asked only once per IP */
const pending = new Map<string, Promise<Row>>()
function lookup(p: Provider, ip: string): Promise<Row> {
  const key = `${p.name}|${ip}`
  let job = pending.get(key)
  if (!job) {
    if (pending.size > 200) pending.clear()
    job = p.run(ip)
    job.catch(() => pending.delete(key))
    pending.set(key, job)
  }
  return job
}

interface FlagSource {
  name: string
  note?: Key
  how: Key
  flags: (ip: string) => Promise<Flags | undefined>
}

/** Providers that only answer the type question and have no row in the geolocation table */
const FLAG_ONLY: FlagSource[] = [
  {
    name: 'IPDetective',
    how: 'risk.how.ipdetective',
    flags: async (ip) => {
      const d = await fetchJson<J>(`https://api.ipdetective.io/ip/${enc(ip)}?info=true`)
      const type = typeof d.type === 'string' ? d.type.toLowerCase() : ''
      // 它只给一个类型，所以只标出对应的那一列，其余列留空而不是写「否」
      return {
        hosting: type === 'datacenter' || undefined,
        vpn: type === 'vpn' || undefined,
        proxy: type === 'proxy' || undefined,
        tor: type === 'tor' || undefined,
        extra: labels(d.bot === true && ['risk.x.bot'], type && ['risk.x.type', { type }]),
      }
    },
  },
  {
    name: 'Tor Project',
    how: 'risk.how.tor',
    flags: async (ip) => {
      const d = await fetchJson<J>(`https://onionoo.torproject.org/details?search=${enc(ip)}&fields=nickname,or_addresses,exit_addresses,flags&limit=20`)
      // search 是前缀匹配，这里只留地址完全相同的中继
      const want = ip.toLowerCase()
      const bare = (a: string) => a.replace(/^\[(.*)\]:\d+$/, '$1').replace(/^([\d.]+):\d+$/, '$1').toLowerCase()
      const relays = ((d.relays ?? []) as J[]).filter((r) => [...(r.or_addresses ?? []), ...(r.exit_addresses ?? [])].some((a: string) => bare(a) === want))
      if (!relays.length) return { tor: false }
      const exit = relays.some((r) => r.flags?.includes('Exit') || r.exit_addresses?.some((a: string) => bare(a) === want))
      return { tor: true, extra: labels([exit ? 'risk.x.torExit' : 'risk.x.torRelay'], ['risk.x.nickname', { name: relays.map((r) => r.nickname).filter(Boolean).join(', ') }]) }
    },
  },
]

const FLAG_SOURCES: FlagSource[] = [
  ...ONLINE.filter((p) => p.how).map((p) => ({ name: p.name, note: p.note, how: p.how!, flags: (ip: string) => lookup(p, ip).then((r) => r.flags) })),
  ...FLAG_ONLY,
]

const OFFLINE: Array<{ name: string; db: MmdbName; size: Label }> = [
  { name: 'DB-IP Lite (mmdb)', db: 'dbip', size: ['query.size', { n: 35 }] },
  { name: 'GeoLite2 (mmdb)', db: 'geolite2', size: ['query.size', { n: 20 }] },
]

const COLS: Array<[keyof Row, Key]> = [
  ['country', 'col.country'],
  ['region', 'col.region'],
  ['city', 'col.city'],
  ['asn', 'col.asn'],
  ['asOrg', 'col.asOrg'],
  ['isp', 'col.isp'],
]

function Cells({ row }: { row?: Row }) {
  return (
    <>
      {COLS.map(([k], i) => (
        <td key={k} className={td}>
          {row ? (
            <>
              {i === 0 && <Flag cc={row.cc} />}
              {row[k] || <span className="text-gray-300">—</span>}
            </>
          ) : (
            <Skeleton w="4rem" />
          )}
        </td>
      ))}
    </>
  )
}

function OnlineRow({ p, ip }: { p: Provider; ip: string }) {
  const { t } = useI18n()
  const { data, error, loading } = useAsync(() => lookup(p, ip), [ip])
  return (
    <tr className="hover:bg-gray-50">
      <td className={`${td} font-medium`} title={p.note && t(p.note)}>{p.name}</td>
      {loading ? <Cells /> : error ? <td colSpan={COLS.length} className={td}><ErrorText>{t('common.failedWith', { msg: error.message })}</ErrorText></td> : <Cells row={data} />}
    </tr>
  )
}

const FLAG_COLS: Array<[keyof Flags & ('hosting' | 'vpn' | 'proxy' | 'tor' | 'anon' | 'mobile'), Label, Key?]> = [
  ['hosting', ['risk.col.hosting']],
  ['vpn', 'VPN'],
  ['proxy', ['risk.col.proxy']],
  ['tor', 'Tor'],
  ['anon', ['risk.col.anon'], 'risk.col.anonHint'],
  ['mobile', ['risk.col.mobile']],
]
/** Flag columns plus the score and "other" columns */
const FLAG_SPAN = FLAG_COLS.length + 2

function Dash({ title }: { title?: string }) {
  return <span className="text-gray-300" title={title}>—</span>
}

function FlagCell({ v }: { v: boolean | undefined }) {
  const { t } = useI18n()
  if (v === undefined) return <Dash title={t('risk.na')} />
  return (
    <span className={cx('inline-flex rounded-full px-2 py-0.5 text-xs leading-4 font-medium ring-1 ring-inset', v ? 'bg-amber-50 text-amber-700 ring-amber-200' : 'bg-gray-50 text-gray-500 ring-gray-200')}>
      {t(v ? 'risk.yes' : 'risk.no')}
    </span>
  )
}

function FlagRow({ p, ip }: { p: FlagSource; ip: string }) {
  const { t, label } = useI18n()
  const { data: f, error, loading } = useAsync(() => p.flags(ip), [ip])
  return (
    <tr className="hover:bg-gray-50">
      <td className={`${td} font-medium`} title={p.note && t(p.note)}>{p.name}</td>
      {loading ? (
        Array.from({ length: FLAG_SPAN }, (_, i) => <td key={i} className={td}><Skeleton w="2.5rem" /></td>)
      ) : error ? (
        <td colSpan={FLAG_SPAN} className={td}><ErrorText>{t('common.failedWith', { msg: error.message })}</ErrorText></td>
      ) : !f ? (
        <td colSpan={FLAG_SPAN} className={`${td} text-xs text-gray-400`}>{t('risk.noData')}</td>
      ) : (
        <>
          {FLAG_COLS.map(([k]) => <td key={k} className={td}><FlagCell v={f[k]} /></td>)}
          <td className={`${td} tabular-nums`}>{f.score == null ? <Dash title={t('risk.na')} /> : <>{f.score}<span className="text-gray-400"> / 100</span></>}</td>
          <td className="px-4 py-2.5 align-middle">
            {f.extra?.length ? (
              <div className="flex min-w-48 flex-wrap gap-1">
                {f.extra.map((l, i) => <span key={i} className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">{label(l)}</span>)}
              </div>
            ) : (
              <Dash />
            )}
          </td>
        </>
      )}
    </tr>
  )
}

function FlagsCard({ ip }: { ip: string }) {
  const { t, label } = useI18n()
  return (
    <Card className="mt-4 overflow-hidden">
      <div className="p-5 pb-4">
        <h2 className="text-base font-semibold">{t('risk.title')}</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-gray-500">{t('risk.desc')}</p>
      </div>
      <div className="overflow-x-auto border-t border-gray-200">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left">
              <th className="px-4 py-2.5 font-semibold" style={{ minWidth: 150 }}>{t('col.provider')}</th>
              {FLAG_COLS.map(([k, l, hint]) => (
                <th key={k} className="px-4 py-2.5 font-semibold whitespace-nowrap" title={hint && t(hint)}>
                  {label(l)}
                  {hint && <span className="ml-0.5 cursor-help text-gray-400">*</span>}
                </th>
              ))}
              <th className="px-4 py-2.5 font-semibold whitespace-nowrap">{t('risk.col.score')}</th>
              <th className="px-4 py-2.5 font-semibold whitespace-nowrap">{t('risk.col.extra')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {FLAG_SOURCES.map((p) => <FlagRow key={`${p.name}-${ip}`} p={p} ip={ip} />)}
          </tbody>
        </table>
      </div>
      <div className="border-t border-gray-200 p-5">
        <p className="text-xs text-gray-500">* {t('risk.col.anon')}: {t('risk.col.anonHint')}</p>
        <h3 className="mt-4 text-sm font-semibold">{t('risk.how.title')}</h3>
        <dl className="mt-2 space-y-2 text-sm leading-relaxed">
          {FLAG_SOURCES.map((p) => (
            <div key={p.name} className="sm:flex sm:gap-3">
              <dt className="shrink-0 font-medium sm:w-32">{p.name}</dt>
              <dd className="text-gray-600">{t(p.how)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  )
}

/** Ranges the cloud providers publish themselves: a fact about the address, not a provider's estimate */
function CloudCard({ ip }: { ip: string }) {
  const { t } = useI18n()
  const { data, error, loading } = useAsync(() => lookupCloud(ip), [ip])
  const meta = useAsync(() => cloudMeta(), [])
  const th = 'px-4 py-2.5 font-semibold whitespace-nowrap'
  return (
    <Card className="mt-4 overflow-hidden">
      <div className="p-5 pb-4">
        <h2 className="text-base font-semibold">{t('cloud.title')}</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-gray-500">{t('cloud.desc')}</p>
      </div>
      <div className="overflow-x-auto border-t border-gray-200">
        {loading ? (
          <div className="px-5 py-4"><Skeleton w="16rem" /></div>
        ) : error ? (
          <div className="px-5 py-4"><ErrorText>{t('common.failedWith', { msg: error.message })}</ErrorText></div>
        ) : !data?.length ? (
          <p className="px-5 py-4 text-sm text-gray-500">{t('cloud.none')}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50 text-left">
                <th className={th} style={{ minWidth: 190 }}>{t('cloud.col.provider')}</th>
                <th className={th}>{t('cloud.col.prefix')}</th>
                <th className={th}>{t('cloud.col.region')}</th>
                <th className={th}>{t('cloud.col.service')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data.map((m, i) => (
                <tr key={i} className="hover:bg-gray-50">
                  <td className={`${td} font-medium`}>{m.provider}</td>
                  <td className={`${td} font-mono text-xs`}>{m.prefix}</td>
                  <td className={td}>
                    {m.cc && <Flag cc={m.cc} />}
                    {m.region || (m.cc ? m.cc : <Dash />)}
                  </td>
                  <td className="px-4 py-2.5 align-middle">{m.service || <Dash />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {meta.data && (
        <p className="border-t border-gray-200 p-5 text-xs leading-relaxed text-gray-500">
          {t('cloud.note', { names: meta.data.providers.map((p) => p.name).join(t('common.listSep')), date: meta.data.updated })}
        </p>
      )}
    </Card>
  )
}

/** Abuse reports and exposure: a different question from the address type, so it gets its own table */
const REP_SOURCES: Array<{ name: string; how: Key; run: (ip: string) => Promise<Label[]> }> = [
  {
    name: 'StopForumSpam',
    how: 'rep.how.sfs',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://api.stopforumspam.org/api?ip=${enc(ip)}&json`)
      const r = d.ip
      if (!d.success || !r) throw new Error(String(d.error ?? 'Lookup failed'))
      return labels(
        r.appears ? ['rep.sfs.reports', { n: r.frequency ?? 0 }] : null,
        r.appears && r.lastseen && ['rep.sfs.last', { date: String(r.lastseen).slice(0, 10) }],
        r.appears && num(r.confidence) != null && ['rep.sfs.conf', { n: Math.round(r.confidence) }],
        r.torexit ? ['rep.sfs.tor'] : null,
      )
    },
  },
  {
    name: 'AlienVault OTX',
    how: 'rep.how.otx',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://otx.alienvault.com/api/v1/indicators/${isIPv6(ip) ? 'IPv6' : 'IPv4'}/${enc(ip)}/general`, { timeout: 20000 })
      const n = num(d.pulse_info?.count) ?? 0
      return labels(n > 0 && ['rep.otx.pulses', { n }])
    },
  },
  {
    name: 'Shodan InternetDB',
    how: 'rep.how.shodan',
    run: async (ip) => {
      const res = await fetchWithTimeout(`https://internetdb.shodan.io/${enc(ip)}`)
      if (res.status === 404) return [] // 404 = 扫描里没有这个地址的记录
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const d = (await res.json()) as J
      const list = (v: unknown, max: number) => {
        const a = Array.isArray(v) ? v.map(String) : []
        return a.length > max ? `${a.slice(0, max).join(', ')} +${a.length - max}` : a.join(', ')
      }
      return labels(
        d.ports?.length && ['rep.shodan.ports', { list: list(d.ports, 20) }],
        d.tags?.length && ['rep.shodan.tags', { list: list(d.tags, 12) }],
        d.hostnames?.length && ['rep.shodan.hosts', { list: list(d.hostnames, 4) }],
        d.vulns?.length && ['rep.shodan.vulns', { n: d.vulns.length }],
      )
    },
  },
]

function RepRow({ p, ip }: { p: (typeof REP_SOURCES)[number]; ip: string }) {
  const { t, label } = useI18n()
  const { data, error, loading } = useAsync(() => p.run(ip), [ip])
  return (
    <tr className="hover:bg-gray-50">
      <td className={`${td} font-medium`}>{p.name}</td>
      <td className="px-4 py-2.5 align-middle">
        {loading ? (
          <Skeleton w="12rem" />
        ) : error ? (
          <ErrorText>{t('common.failedWith', { msg: error.message })}</ErrorText>
        ) : data?.length ? (
          <div className="flex flex-wrap gap-1">
            {data.map((l, i) => <span key={i} className="rounded bg-amber-50 px-1.5 py-0.5 text-xs break-all text-amber-800">{label(l)}</span>)}
          </div>
        ) : (
          <span className="text-gray-400">{t('rep.none')}</span>
        )}
      </td>
    </tr>
  )
}

function RepCard({ ip }: { ip: string }) {
  const { t } = useI18n()
  return (
    <Card className="mt-4 overflow-hidden">
      <div className="p-5 pb-4">
        <h2 className="text-base font-semibold">{t('rep.title')}</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-gray-500">{t('rep.desc')}</p>
      </div>
      <div className="overflow-x-auto border-t border-gray-200">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left">
              <th className="px-4 py-2.5 font-semibold" style={{ width: 190 }}>{t('col.provider')}</th>
              <th className="px-4 py-2.5 font-semibold whitespace-nowrap">{t('rep.col.result')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {REP_SOURCES.map((p) => <RepRow key={`${p.name}-${ip}`} p={p} ip={ip} />)}
          </tbody>
        </table>
      </div>
      <div className="border-t border-gray-200 p-5">
        <h3 className="text-sm font-semibold">{t('risk.how.title')}</h3>
        <dl className="mt-2 space-y-2 text-sm leading-relaxed">
          {REP_SOURCES.map((p) => (
            <div key={p.name} className="sm:flex sm:gap-3">
              <dt className="shrink-0 font-medium sm:w-36">{p.name}</dt>
              <dd className="text-gray-600">{t(p.how)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  )
}

const PTR_BADGE: Record<ForwardStatus, { label: Key; hint: Key; cls: string }> = {
  match: { label: 'ptr.match', hint: 'ptr.match.hint', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  mismatch: { label: 'ptr.mismatch', hint: 'ptr.mismatch.hint', cls: 'bg-amber-50 text-amber-700 ring-amber-200' },
  none: { label: 'ptr.noForward', hint: 'ptr.noForward.hint', cls: 'bg-amber-50 text-amber-700 ring-amber-200' },
  error: { label: 'ptr.error', hint: 'ptr.error.hint', cls: 'bg-gray-50 text-gray-500 ring-gray-200' },
}

/** The address's PTR hostnames, each resolved forward again to see whether it points back here */
function PtrCard({ ip }: { ip: string }) {
  const { t } = useI18n()
  const { data, error, loading } = useAsync((signal) => reverseLookup(ip, signal), [ip])
  return (
    <Card className="mt-4 overflow-hidden">
      <div className="p-5 pb-4">
        <h2 className="text-base font-semibold">{t('ptr.title')}</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-gray-500">{t('ptr.desc')}</p>
      </div>
      {loading ? (
        <div className="border-t border-gray-200 px-5 py-4"><Skeleton w="16rem" /></div>
      ) : error ? (
        <div className="border-t border-gray-200 px-5 py-4 text-sm"><ErrorText>{t('common.failedWith', { msg: error.message })}</ErrorText></div>
      ) : !data?.hosts.length ? (
        <p className="border-t border-gray-200 px-5 py-4 text-sm text-gray-500">{t('ptr.none')}</p>
      ) : (
        <div className="overflow-x-auto border-t border-gray-200">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50 text-left">
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">{t('ptr.col.host')}</th>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">{t('ptr.col.forward', { type: data.forwardType })}</th>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">{t('ptr.col.check')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data.hosts.map((h) => {
                const b = PTR_BADGE[h.status]
                return (
                  <tr key={h.host} className="hover:bg-gray-50">
                    <td className="px-4 py-2.5 align-middle">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="font-mono text-[13px] break-all">{h.host}</span>
                        <CopyButton text={h.host} />
                      </span>
                    </td>
                    <td className="px-4 py-2.5 align-middle font-mono text-[13px] break-all">
                      {h.addresses.length ? (
                        <>
                          {h.addresses.slice(0, 6).join(', ')}
                          {h.addresses.length > 6 && <span className="text-gray-400"> +{h.addresses.length - 6}</span>}
                        </>
                      ) : (
                        <Dash />
                      )}
                    </td>
                    <td className={td}>
                      <span title={t(b.hint, { type: data.forwardType })} className={cx('inline-flex cursor-help rounded-full px-2 py-0.5 text-xs leading-4 font-medium ring-1 ring-inset', b.cls)}>
                        {t(b.label, { type: data.forwardType })}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="space-y-1.5 border-t border-gray-200 p-5 text-xs leading-relaxed text-gray-500">
        {data && (
          <p>
            {t('ptr.queried', { resolver: data.resolver })} <span className="font-mono break-all">{data.arpa}</span>
          </p>
        )}
        {data && data.omitted > 0 && <p>{t('ptr.omitted', { n: data.omitted })}</p>}
        <p>{t('ptr.note')}</p>
      </div>
    </Card>
  )
}

function OfflineRow({ name, db, size, ip, enabled }: (typeof OFFLINE)[number] & { ip: string; enabled: boolean }) {
  const { t, label, region } = useI18n()
  const [progress, setProgress] = useState(0)
  const family = isIPv6(ip) ? 6 : 4
  const { data, error, loading } = useAsync(
    enabled
      ? async () => {
          const { city, asn } = await lookupMmdb(db, ip, family, (b) => setProgress((p) => p + b))
          if (!city && !asn) throw new Error(t('query.notInDb'))
          return {
            cc: city?.country_code,
            country: city?.country_code ? region(city.country_code) : undefined,
            region: [city?.state1, city?.state2].filter(Boolean).join(' ') || undefined,
            city: city?.city || undefined,
            asn: asn?.autonomous_system_number ? `AS${asn.autonomous_system_number}` : undefined,
            asOrg: asn?.autonomous_system_organization,
          } as Row
        }
      : null,
    [ip, enabled, family],
  )
  return (
    <tr className="hover:bg-gray-50">
      <td className={`${td} font-medium`}>{name}</td>
      {!enabled ? (
        <td colSpan={COLS.length} className={`${td} text-xs text-gray-400`}>{t('query.offlineHint', { size: label(size) })}</td>
      ) : loading ? (
        <td colSpan={COLS.length} className={`${td} text-xs text-gray-500`}>{t('query.downloading', { mb: (progress / 1048576).toFixed(1) })}</td>
      ) : error ? (
        <td colSpan={COLS.length} className={td}><ErrorText>{error.message}</ErrorText></td>
      ) : (
        <Cells row={data} />
      )}
    </tr>
  )
}

/** Row number of every source in the geolocation table: the same number marks it on the map */
const SOURCE_NO = new Map([...ONLINE.map((p) => p.name), ...OFFLINE.map((o) => o.name)].map((n, i) => [n, i + 1]))

/** Where every provider places the address, on one map. Reuses the responses the table above already fetched. */
function GeoCard({ ip, offline }: { ip: string; offline: boolean }) {
  const { t } = useI18n()
  // null = 这个数据源查询失败；还没返回的数据源不在表里
  const [rows, setRows] = useState<Record<string, Row | null>>({})

  useEffect(() => {
    let live = true
    const put = (name: string, row: Row | null) => live && setRows((r) => ({ ...r, [name]: row }))
    for (const p of ONLINE) lookup(p, ip).then((r) => put(p.name, r), () => put(p.name, null))
    return () => {
      live = false
    }
  }, [ip])

  useEffect(() => {
    if (!offline) return
    let live = true
    for (const o of OFFLINE) {
      lookupMmdb(o.db, ip, isIPv6(ip) ? 6 : 4).then(
        ({ city }) => live && setRows((r) => ({ ...r, [o.name]: city ? { cc: city.country_code, region: city.state1, city: city.city, ...coords(city.latitude, city.longitude) } : null })),
        () => live && setRows((r) => ({ ...r, [o.name]: null })),
      )
    }
    return () => {
      live = false
    }
  }, [ip, offline])

  const points = useMemo(
    () =>
      [...SOURCE_NO].flatMap(([name, no]): GeoPoint[] => {
        const r = rows[name]
        if (r?.lat == null || r.lon == null) return []
        // 有些数据源把国家代码原样填进 country（如 IPInfo.io），和国旗重复，这里不再显示
        const place = [r.city, r.region, r.country !== r.cc && r.country].filter(Boolean).join(', ')
        return [{ no, name, lat: r.lat, lon: r.lon, cc: r.cc, place }]
      }),
    [rows],
  )
  const waiting = ONLINE.length + (offline ? OFFLINE.length : 0) - Object.keys(rows).length
  const missing = [...SOURCE_NO.keys()].filter((n) => rows[n] && rows[n]!.lat == null)

  return (
    <Card className="mt-4 overflow-hidden">
      <div className="p-5 pb-3">
        <h2 className="text-base font-semibold">{t('geo.title')}</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-gray-500">{t('geo.desc')}</p>
      </div>
      {points.length ? (
        <Suspense fallback={<div className="h-72 animate-pulse border-t border-gray-200 bg-gray-100" />}>
          <GeoSpreadMap points={points} />
        </Suspense>
      ) : waiting > 0 ? (
        <div className="h-72 animate-pulse border-t border-gray-200 bg-gray-100" />
      ) : (
        <p className="border-t border-gray-200 px-5 py-4 text-sm text-gray-500">{t('geo.none')}</p>
      )}
      <div className="space-y-1.5 border-t border-gray-200 p-5 text-xs leading-relaxed text-gray-500">
        {waiting > 0 && points.length > 0 && <p>{t('geo.waiting', { n: waiting })}</p>}
        {missing.length > 0 && <p>{t('geo.missing', { names: missing.join(', ') })}</p>}
        <p>{t('geo.note')}</p>
      </div>
    </Card>
  )
}

/** Region codes the registries used for a few old blocks: they name no single country */
const REGION_CODES = new Set(['EU', 'AP', 'ZZ'])

/**
 * Registered country against the country the providers place the address in.
 * Reuses the responses the table above already fetched; only the registry lookup is new.
 */
function RegCard({ ip }: { ip: string }) {
  const { t, region } = useI18n()
  const reg = useAsync((s) => registration(ip, s), [ip])
  // null = 这个数据源失败了，或者没有给出国家代码
  const [ccs, setCcs] = useState<Record<string, string | null>>({})

  useEffect(() => {
    let live = true
    const put = (name: string, cc: string | null) => live && setCcs((c) => ({ ...c, [name]: cc }))
    const code = (cc?: string) => (cc && /^[A-Za-z]{2}$/.test(cc) ? cc.toUpperCase() : null)
    for (const p of ONLINE) lookup(p, ip).then((r) => put(p.name, code(r.cc)), () => put(p.name, null))
    return () => {
      live = false
    }
  }, [ip])

  const tally = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const [name, cc] of Object.entries(ccs)) if (cc) m.set(cc, [...(m.get(cc) ?? []), name])
    return [...m].sort((a, b) => b[1].length - a[1].length)
  }, [ccs])
  const waiting = ONLINE.length - Object.keys(ccs).length
  const total = tally.reduce((n, [, names]) => n + names.length, 0)
  const r = reg.data
  const comparable = !!r && !REGION_CODES.has(r.cc)
  const agree = comparable ? tally.find(([cc]) => cc === r.cc)?.[1].length ?? 0 : 0
  const verdict = !comparable || waiting > 0 || !total ? null : agree === total ? 'same' : agree === 0 ? 'differ' : 'split'

  return (
    <Card className="mt-4 overflow-hidden">
      <div className="p-5 pb-4">
        <h2 className="text-base font-semibold">{t('reg.title')}</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-gray-500">{t('reg.desc')}</p>
      </div>
      <div className="grid gap-x-8 gap-y-4 border-t border-gray-200 p-5 sm:grid-cols-2">
        <div>
          <div className="text-xs text-gray-500">{t('reg.registered')}</div>
          <div className="mt-1 text-sm">
            {reg.loading ? (
              <Skeleton w="9rem" />
            ) : reg.error ? (
              <ErrorText>{t('common.failedWith', { msg: reg.error.message })}</ErrorText>
            ) : !r ? (
              <span className="text-gray-500">{t('reg.unregistered')}</span>
            ) : (
              <>
                <div className="font-medium">
                  {comparable ? <><Flag cc={r.cc} />{region(r.cc)}</> : r.cc}
                </div>
                <div className="mt-0.5 text-xs text-gray-500">
                  {[r.rir, r.prefix].filter(Boolean).join(' · ')}
                </div>
              </>
            )}
          </div>
        </div>
        <div>
          <div className="text-xs text-gray-500">{t('reg.located')}</div>
          <div className="mt-1 space-y-1 text-sm">
            {tally.map(([cc, names]) => (
              <div key={cc} title={names.join(', ')}>
                <span className="font-medium"><Flag cc={cc} />{region(cc)}</span>
                <span className="text-gray-500"> · {t('reg.sources', { n: names.length })}</span>
              </div>
            ))}
            {waiting > 0 ? <div className="text-xs text-gray-500">{t('geo.waiting', { n: waiting })}</div> : !total && <span className="text-gray-500">{t('reg.noLocated')}</span>}
          </div>
        </div>
      </div>
      {(verdict || (r && !comparable)) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-gray-200 px-5 py-3.5 text-sm">
          {verdict ? (
            <>
              <span
                className={cx(
                  'inline-flex shrink-0 rounded-full px-2.5 py-0.5 text-xs leading-5 font-medium ring-1 ring-inset',
                  verdict === 'same' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : verdict === 'differ' ? 'bg-amber-50 text-amber-700 ring-amber-200' : 'bg-gray-50 text-gray-600 ring-gray-200',
                )}
              >
                {t(`reg.${verdict}`)}
              </span>
              <span className="text-gray-700">
                {verdict === 'same'
                  ? t('reg.same.text', { n: total, country: region(r!.cc) })
                  : verdict === 'differ'
                    ? t('reg.differ.text', { n: total, country: region(r!.cc), located: region(tally[0][0]) })
                    : t('reg.split.text', { a: agree, b: total - agree, country: region(r!.cc) })}
              </span>
            </>
          ) : (
            <span className="text-gray-500">{t('reg.noCountry', { code: r!.cc })}</span>
          )}
        </div>
      )}
      <p className="border-t border-gray-200 p-5 text-xs leading-relaxed text-gray-500">{t('reg.note')}</p>
    </Card>
  )
}

/** A hostname can carry dozens of addresses; more than this are not offered */
const MAX_ADDRESSES = 12

export default function Query() {
  const { t } = useI18n()
  const [params, setParams] = useSearchParams()
  // ip 参数里是用户输入的目标：IP 地址，或者要先解析的域名
  const raw = (params.get('ip') ?? '').trim()
  const target = useMemo(() => parseTarget(raw), [raw])
  const host = target?.kind === 'host' ? target.host : null
  const dns = useAsync(host ? (s) => resolveHost(host, s).then((r) => ({ ...r, host })) : null, [host])
  // 刚换域名的那一次渲染里 dns 还是上一个域名的结果，不能拿来用
  const resolved = dns.data?.host === host ? dns.data : undefined
  const addresses = useMemo(() => (resolved ? [...resolved.v4, ...resolved.v6].slice(0, MAX_ADDRESSES) : []), [resolved])
  const picked = params.get('addr') ?? ''
  // 域名解析出多个地址时默认查第一个（IPv4 在前），addr 参数记住用户点选的那个
  const ip = target?.kind === 'ip' ? target.ip : addresses.includes(picked) ? picked : (addresses[0] ?? '')
  const [input, setInput] = useState(raw)
  const [offline, setOffline] = useState(false)
  const valid = !!ip

  useEffect(() => setInput(raw), [raw])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const v = input.trim()
    if (!v) return
    const parsed = parseTarget(v)
    // 粘贴的网址、带端口的主机名在这里规整成纯域名或纯地址
    setParams({ ip: parsed ? (parsed.kind === 'ip' ? parsed.ip : parsed.host) : v })
  }

  return (
    <>
      <PageHeader title={t('nav.query.title')}>{t('query.desc')}</PageHeader>
      <Card className="mb-4 p-4">
        <form onSubmit={submit} className="flex flex-wrap gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t('query.placeholder')}
            className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-sm outline-none focus:border-blue-500"
          />
          <button type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500">{t('query.submit')}</button>
          <button type="button" disabled={!valid || offline} onClick={() => setOffline(true)} className="rounded-lg border border-gray-200 px-3 py-2 text-sm hover:bg-gray-50 disabled:opacity-50">
            {t('query.loadOffline')}
          </button>
        </form>
        {raw && !target && <p className="mt-2 text-xs text-red-500">{t('query.invalid', { ip: raw })}</p>}
        {host && (
          <div className="mt-3 text-sm">
            {dns.error ? (
              <ErrorText>{t('query.resolveFailed', { host, msg: dns.error.message })}</ErrorText>
            ) : !resolved ? (
              <p className="text-gray-500">{t('query.resolving', { host })}</p>
            ) : !addresses.length ? (
              <p className="text-gray-500">{t(resolved.exists ? 'query.noRecords' : 'query.nxdomain', { host })}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-gray-500">{t('query.resolved', { host })}</span>
                  {addresses.map((a) => (
                    <button
                      key={a}
                      type="button"
                      aria-pressed={a === ip}
                      onClick={() => setParams({ ip: host, addr: a })}
                      className={cx(
                        'rounded-full px-2.5 py-0.5 font-mono text-xs leading-5 ring-1 ring-inset',
                        a === ip ? 'bg-blue-600 text-white ring-blue-600' : 'bg-white text-gray-700 ring-gray-200 hover:bg-gray-50',
                      )}
                    >
                      {a}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-gray-500">{t('query.resolvedNote', { resolver: resolved.resolver })}</p>
              </>
            )}
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50 text-left">
                <th className="px-4 py-2.5 font-semibold" style={{ minWidth: 190 }}>{t('col.provider')}</th>
                {COLS.map(([k, l]) => (
                  <th key={k} className="px-4 py-2.5 font-semibold whitespace-nowrap">{t(l)}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {valid ? (
                <>
                  {ONLINE.map((p) => <OnlineRow key={`${p.name}-${ip}`} p={p} ip={ip} />)}
                  {OFFLINE.map((o) => <OfflineRow key={`${o.name}-${ip}`} {...o} ip={ip} enabled={offline} />)}
                </>
              ) : (
                [...ONLINE.map((p) => p.name), ...OFFLINE.map((o) => o.name)].map((n) => (
                  <tr key={n}>
                    <td className={`${td} font-medium`}>{n}</td>
                    {COLS.map(([k]) => <td key={k} className={td} />)}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {valid && <GeoCard key={`geo-${ip}`} ip={ip} offline={offline} />}
      {valid && <RegCard key={`reg-${ip}`} ip={ip} />}
      {valid && <FlagsCard key={ip} ip={ip} />}
      {valid && <CloudCard key={`cloud-${ip}`} ip={ip} />}
      {valid && <RepCard key={`rep-${ip}`} ip={ip} />}
      {valid && <PtrCard key={`ptr-${ip}`} ip={ip} />}

      {valid && (
        <Card className="mt-4 p-5">
          <h2 className="mb-4 text-base font-semibold">{t('asn.title')}</h2>
          <Suspense fallback={<Skeleton w="60%" />}>
            <AsnInfo key={ip} ip={ip} />
          </Suspense>
        </Card>
      )}
    </>
  )
}
