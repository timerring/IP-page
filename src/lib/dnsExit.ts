import type { Key, Locale } from '../i18n'
import { joinGeo } from './ip'
import { fetchJson, jsonp, randomString, sleep } from './net'

export type Add = (ip: string, provider: string, domestic: boolean, extra?: { cc?: string; geo?: string }) => void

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

/** Ask every detection service which recursive resolver queried it; resolves once all of them have finished. */
export function runDnsExit(add: Add, signal: AbortSignal, locale: Locale): Promise<void> {
  const alive = () => !signal.aborted
  const tasks: Promise<void>[] = []
  // 国内：网易
  tasks.push((async () => {
    for (let i = 0; i < 6 && alive(); i++) {
      const r = await netease()
      if (r && alive()) add(r.dns, NETEASE, true, { geo: r.geo || undefined })
    }
  })())
  // 国内：阿里巴巴
  tasks.push((async () => {
    for (let i = 0; i < 4 && alive(); i++) {
      const r = await safe(
        jsonp<{ content: { ldns: string; dnsCountry?: string } }>((cb) => `https://${Date.now()}-${randomString(16)}.dns-detect.alicdn.com/api/detect/DescribeDNSLookup?cb=${cb}`),
      )
      const ip = r?.content?.ldns
      if (ip && ip !== '0.0.0.0' && alive()) add(ip, ALIBABA, true)
      await sleep(800)
    }
  })())
  // 国际：ip-api EDNS
  tasks.push((async () => {
    for (let i = 0; i < 4 && alive(); i++) {
      const r = await safe(fetchJson<{ dns?: { ip: string; geo?: string } }>(`https://${randomString(32)}.edns.ip-api.com/json?lang=${IP_API_LANG[locale] ?? 'en'}`))
      if (r?.dns?.ip && alive()) add(r.dns.ip, 'ip-api', false, { geo: r.dns.geo })
      await sleep(100)
    }
  })())
  // 国际：Fastly
  tasks.push((async () => {
    for (let i = 0; i < 4 && alive(); i++) {
      const r = await safe(fetchJson<{ dns_resolver_info?: { ip: string; cc?: string; as_name?: string } }>(`https://${Date.now()}-${randomString(8)}.u.fastly-analytics.com/debug_resolver`))
      const d = r?.dns_resolver_info
      if (d?.ip && d.ip !== 'not found' && alive()) add(d.ip, 'Fastly', false, { cc: d.cc !== 'not found' ? d.cc : undefined })
      await sleep(100)
    }
  })())
  // 国际：Surfshark（IPv4 + IPv6）
  tasks.push((async () => {
    for (let i = 0; i < 4 && alive(); i++) {
      for (const v of [4, 6]) {
        const r = await safe(fetchJson<Record<string, { CountryCode?: string; Country?: string; City?: string; ISP?: string }>>(`https://${Date.now()}-${randomString(8)}.ipv${v}.surfsharkdns.com`))
        if (r && alive()) for (const [ip, x] of Object.entries(r)) add(ip, 'Surfshark', false, { cc: x.CountryCode, geo: joinGeo(x.Country, x.City, x.ISP) })
      }
      await sleep(100)
    }
  })())
  // 国际：BrowserLeaks（.net / .org，IPv4 + IPv6）
  tasks.push((async () => {
    for (const tld of ['net', 'org', 'org']) {
      for (const v of [4, 6]) {
        if (!alive()) return
        const r = await safe(fetchJson<Record<string, string[]>>(`https://${randomString(12)}.dns${v}.browserleaks.${tld}`))
        if (r && alive()) for (const [ip, arr] of Object.entries(r)) add(ip, 'BrowserLeaks', false, { cc: arr[0], geo: joinGeo(...arr.slice(1)) })
      }
      await sleep(100)
    }
  })())
  // 国际：ipleak.net
  tasks.push((async () => {
    const id = randomString(40)
    for (let i = 1; i <= 8 && alive(); i++) {
      const r = await safe(fetchJson<{ ip?: Record<string, unknown> } | unknown[]>(`https://${id}-${i}.ipleak.net/dnsdetection/`))
      if (r && !Array.isArray(r) && r.ip && alive()) for (const ip of Object.keys(r.ip)) add(ip, 'ipleak.net', false)
      await sleep(100)
    }
  })())
  return Promise.all(tasks).then(() => undefined)
}
