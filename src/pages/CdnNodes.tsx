import { useEffect, useState } from 'react'
import { BlockedHint, Card, ErrorText, PageHeader, Skeleton, Tag, type TagKind } from '../components/ui'
import { useI18n, type Label } from '../i18n'
import { BlockedError, cfTrace, fetchDetectBlocked, pool } from '../lib/net'

interface Cdn {
  name: Label
  kind: TagKind
  run: () => Promise<string>
}

/**
 * 请求测试资源并从响应头中解析出节点信息。
 * 注意不要给 URL 加随机查询参数：常见的广告/隐私拦截规则会拦截带参数的 500b-bench.jpg。
 * 防缓存由 fetchWithTimeout 的 cache: 'no-store' 负责。
 */
const viaHeaders =
  (url: string, parse: (h: Headers) => string | null | undefined, method: 'GET' | 'HEAD' = 'GET') =>
  async () => {
    const res = await fetchDetectBlocked(url, { method, timeout: 8000 })
    const v = parse(res.headers)
    if (!v) throw new Error('Unable to parse node info')
    return v
  }

const lastPop = (servedBy: string | null) =>
  servedBy
    ?.split(',')
    .map((s) => s.trim().split('-').pop())
    .filter(Boolean)
    .join(', ')

const byteVia = (h: Headers) => h.get('via')?.replace(/^cache\d*\./, '') ?? h.get('x-tt-trace-host')

const CDNS: Cdn[] = [
  {
    name: 'Cloudflare',
    kind: 'international',
    // 本站就部署在 Cloudflare Pages 上，同源 trace 不会被浏览器插件拦截；本地开发时回退到公共地址
    run: async () => (await cfTrace(location.host).catch(() => cfTrace('www.cloudflare.com'))).colo,
  },
  { name: ['brand.cfChina'], kind: 'domestic', run: async () => (await cfTrace('perfops.cloudflareperf.com')).colo },
  {
    name: 'Fastly',
    kind: 'international',
    // fastly.jsdelivr.net 只走 Fastly；x-served-by 最后一段是离访客最近的边缘节点
    run: viaHeaders('https://fastly.jsdelivr.net/npm/latency-test@1.0.0/generate_200', (h) => lastPop(h.get('x-served-by')?.split(',').pop() ?? null)),
  },
  {
    name: 'jsDelivr',
    kind: 'international',
    run: viaHeaders('https://cdn.jsdelivr.net/npm/latency-test@1.0.0/generate_200', (h) => {
      const server = h.get('server')?.toLowerCase() ?? ''
      if (server.includes('cloudflare')) return `Cloudflare, ${h.get('cf-ray')?.split('-').pop() ?? ''}`
      const pop = h.get('x-served-by')?.split(',').pop()?.trim().split('-').pop()
      return pop ? `Fastly, ${pop}` : server || null
    }),
  },
  { name: 'AWS CloudFront', kind: 'international', run: viaHeaders('https://djlzvy5xcvhxt.cloudfront.net/500b-bench.jpg', (h) => h.get('x-amz-cf-pop')) },
  { name: 'Akamai', kind: 'international', run: viaHeaders('https://akamai-cdn.perfops.io/500b-bench.jpg', (h) => h.get('x-cache2')?.split('|')[3]) },
  { name: ['brand.akamaiMedia'], kind: 'international', run: viaHeaders('https://perfopsrum.akamaized.net/500b-bench.jpg', (h) => h.get('x-cache2')?.split('|')[3]) },
  { name: 'Akamai Edge IP Binding', kind: 'international', run: viaHeaders('https://perfopsrum-eip.akamaized.net/500b-bench.jpg', (h) => h.get('x-cache2')?.split('|')[3]) },
  { name: 'Bunny Standard', kind: 'international', run: viaHeaders('https://test.b-cdn.net/', (h) => h.get('server')?.replace(/^BunnyCDN[A-Z]*-/i, '')) },
  { name: 'Bunny Volume', kind: 'international', run: viaHeaders('https://testvideo.b-cdn.net/', (h) => h.get('server')?.replace(/^BunnyCDN[A-Z]*-/i, '')) },
  { name: 'CDN77', kind: 'international', run: viaHeaders('https://1596384882.rsc.cdn77.org/500b-bench.jpg', (h) => h.get('x-77-pop')) },
  { name: 'Virtuozzo (CDN.net)', kind: 'international', run: viaHeaders('https://perfops.r.worldssl.net/500b-bench.jpg', (h) => h.get('x-edge-location')) },
  { name: 'OVH CDN', kind: 'international', run: viaHeaders('https://ovh-cdn.perfops.io/500b-bench.jpg', (h) => h.get('x-cdn-pop')) },
  { name: 'CacheFly', kind: 'international', run: viaHeaders('https://cdnperf.cachefly.net/500b-bench.jpg', (h) => h.get('x-cf1')?.split(':')[4]?.replace(/^cache\w?\./, '')) },
  { name: 'Medianova', kind: 'international', run: viaHeaders('https://medianova-cdnvperf.mncdn.com/500b-bench.jpg', (h) => h.get('x-edge-location')) },
  {
    name: 'Zenlayer',
    kind: 'international',
    run: viaHeaders('https://test-perfops.ecn.zenlayer.net/500b-bench.jpg', (h) =>
      h
        .get('via')
        ?.split(',')
        .map((s) => s.trim().split(' ')[1]?.split('.').slice(0, 2).join('.'))
        .filter(Boolean)
        .join(', '),
    ),
  },
  { name: 'Melbicom', kind: 'international', run: viaHeaders('https://perfops.swiftycdn.net/500b-sw-bench.jpg', (h) => h.get('x-swifty-node')) },
  { name: ['brand.netease'], kind: 'domestic', run: viaHeaders('https://necaptcha.nosdn.127.net/ab7f4275c1744aa28e0a8f3a1c58c532.png', (h) => [h.get('cdn-source'), h.get('cdn-ip')].filter(Boolean).join(', ') || h.get('via')?.split(',').pop()?.trim().split('[')[0]) },
  { name: ['brand.bytedanceN', { n: 1 }], kind: 'domestic', run: viaHeaders('https://perfops.byte-test.com/500b-bench.jpg', byteVia) },
  { name: ['brand.bytedanceN', { n: 2 }], kind: 'domestic', run: viaHeaders('https://perfops2.byte-test.com/500b-bench.jpg', byteVia) },
  { name: ['brand.bytedanceN', { n: 3 }], kind: 'domestic', run: viaHeaders('https://perfops3.byte-test.com/500b-bench.jpg', byteVia) },
  { name: ['brand.bytedanceIntl', { n: 1 }], kind: 'international', run: viaHeaders('https://perfops1.byteperf.com/500b-bench.jpg', byteVia) },
  { name: ['brand.bytedanceIntl', { n: 2 }], kind: 'international', run: viaHeaders('https://perfops2.byteperf.com/500b-bench.jpg', byteVia) },
  { name: ['brand.bytedanceIntl', { n: 3 }], kind: 'international', run: viaHeaders('https://perfops3.byteperf.com/500b-bench.jpg', byteVia) },
  { name: ['brand.wangsu'], kind: 'domestic', run: viaHeaders('https://cdnperf-rum.quantil.com/500b-bench.jpg', (h) => h.get('x-via')?.match(/PS-([A-Z]{3})-/)?.[1] ?? h.get('x-via')?.match(/PS[a-z]{5}([A-Z]{3})/)?.[1]) },
  {
    name: ['brand.cdnetworks'],
    kind: 'international',
    run: viaHeaders('https://cdnperf-rum.cdnetworks.net/500b-bench.jpg', (h) => {
      const codes = [...(h.get('via') ?? '').matchAll(/PS-([A-Z]{3})-/g)].map((m) => m[1])
      return [...new Set(codes)].join(', ') || h.get('x-px')?.split(' ').pop()
    }),
  },
]

