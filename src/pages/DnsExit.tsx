import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ErrorText, Flag, PageHeader, Skeleton, Table, Tag, td } from '../components/ui'
import { useI18n, type Key, type Locale } from '../i18n'
import { useGeo } from '../lib/hooks'
import { isIPv4, joinGeo } from '../lib/ip'
import { fetchJson, jsonp, randomString, sleep } from '../lib/net'

interface Rec {
  ip: string
  cc?: string
  geo?: string
  domestic: boolean
  providers: Set<string>
}

type Add = (ip: string, provider: string, domestic: boolean, extra?: { cc?: string; geo?: string }) => void

const safe = async <T,>(p: Promise<T>): Promise<T | null> => {
  try {
    return await p
  } catch {
    return null
  }
}

/** 网易 nstool：脚本会写入全局变量，放进沙箱 iframe 里运行以隔离第三方脚本 */
function netease(): Promise<{ dns: string; geo: string } | null> {
  const html = `<!doctype html><html><body><script>
    (function(){var s=document.createElement('script');s.src='https://nstool.netease.com/info.js';
    s.onload=function(){try{parent.postMessage({type:'nstool',d:{ip:window.ip,dns:window.dns,p:window.dns_province,c:window.dns_city,i:window.dns_isp}},'*')}catch(e){parent.postMessage({type:'nstool'},'*')}};
    s.onerror=function(){parent.postMessage({type:'nstool'},'*')};document.body.appendChild(s)})();
  </scr` + `ipt></body></html>`
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
    const iframe = document.createElement('iframe')
    iframe.style.display = 'none'
    iframe.sandbox.add('allow-scripts')
    iframe.src = url
    const finish = (v: { dns: string; geo: string } | null) => {
      clearTimeout(timer)
      window.removeEventListener('message', onMsg)
      iframe.remove()
      URL.revokeObjectURL(url)
      resolve(v)
    }
    const onMsg = (e: MessageEvent) => {
      if (e.source !== iframe.contentWindow || e.data?.type !== 'nstool') return
      const d = e.data.d
      if (!d?.dns || d.dns === d.ip) return finish(null)
      finish({ dns: d.dns, geo: joinGeo(d.p, d.c, d.i) })
    }
    const timer = setTimeout(() => finish(null), 8000)
    window.addEventListener('message', onMsg)
    document.body.appendChild(iframe)
  })
}

/** ip-api.com response languages; unsupported locales fall back to English */
const IP_API_LANG: Partial<Record<Locale, string>> = { 'zh-CN': 'zh-CN', 'zh-TW': 'zh-CN', ja: 'ja', es: 'es', fr: 'fr', de: 'de', pt: 'pt-BR', ru: 'ru' }

/** Providers whose display name is translated are stored by their message key */
const NETEASE: Key = 'brand.netease'
const ALIBABA: Key = 'brand.alibaba'

function runAll(add: Add, signal: AbortSignal, locale: Locale) {
  const alive = () => !signal.aborted
  // 国内：网易
  ;(async () => {
    for (let i = 0; i < 6 && alive(); i++) {
      const r = await netease()
      if (r && alive()) add(r.dns, NETEASE, true, { geo: r.geo || undefined })
    }
  })()
  // 国内：阿里巴巴
  ;(async () => {
    for (let i = 0; i < 4 && alive(); i++) {
      const r = await safe(
        jsonp<{ content: { ldns: string; dnsCountry?: string } }>((cb) => `https://${Date.now()}-${randomString(16)}.dns-detect.alicdn.com/api/detect/DescribeDNSLookup?cb=${cb}`),
      )
      const ip = r?.content?.ldns
      if (ip && ip !== '0.0.0.0' && alive()) add(ip, ALIBABA, true)
      await sleep(800)
    }
  })()
  // 国际：ip-api EDNS
  ;(async () => {
    for (let i = 0; i < 4 && alive(); i++) {
      const r = await safe(fetchJson<{ dns?: { ip: string; geo?: string } }>(`https://${randomString(32)}.edns.ip-api.com/json?lang=${IP_API_LANG[locale] ?? 'en'}`))
      if (r?.dns?.ip && alive()) add(r.dns.ip, 'ip-api', false, { geo: r.dns.geo })
      await sleep(100)
    }
  })()
  // 国际：Fastly
  ;(async () => {
    for (let i = 0; i < 4 && alive(); i++) {
      const r = await safe(fetchJson<{ dns_resolver_info?: { ip: string; cc?: string; as_name?: string } }>(`https://${Date.now()}-${randomString(8)}.u.fastly-analytics.com/debug_resolver`))
      const d = r?.dns_resolver_info
      if (d?.ip && d.ip !== 'not found' && alive()) add(d.ip, 'Fastly', false, { cc: d.cc !== 'not found' ? d.cc : undefined })
      await sleep(100)
    }
  })()
  // 国际：Surfshark（IPv4 + IPv6）
  ;(async () => {
    for (let i = 0; i < 4 && alive(); i++) {
      for (const v of [4, 6]) {
        const r = await safe(fetchJson<Record<string, { CountryCode?: string; Country?: string; City?: string; ISP?: string }>>(`https://${Date.now()}-${randomString(8)}.ipv${v}.surfsharkdns.com`))
        if (r && alive()) for (const [ip, x] of Object.entries(r)) add(ip, 'Surfshark', false, { cc: x.CountryCode, geo: joinGeo(x.Country, x.City, x.ISP) })
      }
      await sleep(100)
    }
  })()
  // 国际：BrowserLeaks（.net / .org，IPv4 + IPv6）
  ;(async () => {
    for (const tld of ['net', 'org', 'org']) {
      for (const v of [4, 6]) {
        if (!alive()) return
        const r = await safe(fetchJson<Record<string, string[]>>(`https://${randomString(12)}.dns${v}.browserleaks.${tld}`))
        if (r && alive()) for (const [ip, arr] of Object.entries(r)) add(ip, 'BrowserLeaks', false, { cc: arr[0], geo: joinGeo(...arr.slice(1)) })
      }
      await sleep(100)
    }
  })()
  // 国际：ipleak.net
  ;(async () => {
    const id = randomString(40)
    for (let i = 1; i <= 8 && alive(); i++) {
      const r = await safe(fetchJson<{ ip?: Record<string, unknown> } | unknown[]>(`https://${id}-${i}.ipleak.net/dnsdetection/`))
      if (r && !Array.isArray(r) && r.ip && alive()) for (const ip of Object.keys(r.ip)) add(ip, 'ipleak.net', false)
      await sleep(100)
    }
  })()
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
    runAll(add, ctrl.signal, localeRef.current)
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
