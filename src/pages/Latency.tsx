import { Fragment, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import PathMap, { type PathStop } from '../components/PathMap'
import { Card, CopyButton, Flag, PageHeader, Skeleton, Table, cx, td } from '../components/ui'
import { useI18n } from '../i18n'
import { useAsync, usePersistentState } from '../lib/hooks'
import { locateHops, placeHops, routeAddresses, type Spot } from '../lib/hopgeo'
import {
  CONTINENTS,
  DNS_TYPES,
  GlobalpingError,
  HTTP_METHODS,
  HTTP_PROTOS,
  MODES,
  PRESETS,
  buildLocations,
  dnsValues,
  estimateProbes,
  fetchQuota,
  formatHttpTarget,
  isGood,
  median,
  normalizeTarget,
  parseHttpTarget,
  runGlobalping,
  timeTone,
  type Continent,
  type DnsType,
  type Hop,
  type HttpMethod,
  type HttpProto,
  type Mode,
  type Preset,
  type Proto,
  type Quota,
  type Row,
} from '../lib/latency'
import { fromIpSbFamily } from '../lib/sources'

const HOSTS = ['cloudflare.com', 'google.com', 'baidu.com', 'github.com']
const EXAMPLES: Record<Mode, string[]> = {
  ping: [...HOSTS, '1.1.1.1', '8.8.8.8'],
  mtr: [...HOSTS, '1.1.1.1', '8.8.8.8'],
  http: [...HOSTS, 'www.wikipedia.org', 'example.com'],
  dns: [...HOSTS, 'www.taobao.com', 'www.netflix.com'],
}
const BUDGETS: Record<Mode, number[]> = { ping: [10, 20, 30, 50], mtr: [1, 3, 5, 10], http: [5, 10, 20, 30], dns: [10, 20, 30, 50] }
const DEFAULT_BUDGET: Record<Mode, number> = { ping: 20, mtr: 3, http: 10, dns: 20 }
const MODE_LABEL: Record<Mode, string> = { ping: 'Ping', mtr: 'MTR', http: 'HTTP', dns: 'DNS' }
/** A full HTTP request includes DNS, TCP and TLS, so its time is judged on a 4x looser scale than a ping */
const TONE_SCALE: Record<Mode, number> = { ping: 1, mtr: 1, http: 4, dns: 1 }
/** Full width of the time bar when every probe is faster than this (ms) */
const BAR_FLOOR: Record<Mode, number> = { ping: 150, mtr: 150, http: 600, dns: 150 }
const NOTE = { ping: 'lat.note', mtr: 'lat.mtr.note', http: 'lat.http.note', dns: 'lat.dns.note' } as const
const HINT = { ping: 'lat.mode.pingHint', mtr: 'lat.mode.mtrHint', http: 'lat.mode.httpHint', dns: 'lat.mode.dnsHint' } as const
const PLACEHOLDER = { ping: 'lat.placeholder', mtr: 'lat.placeholder', http: 'lat.http.placeholder', dns: 'lat.dns.placeholder' } as const
const REACH = { ping: 'lat.sum.reach', mtr: 'lat.sum.reach', http: 'lat.sum.httpOk', dns: 'lat.sum.dnsOk' } as const

const minutesUntil = (at: number) => Math.max(1, Math.ceil((at - Date.now()) / 60000))
// DNS and HTTP timings are whole milliseconds, so a cached answer comes back as 0
const fmt = (n: number | undefined) => (n == null ? '—' : n === 0 ? '<1' : n < 10 ? n.toFixed(1) : String(Math.round(n)))

function Chip({ onClick, active, children }: { onClick: () => void; active?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'rounded-full border px-2.5 py-0.5 font-mono transition-colors',
        active ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:text-gray-900',
      )}
    >
      {children}
    </button>
  )
}

const selectCls = 'rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm outline-none focus:border-blue-500'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex items-center gap-2 text-xs text-gray-500">
      <span className="shrink-0">{label}</span>
      {children}
    </label>
  )
}

function LatencyBar({ row, scale, tone = 1 }: { row: Row; scale: number; tone?: number }) {
  if (row.status !== 'ok' || row.avg == null) return <div className="h-1.5 w-full rounded-full bg-gray-100" />
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
      <div className={cx('h-full rounded-full', timeTone(row.avg, tone))} style={{ width: `${Math.max(3, Math.min(100, (row.avg / scale) * 100))}%` }} />
    </div>
  )
}

const codeCls = (code: number) =>
  code < 300
    ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
    : code < 400
      ? 'bg-sky-50 text-sky-700 ring-sky-200'
      : code < 500
        ? 'bg-amber-50 text-amber-700 ring-amber-200'
        : 'bg-rose-50 text-rose-700 ring-rose-200'

function Badge({ className, children, title }: { className: string; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={cx('inline-flex items-center rounded-full px-2 py-0.5 font-mono text-xs font-medium ring-1 ring-inset', className)}>
      {children}
    </span>
  )
}

const HttpCode = ({ code, name }: { code: number; name?: string }) => (
  <Badge className={codeCls(code)} title={name}>
    {code}
  </Badge>
)

/** How many probes gave each distinct answer: the quickest way to see whether regions disagree */
function Tally({ label, items }: { label: string; items: Array<{ key: string; node: ReactNode; n: number }> }) {
  const { t } = useI18n()
  const [all, setAll] = useState(false)
  if (!items.length) return null
  const sorted = [...items].sort((a, b) => b.n - a.n || a.key.localeCompare(b.key))
  const shown = all ? sorted : sorted.slice(0, 10)
  return (
    <div className="mt-4 border-t border-gray-100 pt-3">
      <div className="mb-2 text-xs text-gray-500">{label}</div>
      <div className="flex flex-wrap items-center gap-2">
        {shown.map(({ key, node, n }) => (
          <span key={key} className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-gray-50 px-2.5 py-1 text-xs ring-1 ring-gray-200 ring-inset">
            <span className="truncate font-mono">{node}</span>
            <span className="shrink-0 text-gray-400">×{n}</span>
          </span>
        ))}
        {sorted.length > shown.length && (
          <button type="button" onClick={() => setAll(true)} className="text-xs text-blue-600 hover:underline">
            {t('asn.more', { n: sorted.length - shown.length })}
          </button>
        )}
      </div>
    </div>
  )
}

