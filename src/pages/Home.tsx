import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import AsnDialog from '../components/AsnDialog'
import LocationMap from '../components/LocationMap'
import { Card, CopyButton, ErrorText, Flag, PageHeader, Skeleton, Switch, Tag, cx, type TagKind } from '../components/ui'
import { useI18n, type Key, type Label } from '../i18n'
import { useAsync, usePersistentState } from '../lib/hooks'
import { joinGeo, maskIP } from '../lib/ip'
import { sleep, timeRequest } from '../lib/net'
import { browserTimeZone, formatOffset, timeIn, tzOffsetMinutes } from '../lib/tz'
import { fromCloudflare, fromIp138, fromIpCn, fromIpSbFamily, fromIpinfo, fromIpip, fromIpwhois, type SourceResult } from '../lib/sources'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-0.5 text-sm break-all">{children}</div>
    </div>
  )
}

/** IP time zone with its current local time and UTC offset; flags a mismatch with the browser's zone. */
function TimeZoneValue({ tz }: { tz?: string }) {
  const { t, locale } = useI18n()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 15000)
    return () => clearInterval(id)
  }, [])
  if (!tz) return <>—</>
  const off = tzOffsetMinutes(tz, now)
  const time = timeIn(tz, locale, now)
  const local = browserTimeZone()
  const mismatch = off != null && off !== -now.getTimezoneOffset()
  return (
    <>
      <span>{tz}</span>
      {time && <span className="text-gray-500"> · {time}{off != null && ` (${formatOffset(off)})`}</span>}
      {mismatch && (
        <span className="mt-0.5 block text-xs break-normal text-amber-600">
          {t('home.tzMismatch', { tz: local ? `${local}, ${formatOffset(-now.getTimezoneOffset())}` : formatOffset(-now.getTimezoneOffset()) })}
        </span>
      )}
    </>
  )
}

