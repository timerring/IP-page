import { useEffect, useState } from 'react'
import { ErrorText, Flag, PageHeader, Skeleton, Table, Tag, td, type TagKind } from '../components/ui'
import { useGeo } from '../lib/hooks'
import { joinGeo } from '../lib/ip'
import { BlockedError, cfTrace, fetchDetectBlocked, jsonp, pool, randomString } from '../lib/net'

interface Probe {
  name: string
  tags: TagKind[]
  run: () => Promise<{ ip: string; geo?: string; cc?: string }>
}

const trace = (host: string) => async () => {
  const t = await cfTrace(host)
  return { ip: t.ip }
}

/**
 * 读取响应头中的客户端 IP（需要对方开放 Access-Control-Expose-Headers）。
 * 不加随机查询参数，否则会被常见的广告拦截规则拦下；防缓存靠 cache: 'no-store'。
 */
const header = (url: string, name: string) => async () => {
  const res = await fetchDetectBlocked(url, { method: 'HEAD', timeout: 8000 })
  const ip = res.headers.get(name)
  if (!ip) throw new Error('无法读取响应头')
  return { ip: ip.split(',')[0].trim() }
}

interface AliDns {
  content: { localIp: string; ipCountry?: string; ipProvince?: string; ipOperator?: string }
}
interface TencentIp {
  ret: number
  ip: string
  country?: string
  province?: string
  city?: string
  district?: string
  isp?: string
}

const D: TagKind[] = ['domestic']
const I: TagKind[] = ['international']
const t = (host: string, extra?: TagKind): Probe => ({ name: host, tags: extra ? [...I, extra] : I, run: trace(host) })

const PROBES: Probe[] = [
  {
    name: '阿里巴巴',
    tags: D,
    run: async () => {
      const d = await jsonp<AliDns>((cb) => `https://${Date.now()}-${randomString(16)}.dns-detect.alicdn.com/api/detect/DescribeDNSLookup?cb=${cb}`)
      return { ip: d.content.localIp }
    },
  },
  { name: '网易', tags: D, run: header('https://necaptcha.nosdn.127.net/ab7f4275c1744aa28e0a8f3a1c58c532.png', 'cdn-user-ip') },
  { name: '字节跳动', tags: D, run: header('https://perfops.byte-test.com/500b-bench.jpg', 'x-request-ip') },
  {
    name: '腾讯',
    tags: D,
    run: async () => {
      const d = await jsonp<TencentIp>((cb) => `https://r.inews.qq.com/api/ip2city?otype=jsonp&callback=${cb}`)
      if (d.ret !== 0 || !d.ip) throw new Error('获取失败')
      return { ip: d.ip, geo: joinGeo(d.country, d.province, d.city, d.district, d.isp) || undefined }
    },
  },
  { name: 'Cloudflare 中国网络', tags: D, run: trace('perfops.cloudflareperf.com') },
  { name: 'www.qualcomm.cn', tags: D, run: trace('www.qualcomm.cn') },
  t('www.cloudflare.com'),
  { name: 'discord.com', tags: I, run: trace('gateway.discord.gg') },
  t('www.visa.com'),
  t('x.com'),
  t('medium.com'),
  t('chatgpt.com', 'ai'),
  t('sora.com', 'ai'),
  t('openai.com', 'ai'),
  t('claude.ai', 'ai'),
  t('grok.com', 'ai'),
  t('anthropic.com', 'ai'),
  t('www.perplexity.ai', 'ai'),
  t('e-hentai.org', 'nsfw'),
  t('missav.ws', 'nsfw'),
  t('missav.ai', 'nsfw'),
  t('missav.live', 'nsfw'),
  t('hanime1.me', 'nsfw'),
  t('hanimeone.me', 'nsfw'),
  t('hanime1.com', 'nsfw'),
  t('javchu.com', 'nsfw'),
  t('av.jkforum.net', 'nsfw'),
  t('javdb.com', 'nsfw'),
  t('coinbase.com', 'crypto'),
  t('www.okx.com', 'crypto'),
  t('cdn.jsdelivr.net', 'static'),
  t('cdnjs.cloudflare.com', 'static'),
  t('cloudflaremirrors.com', 'static'),
  t('registry.npmjs.org', 'static'),
  t('kali.download', 'static'),
  t('unpkg.com', 'static'),
  t('crunchyroll.com'),
  t('nodejs.org'),
  t('gitlab.com'),
  { name: '字节跳动 海外 1', tags: I, run: header('https://perfops1.byteperf.com/500b-bench.jpg', 'x-request-ip') },
  { name: '字节跳动 海外 2', tags: I, run: header('https://perfops2.byteperf.com/500b-bench.jpg', 'x-request-ip') },
  { name: '字节跳动 海外 3', tags: I, run: header('https://perfops3.byteperf.com/500b-bench.jpg', 'x-request-ip') },
]