/** Count the probes behind each key; a probe counts once per key */
function tally(rows: Row[], keysOf: (r: Row) => string[]): Array<{ key: string; n: number }> {
  const m = new Map<string, number>()
  for (const r of rows) for (const k of new Set(keysOf(r))) m.set(k, (m.get(k) ?? 0) + 1)
  return [...m].map(([key, n]) => ({ key, n }))
}

function Summary({ rows, mode, qtype }: { rows: Row[]; mode: Mode; qtype: DnsType }) {
  const { t, region } = useI18n()
  const ok = rows.filter((r) => r.status === 'ok' && r.avg != null)
  const done = rows.filter((r) => r.status !== 'pending').length
  if (!ok.length) return null
  const good = rows.filter(isGood).length
  const tone = TONE_SCALE[mode]
  const codes = mode === 'http' ? tally(ok, (r) => (r.http ? [String(r.http.code)] : [])) : []
  const ips = mode === 'http' ? tally(ok, (r) => (r.address ? [r.address] : [])) : []
  // DNS: an error code or an empty answer is tallied next to the records, so a region that gets nothing stands out
  const answers =
    mode === 'dns'
      ? tally(ok, (r) => {
          if (!r.dns) return []
          if (r.dns.code !== 'NOERROR') return [r.dns.code]
          const v = dnsValues(r, qtype)
          return v.length ? v : ['']
        })
      : []
  const sorted = [...ok].sort((a, b) => a.avg! - b.avg!)
  const fastest = sorted[0]
  const slowest = sorted[sorted.length - 1]
  const where = (r: Row) => [r.city, region(r.cc)].filter(Boolean).join(', ')
  const byCont = CONTINENTS.map((c) => {
    const xs = ok.filter((r) => r.continent === c).map((r) => r.avg!)
    return { c, n: xs.length, avg: xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined }
  }).filter((x) => x.n)

  const Stat = ({ label, value, sub }: { label: string; value: string; sub?: ReactNode }) => (
    <div className="min-w-0">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-0.5 text-xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="truncate text-xs text-gray-500">{sub}</div>}
    </div>
  )

  return (
    <Card className="mb-4 p-4">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label={t(REACH[mode])} value={`${good} / ${done}`} />
        <Stat label={t('lat.sum.fastest')} value={`${fmt(fastest.avg)} ms`} sub={<><Flag cc={fastest.cc} /> {where(fastest)}</>} />
        <Stat label={t('lat.sum.median')} value={`${fmt(median(ok.map((r) => r.avg!)))} ms`} />
        <Stat label={t('lat.sum.slowest')} value={`${fmt(slowest.avg)} ms`} sub={<><Flag cc={slowest.cc} /> {where(slowest)}</>} />
      </div>
      {byCont.length > 1 && (
        <div className="mt-4 border-t border-gray-100 pt-3">
          <div className="mb-2 text-xs text-gray-500">{t('lat.sum.byContinent')}</div>
          <div className="flex flex-wrap gap-2">
            {byCont.map(({ c, n, avg }) => (
              <span key={c} className="inline-flex items-center gap-1.5 rounded-full bg-gray-50 px-2.5 py-1 text-xs ring-1 ring-gray-200 ring-inset">
                <i className={cx('size-2 rounded-full', timeTone(avg, tone))} />
                {t(`lat.cont.${c}`)}
                <span className="font-semibold tabular-nums">{fmt(avg)} ms</span>
                <span className="text-gray-400">×{n}</span>
              </span>
            ))}
          </div>
        </div>
      )}
      <Tally
        label={t('lat.sum.codes')}
        items={codes.map(({ key, n }) => ({ key, n, node: <span className={cx('rounded px-1', codeCls(Number(key)))}>{key}</span> }))}
      />
      {ips.length > 1 && <Tally label={t('lat.sum.ips')} items={ips.map(({ key, n }) => ({ key, n, node: key }))} />}
      <Tally
        label={t('lat.sum.answers')}
        items={answers.map(({ key, n }) => ({ key, n, node: key || <span className="font-sans text-gray-500">{t('lat.dns.noRecords')}</span> }))}
      />
    </Card>
  )
}

const Chevron = ({ open }: { open: boolean }) => (
  <svg viewBox="0 0 20 20" className={cx('size-4 shrink-0 text-gray-400 transition-transform', open && 'rotate-90')} fill="currentColor" aria-hidden>
    <path d="M7.3 4.3a1 1 0 0 1 1.4 0l5 5a1 1 0 0 1 0 1.4l-5 5a1 1 0 0 1-1.4-1.4L11.6 10 7.3 5.7a1 1 0 0 1 0-1.4Z" />
  </svg>
)

/** The location and network cells every table mode starts with; `open` adds the expand arrow */
function ProbeCells({ row, open }: { row: Row; open?: boolean }) {
  const { region } = useI18n()
  return (
    <>
      <td className={td}>
        <div className="flex items-center gap-2">
          {open != null && (
            <button type="button" aria-expanded={open} aria-label={`${region(row.cc)} ${row.city}`} className="-ml-1 rounded p-0.5 hover:bg-gray-200">
              <Chevron open={open} />
            </button>
          )}
          <div>
            <div className="flex items-center gap-1.5">
              <Flag cc={row.cc} />
              <span>{region(row.cc)}</span>
            </div>
            <div className="text-xs text-gray-400">{row.city}</div>
          </div>
        </div>
      </td>
      <td className={cx(td, 'max-w-60')}>
        <div className="truncate text-xs" title={row.network}>
          {row.network ?? ''}
        </div>
        <div className="font-mono text-xs text-gray-400">{row.asn ? `AS${row.asn}` : ''}</div>
      </td>
    </>
  )
}

