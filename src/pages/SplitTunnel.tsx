import { useEffect, useState } from 'react'
import { BlockedHint, Card, CopyButton, ErrorText, Flag, PageHeader, Skeleton, Table, Tag, td, type TagKind } from '../components/ui'
import { useI18n, type Key, type Label } from '../i18n'
import { useGeo } from '../lib/hooks'
import { joinGeo } from '../lib/ip'
import { BlockedError, cfTrace, fetchDetectBlocked, jsonp, pool, randomString } from '../lib/net'

interface Probe {
  name: Label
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
  if (!ip) throw new Error('Header not readable')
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
    name: ['brand.alibaba'],
    tags: D,
    run: async () => {
      const d = await jsonp<AliDns>((cb) => `https://${Date.now()}-${randomString(16)}.dns-detect.alicdn.com/api/detect/DescribeDNSLookup?cb=${cb}`)
      return { ip: d.content.localIp }
    },
  },
  { name: ['brand.netease'], tags: D, run: header('https://necaptcha.nosdn.127.net/ab7f4275c1744aa28e0a8f3a1c58c532.png', 'cdn-user-ip') },
  { name: ['brand.bytedance'], tags: D, run: header('https://perfops.byte-test.com/500b-bench.jpg', 'x-request-ip') },
  {
    name: ['brand.tencent'],
    tags: D,
    run: async () => {
      const d = await jsonp<TencentIp>((cb) => `https://r.inews.qq.com/api/ip2city?otype=jsonp&callback=${cb}`)
      if (d.ret !== 0 || !d.ip) throw new Error('Lookup failed')
      return { ip: d.ip, geo: joinGeo(d.country, d.province, d.city, d.district, d.isp) || undefined }
    },
  },
  { name: ['brand.cfChina'], tags: D, run: trace('perfops.cloudflareperf.com') },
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
  { name: ['brand.bytedanceIntl', { n: 1 }], tags: I, run: header('https://perfops1.byteperf.com/500b-bench.jpg', 'x-request-ip') },
  { name: ['brand.bytedanceIntl', { n: 2 }], tags: I, run: header('https://perfops2.byteperf.com/500b-bench.jpg', 'x-request-ip') },
  { name: ['brand.bytedanceIntl', { n: 3 }], tags: I, run: header('https://perfops3.byteperf.com/500b-bench.jpg', 'x-request-ip') },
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

/**
 * Open-source scripts that test streaming unlock from a terminal. A web page cannot do this itself:
 * the browser does not let it read the responses of Netflix, Disney+ and the like.
 * `proxyFlag` is the option each script takes to send its requests through a local proxy port.
 */
const UNLOCK_SCRIPTS: Array<{ name: string; desc: Key; repo: string; cmd: string; proxyFlag: string }> = [
  {
    name: 'IPQuality',
    desc: 'split.unlock.ipq',
    repo: 'https://github.com/xykt/IPQuality',
    cmd: 'bash <(curl -Ls https://IP.Check.Place)',
    proxyFlag: '-x',
  },
  {
    name: 'RegionRestrictionCheck',
    desc: 'split.unlock.rrc',
    repo: 'https://github.com/1-stream/RegionRestrictionCheck',
    cmd: 'bash <(curl -L -s https://github.com/1-stream/RegionRestrictionCheck/raw/main/check.sh)',
    proxyFlag: '-P',
  },
]

function CommandLine({ label, cmd }: { label: string; cmd: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-1 flex items-center gap-1 rounded-lg bg-gray-50 py-1 pr-1 pl-3">
        <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">{cmd}</code>
        <CopyButton text={cmd} className="shrink-0" />
      </div>
    </div>
  )
}

function UnlockScriptsCard() {
  const { t } = useI18n()
  return (
    <Card className="mt-4 p-5">
      <h2 className="text-base font-semibold">{t('split.unlock.title')}</h2>
      <p className="mt-1 text-sm leading-relaxed text-gray-600">{t('split.unlock.desc')}</p>
      <div className="mt-4 divide-y divide-gray-100">
        {UNLOCK_SCRIPTS.map((s) => (
          <div key={s.name} className="py-4 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-sm font-semibold">{s.name}</span>
              <a href={s.repo} target="_blank" rel="noreferrer noopener" className="text-xs text-gray-500 underline decoration-gray-300 underline-offset-2 hover:text-gray-900">
                {t('split.unlock.source')}
              </a>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-gray-500">{t(s.desc)}</p>
            <div className="mt-3 grid gap-x-6 gap-y-3 md:grid-cols-2">
              <CommandLine label={t('split.unlock.run')} cmd={s.cmd} />
              <CommandLine label={t('split.unlock.viaProxy')} cmd={`${s.cmd} ${s.proxyFlag} socks5://127.0.0.1:7890`} />
            </div>
          </div>
        ))}
      </div>
      <ul className="mt-4 list-disc space-y-1 border-t border-gray-100 pt-3 pl-4 text-xs leading-relaxed text-gray-500">
        <li>{t('split.unlock.noteExit')}</li>
        <li>{t('split.unlock.notePort')}</li>
        <li>{t('split.unlock.noteTrust')}</li>
      </ul>
    </Card>
  )
}

export default function SplitTunnel() {
  const { t, label } = useI18n()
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
      <PageHeader title={t('nav.split.title')}>{t('split.desc')}</PageHeader>
      <div className="mb-3 flex items-center justify-between text-sm text-gray-500">
        <span>{t('split.found', { n: ips.size })}</span>
        <select value={show} onChange={(e) => setShow(e.target.value as 'all' | 'ok')} className="rounded-md border border-gray-200 bg-white px-2 py-1 text-sm">
          <option value="all">{t('split.showAll')}</option>
          <option value="ok">{t('split.showOk')}</option>
        </select>
      </div>
      <Table head={[{ label: t('col.website'), minW: 220 }, { label: t('col.ip'), minW: 160 }, { label: t('col.geo'), minW: 300 }]}>
        {PROBES.map((p, i) => {
          const r = rows[i]
          if (show === 'ok' && r.status !== 'ok') return null
          return (
            <tr key={i} className="hover:bg-gray-50">
              <td className={td}>
                <span className="mr-2 font-medium">{label(p.name)}</span>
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
                    <BlockedHint />
                  ) : (
                    <span className="text-gray-400">{t('split.noIp')}</span>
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
      <UnlockScriptsCard />
    </>
  )
}
