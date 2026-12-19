import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ErrorText, Flag, PageHeader, Skeleton, Table, Tag, td } from '../components/ui'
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

function runAll(add: Add, signal: AbortSignal) {
  const alive = () => !signal.aborted
  // 国内：网易
  ;(async () => {
    for (let i = 0; i < 6 && alive(); i++) {
      const r = await netease()
      if (r && alive()) add(r.dns, '网易', true, { geo: r.geo || undefined })
    }
  })()
  // 国内：阿里巴巴
  ;(async () => {
    for (let i = 0; i < 4 && alive(); i++) {
      const r = await safe(
        jsonp<{ content: { ldns: string; dnsCountry?: string } }>((cb) => `https://${Date.now()}-${randomString(16)}.dns-detect.alicdn.com/api/detect/DescribeDNSLookup?cb=${cb}`),
      )
      const ip = r?.content?.ldns
      if (ip && ip !== '0.0.0.0' && alive()) add(ip, '阿里巴巴', true)
      await sleep(800)
    }
  })()
  // 国际：ip-api EDNS
  ;(async () => {
    for (let i = 0; i < 4 && alive(); i++) {
      const r = await safe(fetchJson<{ dns?: { ip: string; geo?: string } }>(`https://${randomString(32)}.edns.ip-api.com/json?lang=zh-CN`))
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
  const [recs, setRecs] = useState<Record<string, Rec>>({})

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
    runAll(add, ctrl.signal)
    return () => ctrl.abort()
  }, [])

  const list = Object.values(recs).sort((a, b) => {
    if (a.domestic !== b.domestic) return a.domestic ? -1 : 1
    if (isIPv4(a.ip) !== isIPv4(b.ip)) return isIPv4(a.ip) ? -1 : 1
    return a.ip.localeCompare(b.ip, undefined, { numeric: true })
  })

  return (
    <>
      <PageHeader title="DNS 出口查询">
        查看你所使用的递归 DNS（Local DNS）的出口 IP，用以判断你的网络环境是否会被 CDN 正确调度、是否存在 DNS 泄漏。查看 CDN 具体命中节点，请使用「
        <Link className="underline" to="/cdn-node-lookup">CDN 命中节点</Link>」工具
      </PageHeader>
      <Table head={[{ label: 'DNS 出口 IP', minW: 200 }, { label: 'Geolocation', minW: 260 }, { label: '类型' }, { label: '检测来源', minW: 160 }]}>
        {list.map((r) => (
          <tr key={r.ip} className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
            <td className={`${td} font-mono`}>{r.ip}</td>
            <td className={td}><GeoCell rec={r} /></td>
            <td className={td}><Tag kind={r.domestic ? 'domestic' : 'international'} /></td>
            <td className={`${td} text-xs text-gray-500 dark:text-gray-400`}>{[...r.providers].join('、')}</td>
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
      <p className="mt-3 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
        原理：浏览器请求一个随机子域名，检测服务的权威 DNS 会记录下前来查询的递归 DNS 服务器的 IP。国内结果通常应为运营商或国内公共 DNS；如果开启代理后国际网站的 DNS 出口仍是国内运营商，可能存在 DNS 泄漏。
      </p>
    </>
  )
}