function TimeCell({ row, scale, tone }: { row: Row; scale: number; tone: number }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-14 text-right font-mono font-semibold tabular-nums">{fmt(row.avg)}</span>
      <div className="min-w-16 flex-1">
        <LatencyBar row={row} scale={scale} tone={tone} />
      </div>
    </div>
  )
}

function RawCopy({ text }: { text: string }) {
  const { t } = useI18n()
  return (
    <div className="flex items-center justify-end gap-1 text-xs text-gray-500">
      {t('lat.mtr.copyRaw')}
      <CopyButton text={text} />
    </div>
  )
}

const dl = 'grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs'

function HttpDetail({ row }: { row: Row }) {
  const { t, locale } = useI18n()
  const h = row.http
  if (!h) return <p className="text-xs break-words whitespace-normal text-gray-500">{row.error}</p>
  const phases = [
    { label: 'DNS', ms: h.dns, cls: 'bg-sky-400' },
    { label: 'TCP', ms: h.tcp, cls: 'bg-indigo-400' },
    { label: 'TLS', ms: h.tls, cls: 'bg-violet-400' },
    { label: t('lat.http.firstByte'), ms: h.firstByte, cls: 'bg-amber-400' },
    { label: t('lat.http.download'), ms: h.download, cls: 'bg-emerald-400' },
  ].filter((p): p is { label: string; ms: number; cls: string } => p.ms != null)
  const sum = phases.reduce((a, p) => a + p.ms, 0)
  const c = h.cert
  const daysLeft = c?.expiresAt == null ? undefined : Math.floor((c.expiresAt - Date.now()) / 864e5)
  return (
    <div className="space-y-3 whitespace-normal">
      {phases.length > 0 && (
        <div>
          {sum > 0 && (
            <div className="mb-2 flex h-2 max-w-xl overflow-hidden rounded-full bg-gray-100">
              {phases.map((p) => (
                <div key={p.label} className={p.cls} style={{ width: `${(p.ms / sum) * 100}%` }} />
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
            {phases.map((p) => (
              <span key={p.label} className="inline-flex items-center gap-1.5">
                <i className={cx('size-2 rounded-full', p.cls)} />
                {p.label}
                <span className="font-mono font-semibold tabular-nums">{fmt(p.ms)} ms</span>
              </span>
            ))}
          </div>
        </div>
      )}
      {c && (
        <dl className={dl}>
          <dt className="text-gray-500">TLS</dt>
          <dd className="font-mono">{[c.protocol, c.cipher].filter(Boolean).join(' · ')}</dd>
          <dt className="text-gray-500">{t('lat.http.cert')}</dt>
          <dd>
            <span className="font-mono">{c.subject ?? '—'}</span>
            {c.issuer && <span className="text-gray-500"> · {c.issuer}</span>}
            {!c.authorized && <span className="ml-2 text-red-500">{t('lat.http.untrusted')}</span>}
          </dd>
          {c.expiresAt != null && daysLeft != null && (
            <>
              <dt className="text-gray-500">{t('lat.http.expires')}</dt>
              <dd className={cx(daysLeft < 0 ? 'text-red-500' : daysLeft < 15 && 'text-amber-600')}>
                {new Date(c.expiresAt).toLocaleDateString(locale)} · {daysLeft < 0 ? t('lat.http.expired') : t('lat.http.daysLeft', { n: daysLeft })}
              </dd>
            </>
          )}
        </dl>
      )}
      {h.headers && (
        <div>
          <div className="mb-1 flex items-center gap-1 text-xs text-gray-500">
            {t('lat.http.headers')}
            <CopyButton text={h.headers} />
          </div>
          <pre className="max-h-56 overflow-auto rounded-lg bg-white p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap ring-1 ring-gray-200 ring-inset">{h.headers}</pre>
        </div>
      )}
    </div>
  )
}

function DnsDetail({ row }: { row: Row }) {
  const { t } = useI18n()
  const d = row.dns
  if (!d) return <p className="text-xs break-words whitespace-normal text-gray-500">{row.error}</p>
  return (
    <div className="space-y-2 whitespace-normal">
      {d.answers.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="text-xs">
            <tbody className="font-mono">
              {d.answers.map((a, i) => (
                <tr key={i}>
                  <td className="py-0.5 pr-4 align-top text-gray-500">{a.name}</td>
                  <td className="py-0.5 pr-4 align-top text-gray-500 tabular-nums">{a.ttl}</td>
                  <td className="py-0.5 pr-4 align-top text-gray-500">{a.type}</td>
                  <td className="py-0.5 align-top break-all">{a.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-gray-500">{d.code === 'NOERROR' ? t('lat.dns.noRecords') : d.code}</p>
      )}
      {row.raw && <RawCopy text={row.raw} />}
    </div>
  )
}

const lossCls = (loss: number) => (loss >= 50 ? 'text-red-500' : loss > 0 ? 'text-amber-600' : 'text-gray-500')

/** Where the route map put a hop, or why it could not */
function SpotCell({ spot }: { spot: Spot }) {
  const { t, region } = useI18n()
  const km = (n: number) => t('geo.km', { n: Math.round(n).toLocaleString('en-US') })
  if (spot.kind === 'ok') {
    return (
      <>
        <Flag cc={spot.place.cc} />
        {spot.place.city || (spot.place.cc ? region(spot.place.cc) : '')}
      </>
    )
  }
  if (spot.kind === 'far') {
    const where = [spot.place.city, spot.place.cc && region(spot.place.cc)].filter(Boolean).join(', ')
    return (
      <span className="cursor-help text-amber-600 underline decoration-dotted" title={t('lat.map.s.farHint', { place: where, km: km(spot.km), ms: spot.ms, max: km(spot.maxKm) })}>
        {t('lat.map.s.far')}
      </span>
    )
  }
  return <span className="text-gray-400">{spot.kind === 'private' ? t('lat.map.s.private') : t('lat.map.s.unknown')}</span>
}

function HopTable({ hops, spots, active, onActive }: { hops: Hop[]; spots?: Spot[]; active?: number[]; onActive?: (nos: number[]) => void }) {
  const { t } = useI18n()
  const th = 'px-3 py-1.5 font-medium whitespace-nowrap'
  const cell = 'px-3 py-1.5 whitespace-nowrap align-top'
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-gray-100 text-left text-gray-500">
            <th className={cx(th, 'w-8 text-right')}>#</th>
            <th className={th}>{t('lat.mtr.col.host')}</th>
            <th className={th}>ASN</th>
            {spots && <th className={th}>{t('lat.map.col.location')}</th>}
            <th className={cx(th, 'text-right')}>{t('lat.col.loss')}</th>
            <th className={cx(th, 'text-right')}>{t('lat.mtr.col.rcvd')}</th>
            <th className={cx(th, 'text-right')}>{t('lat.mtr.col.avg')}</th>
            <th className={cx(th, 'text-right')}>{t('lat.mtr.col.best')}</th>
            <th className={cx(th, 'text-right')}>{t('lat.mtr.col.worst')}</th>
            <th className={cx(th, 'text-right')}>{t('lat.mtr.col.stdev')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-50 font-mono tabular-nums">
          {hops.map((h, i) => (
            <tr
              key={i}
              className={cx(active?.includes(i + 1) && 'bg-blue-50')}
              onMouseEnter={spots?.[i]?.kind === 'ok' ? () => onActive?.([i + 1]) : undefined}
              onMouseLeave={spots?.[i]?.kind === 'ok' ? () => onActive?.([]) : undefined}
            >
              <td className={cx(cell, 'text-right text-gray-400')}>{i + 1}</td>
              {h.address == null ? (
                <td className={cx(cell, 'text-gray-400')} colSpan={spots ? 9 : 8}>
                  * * * <span className="ml-1 font-sans">{t('lat.mtr.noReply')}</span>
                </td>
              ) : (
                <>
                  <td className={cell}>
                    <div className="max-w-72 truncate" title={h.hostname ?? h.address}>
                      {h.hostname ?? h.address}
                    </div>
                    {h.hostname && <div className="text-gray-400">{h.address}</div>}
                  </td>
                  <td className={cx(cell, 'text-gray-500')}>{h.asns.length ? h.asns.map((a) => `AS${a}`).join(', ') : '—'}</td>
                  {spots && <td className={cx(cell, 'font-sans')}>{spots[i] && <SpotCell spot={spots[i]} />}</td>}
                  <td className={cx(cell, 'text-right', lossCls(h.loss))}>{h.loss}%</td>
                  <td className={cx(cell, 'text-right text-gray-500')}>
                    {h.rcv}/{h.sent}
                  </td>
                  <td className={cx(cell, 'text-right font-semibold')}>{fmt(h.avg)}</td>
                  <td className={cx(cell, 'text-right text-gray-500')}>{fmt(h.min)}</td>
                  <td className={cx(cell, 'text-right text-gray-500')}>{fmt(h.max)}</td>
                  <td className={cx(cell, 'text-right text-gray-500')}>{fmt(h.stDev)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type RouteGeo = { state: 'loading' } | { state: 'done'; spots: Spot[]; failed: boolean }

/**
 * Locate the hops of a finished trace. The lookups go from the visitor's browser straight to the
 * geolocation providers, never through this site, so nobody shares a rate limit.
 */
function useRouteGeo(row: Row, enabled: boolean): RouteGeo | null {
  const hops = row.hops
  const ips = useMemo(() => (enabled && hops ? routeAddresses(hops) : null), [enabled, hops])
  const key = ips?.join(',')
  const [geo, setGeo] = useState<{ key: string; spots: Spot[]; failed: boolean } | null>(null)
  useEffect(() => {
    if (!ips || !hops) return
    const ctrl = new AbortController()
    locateHops(ips, ctrl.signal)
      .then(({ places, failed }) => {
        const origin = row.lat != null && row.lon != null ? { lat: row.lat, lon: row.lon } : undefined
        setGeo({ key: ips.join(','), spots: placeHops(hops, origin, places), failed })
      })
      .catch(() => {
        /* aborted: the map was closed or the trace changed */
      })
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for ips and hops
  }, [key])
  if (key == null) return null
  return geo && geo.key === key ? { state: 'done', spots: geo.spots, failed: geo.failed } : { state: 'loading' }
}

/** The map of one trace, with a line saying how much of the route could be placed */
function RouteMap({ row, hops, geo, active, onActive }: { row: Row; hops: Hop[]; geo: RouteGeo; active: number[]; onActive: (nos: number[]) => void }) {
  const { t, region } = useI18n()
  const [tilesFailed, setTilesFailed] = useState(false)
  const spots = geo.state === 'done' ? geo.spots : null
  const stops = useMemo(() => {
    const out: PathStop[] = []
    let gap = false
    spots?.forEach((s, i) => {
      if (s.kind !== 'ok') {
        gap = true
        return
      }
      const h = hops[i]
      const where = [s.place.city, s.place.cc && region(s.place.cc)].filter(Boolean).join(', ')
      out.push({ no: i + 1, lat: s.place.lat, lon: s.place.lon, label: `${i + 1}. ${h.hostname ?? h.address} · ${where}`, gap, target: i === hops.length - 1 && !!row.reached })
      gap = false
    })
    return out
  }, [spots, hops, region, row.reached])
  const origin = useMemo(
    () => (row.lat != null && row.lon != null ? { lat: row.lat, lon: row.lon, label: `${t('lat.map.probe')} · ${[row.city, region(row.cc)].filter(Boolean).join(', ')}` } : undefined),
    [row.lat, row.lon, row.city, row.cc, region, t],
  )
  const p = 'px-4 py-2.5 text-xs leading-relaxed text-gray-500'

  if (!spots) return <p className={p}>{t('lat.map.locating', { n: routeAddresses(hops).length })}</p>
  const sources = [...new Set(spots.flatMap((s) => (s.kind === 'ok' || s.kind === 'far' ? [s.place.source] : [])))]
  return (
    <>
      {stops.length === 0 ? (
        <p className={p}>{geo.state === 'done' && geo.failed ? t('lat.map.lookupFailed') : t('lat.map.none')}</p>
      ) : (
        <>
          <p className={p}>
            <span className="font-medium text-gray-700">{t('lat.map.summary', { placed: stops.length, total: hops.length })}</span> {t('lat.map.legend')}
          </p>
          {tilesFailed ? <p className={cx(p, 'border-t border-gray-100')}>{t('lat.map.tilesFailed')}</p> : <PathMap origin={origin} stops={stops} active={active} onActive={onActive} onTilesFailed={() => setTilesFailed(true)} />}
        </>
      )}
      {sources.length > 0 && <p className={cx(p, 'border-b border-gray-100')}>{t('lat.map.note', { source: sources.join(', ') })}</p>}
    </>
  )
}

function MtrCard({ row, open, onToggle }: { row: Row; open: boolean; onToggle: () => void }) {
  const { t, region } = useI18n()
  const hops = row.hops ?? []
  const [showMap, setShowMap] = useState(false)
  const [active, setActive] = useState<number[]>([])
  const mapOn = showMap && open && row.status !== 'pending' && hops.length > 0
  const geo = useRouteGeo(row, mapOn)
  return (
    <Card className="overflow-hidden">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-gray-50">
        <svg viewBox="0 0 20 20" className={cx('size-4 shrink-0 text-gray-400 transition-transform', open && 'rotate-90')} fill="currentColor">
          <path d="M7.3 4.3a1 1 0 0 1 1.4 0l5 5a1 1 0 0 1 0 1.4l-5 5a1 1 0 0 1-1.4-1.4L11.6 10 7.3 5.7a1 1 0 0 1 0-1.4Z" />
        </svg>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-sm">
            <Flag cc={row.cc} />
            <span className="font-medium">{region(row.cc)}</span>
            <span className="truncate text-gray-500">{row.city}</span>
          </div>
          <div className="truncate text-xs text-gray-400">
            {row.network}
            {row.asn ? ` · AS${row.asn}` : ''}
          </div>
        </div>
        <div className="shrink-0 text-right">
          {row.status === 'pending' ? (
            <span className="text-xs text-gray-400">{hops.length ? t('lat.mtr.tracingN', { n: hops.length }) : t('lat.mtr.tracing')}</span>
          ) : row.status === 'ok' ? (
            <div className="flex items-center justify-end gap-1.5">
              <i className={cx('size-2 rounded-full', timeTone(row.avg))} />
              <span className="font-mono text-sm font-semibold tabular-nums">{fmt(row.avg)} ms</span>
            </div>
          ) : (
            <span className="text-xs text-red-500" title={row.error}>
              {hops.length ? t('lat.mtr.notReached') : t('lat.failed')}
            </span>
          )}
          {row.status !== 'pending' && hops.length > 0 && (
            <div className="text-xs text-gray-400">
              {t('lat.mtr.hops', { n: hops.length })}
              {row.status === 'ok' && (row.loss ?? 0) > 0 && <span className="text-red-500"> · {row.loss}%</span>}
            </div>
          )}
        </div>
      </button>
      {open && (
        <div className="border-t border-gray-100">
          {mapOn && geo && <RouteMap row={row} hops={hops} geo={geo} active={active} onActive={setActive} />}
          {hops.length ? (
            <HopTable hops={hops} spots={mapOn && geo?.state === 'done' ? geo.spots : undefined} active={active} onActive={setActive} />
          ) : row.status === 'pending' ? (
            <div className="px-4 py-3">
              <Skeleton w="60%" />
            </div>
          ) : (
            <p className="px-4 py-3 text-xs text-gray-500">{row.error}</p>
          )}
          {row.status !== 'pending' && (hops.length > 0 || row.raw) && (
            <div className="flex items-center justify-between gap-3 border-t border-gray-50 px-3 py-1.5">
              {hops.length > 0 ? (
                <button type="button" aria-pressed={showMap} onClick={() => setShowMap((v) => !v)} className="flex items-center gap-1.5 rounded px-1 py-0.5 text-xs text-gray-600 hover:bg-gray-100 hover:text-gray-900">
                  <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" aria-hidden>
                    <path d="m9 4-6 2.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5L9 4ZM9 4v13.5M15 6.5V20" />
                  </svg>
                  {t(showMap ? 'lat.map.hide' : 'lat.map.show')}
                </button>
              ) : (
                <span />
              )}
              {row.raw && <RawCopy text={row.raw} />}
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

export default function Latency() {
  const { t, region } = useI18n()
  const [params, setParams] = useSearchParams()
  const preset = (PRESETS.includes(params.get('preset') as Preset) ? params.get('preset') : 'world') as Preset
  const mode: Mode = MODES.includes(params.get('mode') as Mode) ? (params.get('mode') as Mode) : 'ping'
  const rawTarget = params.get('target') ?? ''
  // HTTP keeps the port, path and query of what was typed; the other modes only want the host
  const httpTarget = useMemo(() => (mode === 'http' ? parseHttpTarget(rawTarget) : null), [mode, rawTarget])
  const target = mode === 'http' ? (httpTarget ? formatHttpTarget(httpTarget) : '') : normalizeTarget(rawTarget)
  const method: HttpMethod = HTTP_METHODS.find((m) => m === params.get('method')?.toUpperCase()) ?? 'HEAD'
  const hpParam: HttpProto = HTTP_PROTOS.find((p) => p === params.get('hp')?.toUpperCase()) ?? 'HTTPS'
  // a scheme in a shared link wins over the protocol setting when the two disagree
  const httpProto: HttpProto = httpTarget?.scheme === 'http' ? 'HTTP' : httpTarget?.scheme === 'https' && hpParam === 'HTTP' ? 'HTTPS' : hpParam
  const qtype: DnsType = DNS_TYPES.find((q) => q === params.get('type')?.toUpperCase()) ?? 'A'
  const resolver = params.get('resolver') ?? ''
  const budget = BUDGETS[mode].includes(Number(params.get('n'))) ? Number(params.get('n')) : DEFAULT_BUDGET[mode]
  const proto: Proto = params.get('proto') === 'tcp' ? 'tcp' : 'icmp'
  const port = Number(params.get('port')) || 443
  const custom = params.get('loc') ?? ''

  const [input, setInput] = useState(params.get('target') ?? '')
  const [customInput, setCustomInput] = useState(custom)
  const [portInput, setPortInput] = useState(String(port))
  const [resolverInput, setResolverInput] = useState(resolver)
  const [invalid, setInvalid] = useState(false)
  const [token, setToken] = usePersistentState('globalping-token', '')
  const [rows, setRows] = useState<Row[]>([])
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [quota, setQuota] = useState<Quota | undefined>()
  const [sort, setSort] = useState<'latency' | 'location'>('latency')
  const [nonce, setNonce] = useState(0)
  // rows the user flipped away from their default: MTR cards start open when there are at most 3 probes,
  // HTTP and DNS details start closed
  const [flipped, setFlipped] = useState<Set<string>>(new Set())
  const my4 = useAsync((s) => fromIpSbFamily(4, s), [])

  useEffect(() => setInput(params.get('target') ?? ''), [params])

  // current quota, refreshed whenever the token changes
  useEffect(() => {
    const ctrl = new AbortController()
    fetchQuota(token || undefined, ctrl.signal).then((q) => q && setQuota(q), () => {})
    return () => ctrl.abort()
  }, [token])

  const locations = useMemo(() => buildLocations(preset, budget, custom), [preset, budget, custom])
  const estimate = estimateProbes(locations)

  const update = (patch: Record<string, string | null>, run = false) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v == null || v === '') next.delete(k)
      else next.set(k, v)
    }
    setParams(next)
    if (run) setNonce((n) => n + 1)
  }

  const go = (raw: string) => {
    const loc = preset === 'custom' ? customInput.trim() : null
    if (mode === 'http') {
      const h = parseHttpTarget(raw)
      setInvalid(!h)
      if (!h) return
      const tg = formatHttpTarget(h)
      setInput(tg)
      // a typed scheme decides between plain HTTP and TLS; HTTPS vs HTTP/2 stays as selected
      const hp: Record<string, string | null> = h.scheme === 'http' ? { hp: 'http' } : h.scheme === 'https' && httpProto === 'HTTP' ? { hp: null } : {}
      update({ target: tg, loc, ...hp }, true)
      return
    }
    const tg = normalizeTarget(raw)
    setInvalid(!tg)
    if (!tg) return
    setInput(tg)
    if (mode === 'dns') {
      update({ target: tg, loc, resolver: resolverInput.trim() || null }, true)
      return
    }
    const p = Number(portInput)
    update({ target: tg, loc, port: proto === 'tcp' && p > 0 && p < 65536 && p !== 443 ? String(p) : null }, true)
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    go(input)
  }

  useEffect(() => {
    if (!target) return
    const ctrl = new AbortController()
    const signal = ctrl.signal
    setRows([])
    setFlipped(new Set())
    setError(null)
    setRunning(true)

    const describe = (e: unknown) => {
      if (!(e instanceof GlobalpingError)) return t('lat.err.generic', { msg: e instanceof Error ? e.message : String(e) })
      if (e.status === 429) return t('lat.err.rateLimited', { min: minutesUntil(e.resetAt ?? Date.now() + 3600e3) })
      if (e.type === 'no_probes_found') return t('lat.err.noProbes')
      if (e.type === 'validation_error') return t('lat.err.invalid', { msg: e.message })
      return t('lat.err.generic', { msg: e.message })
    }

    runGlobalping({
      mode,
      target: httpTarget ? httpTarget.host : target,
      proto,
      port,
      http: httpTarget ? { method, protocol: httpProto, port: httpTarget.port, path: httpTarget.path, query: httpTarget.query } : undefined,
      dns: { type: qtype, resolver: resolver || undefined },
      locations,
      token: token || undefined,
      signal,
      onRows: setRows,
      onQuota: setQuota,
    })
      .catch((e) => !signal.aborted && setError(describe(e)))
      .finally(() => !signal.aborted && setRunning(false))
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, nonce, mode])

  const done = rows.filter((r) => r.status !== 'pending').length
  const shown = useMemo(() => {
    const rank = (r: Row) => (r.status === 'ok' ? 0 : r.status === 'pending' ? 1 : 2)
    return [...rows].sort((a, b) =>
      sort === 'latency'
        ? rank(a) - rank(b) || (a.avg ?? 0) - (b.avg ?? 0)
        : CONTINENTS.indexOf(a.continent as Continent) - CONTINENTS.indexOf(b.continent as Continent) ||
          region(a.cc).localeCompare(region(b.cc)) ||
          a.city.localeCompare(b.city),
    )
  }, [rows, sort, region])
  const scale = Math.max(BAR_FLOOR[mode], ...rows.map((r) => r.avg ?? 0))
  const tone = TONE_SCALE[mode]
  const lowQuota = quota != null && quota.remaining < estimate
  const defaultOpen = mode === 'mtr' && rows.length <= 3
  const isOpen = (key: string) => defaultOpen !== flipped.has(key)
  const allOpen = rows.length > 0 && rows.every((r) => isOpen(r.key))
  const toggle = (key: string) =>
    setFlipped((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const setAll = (open: boolean) => setFlipped(open === defaultOpen ? new Set() : new Set(rows.map((r) => r.key)))

  return (
    <>
      <PageHeader title={t('nav.latency.title')}>{t('lat.desc')}</PageHeader>

      <Card className="mb-4 p-4">
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <div role="tablist" className="inline-flex rounded-lg bg-gray-100 p-0.5 text-sm">
            {MODES.map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => mode !== m && update({ mode: m === 'ping' ? null : m, n: null })}
                className={cx('rounded-md px-3 py-1 font-medium', mode === m ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500 hover:text-gray-900')}
              >
                {MODE_LABEL[m]}
              </button>
            ))}
          </div>
          <span className="text-xs text-gray-500">{t(HINT[mode])}</span>
        </div>
        <form onSubmit={onSubmit} className="flex flex-wrap gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t(PLACEHOLDER[mode])}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="min-w-0 flex-1 basis-60 rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-sm outline-none focus:border-blue-500"
          />
          <button type="submit" disabled={!input.trim() || running} className="shrink-0 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            {running ? t('lat.running') : t('lat.submit')}
          </button>
        </form>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Field label={t('lat.preset')}>
            <select value={preset} onChange={(e) => update({ preset: e.target.value === 'world' ? null : e.target.value })} className={selectCls}>
              {PRESETS.map((p) => (
                <option key={p} value={p}>
                  {t(`lat.preset.${p}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('lat.probes')}>
            <select value={budget} onChange={(e) => update({ n: Number(e.target.value) === DEFAULT_BUDGET[mode] ? null : e.target.value })} className={selectCls}>
              {BUDGETS[mode].map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </Field>
          {mode === 'http' && (
            <>
              <Field label={t('lat.http.method')}>
                <select value={method} onChange={(e) => update({ method: e.target.value === 'HEAD' ? null : e.target.value })} className={selectCls}>
                  {HTTP_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('lat.proto')}>
                <select value={httpProto} onChange={(e) => update({ hp: e.target.value === 'HTTPS' ? null : e.target.value.toLowerCase(), ...(httpTarget?.scheme ? { target } : {}) })} className={selectCls}>
                  <option value="HTTPS">HTTPS</option>
                  <option value="HTTP">HTTP</option>
                  <option value="HTTP2">HTTP/2</option>
                </select>
              </Field>
            </>
          )}
          {mode === 'dns' && (
            <>
              <Field label={t('lat.dns.type')}>
                <select value={qtype} onChange={(e) => update({ type: e.target.value === 'A' ? null : e.target.value })} className={selectCls}>
                  {DNS_TYPES.map((q) => (
                    <option key={q} value={q}>
                      {q}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('lat.dns.resolver')}>
                <input
                  value={resolverInput}
                  onChange={(e) => setResolverInput(e.target.value)}
                  onBlur={() => update({ resolver: resolverInput.trim() || null })}
                  placeholder={t('lat.dns.resolverPlaceholder')}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  className={cx(selectCls, 'w-44 font-mono')}
                />
              </Field>
            </>
          )}
          {(mode === 'ping' || mode === 'mtr') && (
            <Field label={t('lat.proto')}>
              <select value={proto} onChange={(e) => update({ proto: e.target.value === 'tcp' ? 'tcp' : null })} className={selectCls}>
                <option value="icmp">ICMP</option>
                <option value="tcp">TCP</option>
              </select>
            </Field>
          )}
          {(mode === 'ping' || mode === 'mtr') && proto === 'tcp' && (
            <Field label={t('lat.port')}>
              <input
                value={portInput}
                onChange={(e) => setPortInput(e.target.value.replace(/\D/g, '').slice(0, 5))}
                inputMode="numeric"
                className={cx(selectCls, 'w-20 font-mono')}
              />
            </Field>
          )}
          <span className="text-xs text-gray-400">{t('lat.estimate', { n: estimate })}</span>
        </div>

        {preset === 'custom' && (
          <input
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            onBlur={() => update({ loc: customInput.trim() || null })}
            placeholder={t('lat.customPlaceholder')}
            className="mt-2 w-full rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-blue-500"
          />
        )}

        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
          {my4.data && (mode === 'ping' || mode === 'mtr') && (
            <>
              <span className="mr-0.5">{t('calc.myIps')}</span>
              <Chip onClick={() => go(my4.data!.ip)} active={target === my4.data.ip}>
                {my4.data.ip}
              </Chip>
            </>
          )}
          <span className="mr-0.5 ml-1">{t('calc.examples')}</span>
          {EXAMPLES[mode].map((ex) => (
            <Chip key={ex} onClick={() => go(ex)} active={target === ex}>
              {ex}
            </Chip>
          ))}
        </div>
        {invalid && <p className="mt-2 text-sm text-red-500">{t('lat.invalidInput')}</p>}

        <div className="mt-3 border-t border-gray-100 pt-3 text-xs text-gray-500">
          {quota && (
            <p className={cx(lowQuota && 'text-amber-600')}>
              {t('lat.quota', { remaining: quota.remaining, limit: quota.limit, min: minutesUntil(quota.resetAt) })}
              {lowQuota && ` · ${t('lat.quotaLow')}`}
            </p>
          )}
          <details className="mt-1">
            <summary className="cursor-pointer select-none hover:text-gray-900">{t('lat.token')}</summary>
            <p className="mt-2 leading-relaxed">
              {t('lat.tokenHelp')}{' '}
              <a href="https://dash.globalping.io/" target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">
                {t('lat.tokenGet')}
              </a>
            </p>
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value.trim())}
              placeholder={t('lat.tokenPlaceholder')}
              autoComplete="off"
              className="mt-2 w-full max-w-sm rounded-lg border border-gray-200 bg-white px-3 py-1.5 font-mono text-sm outline-none focus:border-blue-500"
            />
          </details>
        </div>
      </Card>

      {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {target && (rows.length > 0 || running) && (
        <>
          <Summary rows={rows} mode={mode} qtype={qtype} />
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
            <span>
              {rows.length ? t('lat.progress', { done, total: rows.length }) : t('lat.running')}
            </span>
            <span className="flex items-center gap-2">
              {(['latency', 'location'] as const).map((s) => (
                <button key={s} type="button" onClick={() => setSort(s)} className={cx('hover:text-gray-900', sort === s && 'font-semibold text-gray-900')}>
                  {t(`lat.sort.${s}`)}
                </button>
              ))}
              {mode === 'mtr' && rows.length > 0 && (
                <button type="button" onClick={() => setAll(!allOpen)} className="ml-2 hover:text-gray-900">
                  {t(allOpen ? 'lat.mtr.collapseAll' : 'lat.mtr.expandAll')}
                </button>
              )}
              {!running && (
                <button type="button" onClick={() => setNonce((n) => n + 1)} className="ml-2 hover:text-gray-900">
                  {t('common.rerun')}
                </button>
              )}
            </span>
          </div>
          {mode === 'mtr' ? (
            <div className="space-y-2">
              {rows.length === 0 &&
                Array.from({ length: Math.min(estimate, 5) }, (_, i) => (
                  <Card key={i} className="px-4 py-3">
                    <Skeleton w="40%" />
                  </Card>
                ))}
              {shown.map((r) => (
                <MtrCard key={r.key} row={r} open={isOpen(r.key)} onToggle={() => toggle(r.key)} />
              ))}
            </div>
          ) : mode === 'http' || mode === 'dns' ? (
            <Table
              head={
                mode === 'http'
                  ? [
                      { label: t('lat.col.location'), minW: 200 },
                      { label: t('lat.col.network'), minW: 160 },
                      { label: t('lat.col.status') },
                      { label: t('lat.col.time'), minW: 180 },
                      { label: t('lat.col.ip') },
                    ]
                  : [
                      { label: t('lat.col.location'), minW: 200 },
                      { label: t('lat.col.network'), minW: 160 },
                      { label: t('lat.col.answers'), minW: 200 },
                      { label: t('lat.dns.resolver') },
                      { label: t('lat.col.queryTime'), minW: 160 },
                    ]
              }
            >
              {rows.length === 0 &&
                Array.from({ length: Math.min(estimate, 8) }, (_, i) => (
                  <tr key={i}>
                    <td className={td} colSpan={5}>
                      <Skeleton w="60%" />
                    </td>
                  </tr>
                ))}
              {shown.map((r) => {
                const open = r.status !== 'pending' && isOpen(r.key)
                const values = dnsValues(r, qtype)
                const failed = (
                  <span className="font-sans text-xs text-red-500" title={r.error}>
                    {t('common.failed')}
                  </span>
                )
                return (
                  <Fragment key={r.key}>
                    <tr onClick={r.status === 'pending' ? undefined : () => toggle(r.key)} className={cx(r.status !== 'pending' && 'cursor-pointer hover:bg-gray-50')}>
                      <ProbeCells row={r} open={r.status === 'pending' ? undefined : open} />
                      {r.status === 'pending' ? (
                        <td className={td} colSpan={3}>
                          <Skeleton w="8rem" />
                        </td>
                      ) : mode === 'http' ? (
                        <>
                          <td className={td}>{r.http ? <HttpCode code={r.http.code} name={r.http.codeName} /> : failed}</td>
                          <td className={td}>{r.http && <TimeCell row={r} scale={scale} tone={tone} />}</td>
                          <td className={cx(td, 'font-mono text-xs')}>{r.address ?? ''}</td>
                        </>
                      ) : (
                        <>
                          <td className={cx(td, 'font-mono text-xs')}>
                            {!r.dns ? (
                              failed
                            ) : r.dns.code !== 'NOERROR' ? (
                              <Badge className="bg-amber-50 text-amber-700 ring-amber-200">{r.dns.code}</Badge>
                            ) : values.length === 0 ? (
                              <span className="font-sans text-gray-500">{t('lat.dns.noRecords')}</span>
                            ) : (
                              <>
                                {values.slice(0, 3).map((v, i) => (
                                  <div key={i} className="max-w-80 truncate" title={v}>
                                    {v}
                                  </div>
                                ))}
                                {values.length > 3 && <div className="font-sans text-gray-400">{t('asn.more', { n: values.length - 3 })}</div>}
                              </>
                            )}
                          </td>
                          <td className={cx(td, 'text-xs')}>
                            {r.dns && (r.dns.resolver ? <span className="font-mono">{r.dns.resolver}</span> : <span className="text-gray-500">{t('lat.dns.local')}</span>)}
                          </td>
                          <td className={td}>{r.dns && <TimeCell row={r} scale={scale} tone={tone} />}</td>
                        </>
                      )}
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={5} className="bg-gray-50/70 px-4 py-3">
                          {mode === 'http' ? <HttpDetail row={r} /> : <DnsDetail row={r} />}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </Table>
          ) : (
            <Table
              head={[
                { label: t('lat.col.location'), minW: 180 },
                { label: t('lat.col.network'), minW: 160 },
                { label: t('lat.col.latency'), minW: 220 },
                { label: t('lat.col.loss') },
              ]}
            >
              {rows.length === 0 &&
                Array.from({ length: Math.min(estimate, 8) }, (_, i) => (
                  <tr key={i}>
                    <td className={td} colSpan={4}>
                      <Skeleton w="60%" />
                    </td>
                  </tr>
                ))}
              {shown.map((r) => (
                <tr key={r.key}>
                  <ProbeCells row={r} />
                  <td className={td}>
                    {r.status === 'pending' ? (
                      <Skeleton w="8rem" />
                    ) : r.status === 'failed' ? (
                      <span className="text-xs text-red-500" title={r.error}>
                        {t('lat.failed')}
                      </span>
                    ) : (
                      <div className="flex items-center gap-3">
                        <span className="w-14 text-right font-mono font-semibold tabular-nums">{fmt(r.avg)}</span>
                        <div className="min-w-16 flex-1">
                          <LatencyBar row={r} scale={scale} />
                        </div>
                        <span className="font-mono text-xs text-gray-400 tabular-nums" title={r.address ? t('lat.resolved', { ip: r.address }) : undefined}>
                          {fmt(r.min)} / {fmt(r.max)}
                        </span>
                      </div>
                    )}
                  </td>
                  <td className={cx(td, 'font-mono text-xs tabular-nums', (r.loss ?? 0) > 0 && 'text-red-500')}>{r.loss == null ? '' : `${r.loss}%`}</td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}

      <p className="mt-4 text-xs leading-relaxed text-gray-500">{t(NOTE[mode])}</p>
    </>
  )
}
