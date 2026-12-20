import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ErrorText, Flag, PageHeader, Skeleton, Table, Tag, td } from '../components/ui'
import { useI18n, type Key } from '../i18n'
import { useGeo } from '../lib/hooks'
import { runDnsExit, type Add } from '../lib/dnsExit'
import { isIPv4 } from '../lib/ip'

interface Rec {
  ip: string
  cc?: string
  geo?: string
  domestic: boolean
  providers: Set<string>
}

function GeoCell({ rec }: { rec: Rec }) {
  const { data, loading, error } = useGeo(rec.geo ? null : rec.ip)
  if (rec.geo) return <span><Flag cc={rec.cc} />{rec.geo}</span>
  if (loading) return <Skeleton w="10rem" />
  if (error || !data) return <ErrorText />
  return <span><Flag cc={data.countryCode} />{data.geoString}</span>
}

export default function DnsExit() {
  const { t, rich, locale } = useI18n()
  const [recs, setRecs] = useState<Record<string, Rec>>({})
  // detection runs once on mount; a later language switch does not restart it
  const localeRef = useRef(locale)

  useEffect(() => {
    const ctrl = new AbortController()
    const add: Add = (ip, provider, domestic, extra) =>
      setRecs((prev) => {
        const cur = prev[ip]
        const providers = new Set(cur?.providers ?? [])
        providers.add(provider)
        return {
          ...prev,
          [ip]: {
            ip,
            domestic: (cur?.domestic ?? false) || domestic,
            cc: cur?.cc ?? extra?.cc,
            geo: cur?.geo ?? extra?.geo,
            providers,
          },
        }
      })
    runDnsExit(add, ctrl.signal, localeRef.current)
    return () => ctrl.abort()
  }, [])

  const list = Object.values(recs).sort((a, b) => {
    if (a.domestic !== b.domestic) return a.domestic ? -1 : 1
    if (isIPv4(a.ip) !== isIPv4(b.ip)) return isIPv4(a.ip) ? -1 : 1
    return a.ip.localeCompare(b.ip, undefined, { numeric: true })
  })

  return (
    <>
      <PageHeader title={t('nav.dns.title')}>
        {rich('dns.desc', { link: <Link className="underline" to="/cdn-node-lookup">{t('nav.cdn')}</Link> })}
      </PageHeader>
      <Table head={[{ label: t('dns.colIp'), minW: 200 }, { label: t('col.geo'), minW: 260 }, { label: t('dns.colType') }, { label: t('dns.colSource'), minW: 160 }]}>
        {list.map((r) => (
          <tr key={r.ip} className="hover:bg-gray-50">
            <td className={`${td} font-mono`}>{r.ip}</td>
            <td className={td}><GeoCell rec={r} /></td>
            <td className={td}><Tag kind={r.domestic ? 'domestic' : 'international'} /></td>
            <td className={`${td} text-xs text-gray-500`}>{[...r.providers].map((p) => (p.startsWith('brand.') ? t(p as Key) : p)).join(t('common.listSep'))}</td>
          </tr>
        ))}
        {list.length < 2 &&
          Array.from({ length: 2 - list.length }, (_, i) => (
            <tr key={`sk${i}`}>
              <td className={td}><Skeleton w="8rem" /></td>
              <td className={td}><Skeleton w="10rem" /></td>
              <td className={td}><Skeleton w="2.5rem" h="1.25rem" /></td>
              <td className={td}><Skeleton w="5rem" /></td>
            </tr>
          ))}
      </Table>
      <p className="mt-3 text-xs leading-relaxed text-gray-500">
        {t('dns.note')}
      </p>
    </>
  )
}
