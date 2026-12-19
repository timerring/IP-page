import { Suspense, lazy, useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Card, ErrorText, Flag, PageHeader, Skeleton, td } from '../components/ui'
import { useI18n, type Key, type Label } from '../i18n'
import { useAsync } from '../lib/hooks'
import { isIP, isIPv6 } from '../lib/ip'
import { fetchJson } from '../lib/net'
import { lookupMmdb, type MmdbName } from '../lib/mmdb'

const AsnInfo = lazy(() => import('../components/AsnInfo'))

interface Row {
  cc?: string
  country?: string
  region?: string
  city?: string
  asn?: string
  asOrg?: string
  isp?: string
}

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const asn = (v: unknown) => (v == null || v === '' ? undefined : String(v).toUpperCase().startsWith('AS') ? String(v) : `AS${v}`)

interface Provider {
  name: string
  note?: Key
  run: (ip: string) => Promise<Row>
}

const enc = encodeURIComponent

const ONLINE: Provider[] = [
  {
    name: 'IP.SB',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://api.ip.sb/geoip/${enc(ip)}`)
      return { cc: d.country_code, country: d.country, region: d.region, city: d.city, asn: asn(d.asn), asOrg: d.asn_organization, isp: d.isp }
    },
  },
  {
    name: 'IPQuery.io',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://api.ipquery.io/${enc(ip)}`)
      return { cc: d.location?.country_code, country: d.location?.country, region: d.location?.state, city: d.location?.city, asn: asn(d.isp?.asn), asOrg: d.isp?.org, isp: d.isp?.isp }
    },
  },
  {
    name: 'GeoJS.io',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://get.geojs.io/v1/ip/geo/${enc(ip)}.json`)
      return { cc: d.country_code, country: d.country, region: d.region, city: d.city, asn: asn(d.asn), asOrg: d.organization_name }
    },
  },
  {
    name: 'IP-API.com',
    note: 'query.proxied',
    run: async (ip) => {
      const d = await fetchJson<J>(`/api/lookup?provider=ip-api&ip=${enc(ip)}`)
      if (d.status !== 'success') throw new Error(d.message || 'Lookup failed')
      return { cc: d.countryCode, country: d.country, region: d.regionName, city: d.city, asn: d.as?.split(' ')[0], asOrg: d.asname || d.as?.split(' ').slice(1).join(' '), isp: d.isp }
    },
  },
  {
    name: 'IPInfo.io',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://ipinfo.io/${enc(ip)}/json`)
      if (d.bogon) throw new Error('Bogon address')
      const [a, ...org] = String(d.org ?? '').split(' ')
      return { cc: d.country, country: d.country, region: d.region, city: d.city, asn: a || undefined, asOrg: org.join(' ') || undefined }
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
      return { cc: d.country_code, country: d.country, region: d.region, city: d.city, asn: asn(d.connection?.asn), asOrg: d.connection?.org, isp: d.connection?.isp }
    },
  },
  {
    name: 'IPLocate.io',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://www.iplocate.io/api/lookup/${enc(ip)}`)
      return { cc: d.country_code, country: d.country, region: d.subdivision, city: d.city, asn: d.asn?.asn, asOrg: d.asn?.name, isp: d.company?.name }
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
        return { cc: d.location.country_code, country: d.location.country, region: d.location.state, city: d.location.city, asn: asn(d.asn?.asn), asOrg: d.asn?.org, isp: d.company?.name }
      }
      const [a, ...org] = String(d.asn ?? '').split(' ')
      return { country: d.country, region: d.region, city: d.city, asn: a || undefined, asOrg: org.join(' ') || undefined, isp: d.company }
    },
  },
  {
    name: 'FreeIPAPI',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://free.freeipapi.com/api/json/${enc(ip)}`)
      return { cc: d.countryCode, country: d.countryName, region: d.regionName, city: d.cityName, asn: asn(d.asn), asOrg: d.asnOrganization }
    },
  },
  {
    name: 'WP Statistics (DB-IP)',
    run: async (ip) => {
      const d = await fetchJson<J>(`https://geo.wp-statistics.com/api/lookup?ip=${enc(ip)}&db=dbip`, { headers: { Accept: 'application/json' } })
      return { cc: d.country_code, country: d.country, region: d.region, city: d.city }
    },
  },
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
  const { data, error, loading } = useAsync(() => p.run(ip), [ip])
  return (
    <tr className="hover:bg-gray-50">
      <td className={`${td} font-medium`} title={p.note && t(p.note)}>{p.name}</td>
      {loading ? <Cells /> : error ? <td colSpan={COLS.length} className={td}><ErrorText>{t('common.failedWith', { msg: error.message })}</ErrorText></td> : <Cells row={data} />}
    </tr>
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

export default function Query() {
  const { t } = useI18n()
  const [params, setParams] = useSearchParams()
  const ip = (params.get('ip') ?? '').trim()
  const [input, setInput] = useState(ip)
  const [offline, setOffline] = useState(false)
  const valid = isIP(ip)

  useEffect(() => setInput(ip), [ip])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const v = input.trim()
    if (v) setParams({ ip: v })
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
        {ip && !valid && <p className="mt-2 text-xs text-red-500">{t('query.invalid', { ip })}</p>}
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