function CoordsValue({ lat, lon }: { lat?: number; lon?: number }) {
  const { t } = useI18n()
  if (lat == null || lon == null) return <>—</>
  return (
    <a
      className="font-mono underline decoration-gray-300 underline-offset-2 hover:decoration-gray-500"
      href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=10/${lat}/${lon}`}
      target="_blank"
      rel="noreferrer noopener"
      title={t('home.openMap')}
    >
      {lat.toFixed(4)}, {lon.toFixed(4)}
    </a>
  )
}

function FamilyBlock({ family, hideIp, showMap }: { family: 4 | 6; hideIp: boolean; showMap: boolean }) {
  const { t } = useI18n()
  const { data, error, loading, retry } = useAsync((s) => fromIpSbFamily(family, s), [family])
  const failed = !loading && (error || !data)
  const [asnOpen, setAsnOpen] = useState(false)

  return (
    <div className="relative">
      <div className={cx('space-y-3', failed && 'pointer-events-none blur-sm select-none')}>
        <div className="flex items-start justify-between">
          <Field label={`IPv${family}`}>
            {loading || failed ? (
              <Skeleton w="9rem" />
            ) : (
              <span className="inline-flex items-center gap-1 font-mono">
                {hideIp ? maskIP(data!.ip) : data!.ip}
                <CopyButton text={data!.ip} />
                <Link to={`/query?ip=${encodeURIComponent(data!.ip)}`} title={t('home.lookup')} aria-label={t('home.lookup')} className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700">
                  <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                </Link>
              </span>
            )}
          </Field>
          <span
            className={cx('mt-1 size-2.5 rounded-full', loading ? 'bg-gray-300' : failed ? 'bg-red-500' : 'bg-emerald-500')}
            title={t(loading ? 'home.checking' : failed ? 'home.unavailable' : 'home.available')}
          />
        </div>
        <Field label={t('home.location')}>{data ? <><Flag cc={data.country_code} />{joinGeo(data.country, data.region !== data.city ? data.region : '', data.city) || '—'}</> : <Skeleton w="7rem" />}</Field>
        <Field label="ISP">{data ? data.isp || data.organization || '—' : <Skeleton w="10rem" />}</Field>
        <Field label="ASN">
          {data ? (
            data.asn ? (
              <>
                AS{data.asn} {data.asn_organization ?? ''}
                <button type="button" onClick={() => setAsnOpen(true)} className="ml-2 inline-flex items-center gap-0.5 rounded-full border border-gray-200 px-2 py-0.5 align-[1px] text-xs whitespace-nowrap text-gray-600 hover:bg-gray-50 hover:text-gray-900">
                  {t('asn.details')}
                  <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="2"><path d="m9 6 6 6-6 6" /></svg>
                </button>
              </>
            ) : (
              '—'
            )
          ) : (
            <Skeleton w="12rem" />
          )}
        </Field>
        {asnOpen && data && <AsnDialog ip={data.ip} onClose={() => setAsnOpen(false)} />}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('home.timezone')}>{data ? <TimeZoneValue tz={data.timezone} /> : <Skeleton w="9rem" />}</Field>
          <Field label={t('home.coords')}>{data ? <CoordsValue lat={data.latitude} lon={data.longitude} /> : <Skeleton w="8rem" />}</Field>
        </div>
        {showMap &&
          (data ? (
            data.latitude != null && data.longitude != null && <LocationMap key={`${data.latitude},${data.longitude}`} lat={data.latitude} lon={data.longitude} />
          ) : (
            loading && <div className="h-44 animate-pulse rounded-lg bg-gray-100" />
          ))}
      </div>
      {failed && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-gray-600">
          <span>{t(family === 6 ? 'home.noIpv6' : 'home.noIpv4')}</span>
          <button type="button" onClick={retry} className="rounded-md border border-gray-200 bg-white px-3 py-1 font-medium hover:bg-gray-50">
            {t('common.retry')}
          </button>
        </div>
      )}
    </div>
  )
}

const SOURCES: Array<{ name: Label; kind: TagKind; fn: (s: AbortSignal) => Promise<SourceResult> }> = [
  { name: 'iP138.com', kind: 'domestic', fn: fromIp138 },
  { name: ['brand.ipcn'], kind: 'domestic', fn: fromIpCn },
  { name: 'IPIP.net', kind: 'domestic', fn: fromIpip },
  { name: 'Cloudflare', kind: 'international', fn: fromCloudflare },
  { name: 'IPinfo.io', kind: 'international', fn: fromIpinfo },
  { name: 'ipwho.is', kind: 'international', fn: fromIpwhois },
]

function SourceRow({ name, kind, fn, hideIp, hidden }: (typeof SOURCES)[number] & { hideIp: boolean; hidden: boolean }) {
  const { t, label } = useI18n()
  const { data, error, loading } = useAsync(fn, [])
  return (
    <div className="py-3 first:pt-0">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">{label(name)}</span>
        <Tag kind={kind} />
      </div>
      <div className="mt-1.5 space-y-0.5 text-sm">
        <div>
          <span className="text-gray-500">IP: </span>
          {loading ? <Skeleton w="8rem" /> : error ? <ErrorText /> : <span className="font-mono">{hideIp || hidden ? maskIP(data!.ip) : data!.ip}</span>}
        </div>
        <div className="text-gray-700">
          {loading ? <Skeleton w="10rem" /> : error ? null : hidden ? t('home.hidden') : <><Flag cc={data!.countryCode} />{data!.geo || '—'}</>}
        </div>
      </div>
    </div>
  )
}

const PING_TARGETS: Array<{ name: Label; kind: TagKind; url: string; icon: string }> = [
  { name: ['brand.bytedance'], kind: 'domestic', url: 'https://lf3-zlink-tos.ugurl.cn/obj/zebra-public/resource_lmmizj_1632398893.png', icon: '#3c8cff' },
  { name: 'Bilibili', kind: 'domestic', url: 'https://i0.hdslb.com/bfs/face/member/noface.jpg@24w_24h_1c', icon: '#fb7299' },
  { name: ['brand.wechat'], kind: 'domestic', url: 'https://res.wx.qq.com/a/wx_fed/assets/res/NTI4MWU5.ico', icon: '#07c160' },
  { name: ['brand.taobao'], kind: 'domestic', url: 'https://img.alicdn.com/imgextra/i2/O1CN01qnQCrN1VkzAWiU4Hs_!!6000000002692-2-tps-33-33.png', icon: '#ff5000' },
  { name: 'GitHub', kind: 'international', url: 'https://github.github.io/janky/images/bg_hr.png', icon: '#24292f' },
  { name: 'jsDelivr', kind: 'international', url: 'https://cdn.jsdelivr.net/npm/latency-test@1.0.0/generate_200', icon: '#e84d3d' },
  // 本站部署在 Cloudflare 上，测同源 trace 即为到 Cloudflare 边缘的延迟；
  // 不用 www.cloudflare.com，因为部分拦截插件会把它替换成本地空响应，测出 1ms 的假数据
  { name: 'Cloudflare', kind: 'international', url: '/cdn-cgi/trace', icon: '#f38020' },
  { name: 'YouTube', kind: 'international', url: 'https://yt3.ggpht.com/favicon.ico', icon: '#ff0000' },
]
const PING_ROUNDS = 12

function latencyColor(ms: number | null) {
  if (ms == null) return 'bg-gray-200'
  if (ms < 0) return 'bg-red-500'
  if (ms < 200) return 'bg-emerald-500'
  if (ms < 500) return 'bg-amber-400'
  return 'bg-orange-500'
}

function PingCell({ name, kind, url, icon, round }: (typeof PING_TARGETS)[number] & { round: number }) {
  const { t, label } = useI18n()
  const [results, setResults] = useState<number[]>([])
  useEffect(() => {
    if (round === 0) return
    let stop = false
    setResults([])
    ;(async () => {
      for (let i = 0; i < PING_ROUNDS && !stop; i++) {
        let ms: number
        try {
          ms = await timeRequest(url, 5000)
        } catch {
          ms = -1
        }
        if (stop) return
        setResults((r) => [...r, ms])
        await sleep(400)
      }
    })()
    return () => {
      stop = true
    }
  }, [url, round])
  const last = results.length ? results[results.length - 1] : null
  return (
    <div className="p-4">
      <div className="flex items-center gap-2">
        <span className="size-2.5 rounded-sm" style={{ background: icon }} />
        <span className="text-sm font-semibold">{label(name)}</span>
        <Tag kind={kind} />
      </div>
      <div className="mt-2.5 flex items-center gap-3">
        <span className={cx('w-14 shrink-0 font-mono text-sm font-semibold', last != null && last < 0 && 'text-red-500')}>
          {last == null ? '--ms' : last < 0 ? t('home.pingFail') : `${last}ms`}
        </span>
        <div className="flex gap-1">
          {Array.from({ length: PING_ROUNDS }, (_, i) => (
            <span key={i} className={cx('size-1.5 rounded-full', latencyColor(results[i] ?? null))} title={results[i] != null ? (results[i] < 0 ? t('home.pingFail') : `${results[i]}ms`) : ''} />
          ))}
        </div>
      </div>
    </div>
  )
}

const CLI_COMMANDS: Array<{ label: Key; flag?: string; path: string }> = [
  { label: 'home.cli.default', path: '/api/ip' },
  { label: 'home.cli.v4', flag: '-4', path: '/api/ip' },
  { label: 'home.cli.v6', flag: '-6', path: '/api/ip' },
  { label: 'home.cli.geo', path: '/api/geo' },
]

/** curl commands for the plain-text /api/ip endpoint, built from the origin the page is served on */
function CliCard() {
  const { t } = useI18n()
  return (
    <Card className="mt-4 p-5">
      <h2 className="text-sm font-semibold">{t('home.cli.title')}</h2>
      <p className="mt-1 text-xs text-gray-500">{t('home.cli.desc')}</p>
      <div className="mt-3 grid gap-x-6 gap-y-3 md:grid-cols-2">
        {CLI_COMMANDS.map((c) => {
          const cmd = `curl ${c.flag ? `${c.flag} ` : ''}${window.location.origin}${c.path}`
          return (
            <div key={c.label} className="min-w-0">
              <div className="text-xs text-gray-500">{t(c.label)}</div>
              <div className="mt-1 flex items-center gap-1 rounded-lg bg-gray-50 py-1 pr-1 pl-3">
                <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">{cmd}</code>
                <CopyButton text={cmd} className="shrink-0" />
              </div>
            </div>
          )
        })}
      </div>
    </Card>
  )
}

export default function Home() {
  const { t, rich } = useI18n()
  const [hideIp, setHideIp] = usePersistentState('hide-ip', false)
  const [hideDomestic, setHideDomestic] = usePersistentState('hide-domestic', false)
  const [hideIntl, setHideIntl] = usePersistentState('hide-intl', false)
  const [showMap, setShowMap] = usePersistentState('show-map', true)
  const [showInfo, setShowInfo] = useState(false)
  const [round, setRound] = useState(0)
  useEffect(() => {
    const t = setTimeout(() => setRound(1), 600)
    return () => clearTimeout(t)
  }, [])

  return (
    <>
      <PageHeader title={t('nav.home')}>{t('home.desc')}</PageHeader>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="space-y-5 p-5">
          <FamilyBlock family={4} hideIp={hideIp} showMap={showMap} />
          <hr className="border-gray-100" />
          <FamilyBlock family={6} hideIp={hideIp} showMap={showMap} />
        </Card>
        <Card className="flex flex-col p-5">
          <div className="divide-y divide-gray-100">
            {SOURCES.map((s, i) => (
              <SourceRow key={i} {...s} hideIp={hideIp} hidden={s.kind === 'domestic' ? hideDomestic : hideIntl} />
            ))}
          </div>
          <p className="mt-auto pt-3 text-xs text-gray-500">
            {rich('home.moreTests', {
              split: <Link className="underline" to="/split-tunnel">{t('nav.split.title')}</Link>,
              multi: <Link className="underline" to="/multi">{t('nav.multi.title')}</Link>,
            })}
          </p>
        </Card>
      </div>

      <Card className="mt-4 px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" onClick={() => setShowInfo((v) => !v)} aria-label={t(showInfo ? 'home.hideInfo' : 'home.showInfo')} className="rounded-full p-1 text-gray-500 hover:bg-gray-100">
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
          </button>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Switch label={t('home.hideIp')} checked={hideIp} onChange={setHideIp} />
            <Switch label={t('home.hideDomestic')} checked={hideDomestic} onChange={setHideDomestic} />
            <Switch label={t('home.hideIntl')} checked={hideIntl} onChange={setHideIntl} />
            <Switch label={t('home.showMap')} checked={showMap} onChange={setShowMap} />
          </div>
        </div>
        {showInfo && (
          <div className="mt-3 space-y-1 border-t border-gray-100 pt-3 text-xs leading-relaxed text-gray-500">
            <p>{t('home.info1')}</p>
            <p>{t('home.info2')}</p>
            <p>{t('home.info3')}</p>
          </div>
        )}
      </Card>

      <Card className="mt-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {PING_TARGETS.map((p) => (
            <PingCell key={p.url} {...p} round={round} />
          ))}
        </div>
        <div className="flex justify-end border-t border-gray-100 px-4 py-2">
          <button type="button" className="text-xs text-gray-500 hover:text-gray-900" onClick={() => setRound((r) => r + 1)}>
            {t('common.rerun')}
          </button>
        </div>
      </Card>

      <CliCard />
    </>
  )
}