type State = { status: 'pending' } | { status: 'ok'; value: string } | { status: 'error'; msg: string; blocked: boolean }

export default function CdnNodes() {
  const { t, label } = useI18n()
  const [states, setStates] = useState<State[]>(() => CDNS.map(() => ({ status: 'pending' })))
  const [round, setRound] = useState(0)

  useEffect(() => {
    const ctrl = new AbortController()
    setStates(CDNS.map(() => ({ status: 'pending' })))
    pool(
      CDNS,
      8,
      async (c, i) => {
        let s: State
        try {
          s = { status: 'ok', value: await c.run() }
        } catch (e) {
          s = { status: 'error', msg: e instanceof Error ? e.message : String(e), blocked: e instanceof BlockedError }
        }
        if (!ctrl.signal.aborted) setStates((prev) => prev.map((x, j) => (j === i ? s : x)))
      },
      ctrl.signal,
    )
    return () => ctrl.abort()
  }, [round])

  return (
    <>
      <PageHeader title={t('nav.cdn.title')}>{t('cdn.desc')}</PageHeader>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {CDNS.map((c, i) => {
          const s = states[i]
          return (
            <Card key={i} className="p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{label(c.name)}</span>
                <Tag kind={c.kind} />
              </div>
              <div className="mt-2 font-mono text-sm break-all">
                {s.status === 'pending' ? (
                  <Skeleton w="6rem" />
                ) : s.status === 'ok' ? (
                  s.value
                ) : s.blocked ? (
                  <BlockedHint title={s.msg} />
                ) : (
                  <span title={s.msg}><ErrorText /></span>
                )}
              </div>
            </Card>
          )
        })}
      </div>
      <div className="mt-4 text-right">
        <button type="button" onClick={() => setRound((r) => r + 1)} className="text-xs text-gray-500 hover:text-gray-900">
          {t('common.rerun')}
        </button>
      </div>
    </>
  )
}