type RowState = { status: 'pending' } | { status: 'ok'; ip: string; geo?: string } | { status: 'error'; blocked: boolean }

function GeoCell({ ip, given }: { ip: string; given?: string }) {
  const { data, loading, error } = useGeo(given ? null : ip)
  if (given) return <span>{given}</span>
  if (loading) return <Skeleton w="10rem" />
  if (error || !data) return <ErrorText />
  return (
    <span>
      <Flag cc={data.countryCode} />
      {data.geoString}
    </span>
  )
}

export default function SplitTunnel() {
  const [rows, setRows] = useState<RowState[]>(() => PROBES.map(() => ({ status: 'pending' })))
  const [show, setShow] = useState<'all' | 'ok'>('all')

  useEffect(() => {
    const ctrl = new AbortController()
    pool(
      PROBES,
      6,
      async (p, i) => {
        let next: RowState
        try {
          const r = await p.run()
          next = { status: 'ok', ip: r.ip, geo: r.geo }
        } catch (e) {
          next = { status: 'error', blocked: e instanceof BlockedError }
        }
        if (!ctrl.signal.aborted) setRows((prev) => prev.map((x, j) => (j === i ? next : x)))
      },
      ctrl.signal,
    )
    return () => ctrl.abort()
  }, [])

  const ips = new Set(rows.flatMap((r) => (r.status === 'ok' ? [r.ip] : [])))

  return (
    <>
      <PageHeader title="网站分流测试">
        当使用了 Split Tunnel VPN 或四层分流代理软件时，这个工具可以查看你在访问不同网站时所使用的出口 IP 地址，用于测试分流规则
      </PageHeader>
      <div className="mb-3 flex items-center justify-between text-sm text-gray-500 dark:text-gray-400">
        <span>共发现 {ips.size} 个出口 IP</span>
        <select value={show} onChange={(e) => setShow(e.target.value as 'all' | 'ok')} className="rounded-md border border-gray-200 bg-white px-2 py-1 text-sm dark:border-gray-700 dark:bg-gray-900">
          <option value="all">显示全部</option>
          <option value="ok">仅显示成功的</option>
        </select>
      </div>
      <Table head={[{ label: 'Website', minW: 220 }, { label: 'IP', minW: 160 }, { label: 'Geolocation', minW: 300 }]}>
        {PROBES.map((p, i) => {
          const r = rows[i]
          if (show === 'ok' && r.status !== 'ok') return null
          return (
            <tr key={p.name} className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
              <td className={td}>
                <span className="mr-2 font-medium">{p.name}</span>
                <span className="inline-flex gap-1 align-middle">
                  {p.tags.map((k) => (
                    <Tag key={k} kind={k} />
                  ))}
                </span>
              </td>
              <td className={`${td} font-mono`}>
                {r.status === 'pending' ? (
                  <Skeleton w="8rem" />
                ) : r.status === 'error' ? (
                  r.blocked ? (
                    <span className="font-sans text-xs text-amber-600 dark:text-amber-400">可能被浏览器广告拦截插件拦截</span>
                  ) : (
                    <span className="text-gray-400">未获取到 IP 地址</span>
                  )
                ) : (
                  r.ip
                )}
              </td>
              <td className={td}>{r.status === 'ok' ? <GeoCell ip={r.ip} given={r.geo} /> : r.status === 'pending' ? <Skeleton w="10rem" /> : null}</td>
            </tr>
          )
        })}
      </Table>
    </>
  )
}
