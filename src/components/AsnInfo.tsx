import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n'
import { useAsync } from '../lib/hooks'
import {
  TIER1,
  asOverview,
  asPaths,
  buildTopology,
  networkInfo,
  prefixHistory,
  prefixInfo,
  shortHolder,
  type Topology,
} from '../lib/ripe'
import { ErrorText, Skeleton, cx } from './ui'

const ripeLink = (res: string) => `https://stat.ripe.net/${encodeURIComponent(res)}`

/** Lazily resolves AS holder names; Tier 1 names are known up front */
function useAsNames(asns: string[]): Record<string, string | undefined> {
  const [names, setNames] = useState<Record<string, string | undefined>>({})
  const key = asns.join(',')
  useEffect(() => {
    let live = true
    for (const a of key ? key.split(',') : [])
      asOverview(a).then(
        (o) => live && setNames((n) => ({ ...n, [a]: shortHolder(o.holder) })),
        () => {},
      )
    return () => {
      live = false
    }
  }, [key])
  return Object.fromEntries(asns.map((a) => [a, names[a] ?? TIER1[a]]))
}

function AsLink({ asn, className }: { asn: string; className?: string }) {
  return (
    <a href={ripeLink(`AS${asn}`)} target="_blank" rel="noreferrer noopener" className={cx('font-mono underline decoration-gray-300 underline-offset-2 hover:decoration-gray-500', className)}>
      AS{asn}
    </a>
  )
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className="mt-0.5 text-sm break-words">{children}</dd>
    </div>
  )
}

function Overview({ prefix, asns }: { prefix: string; asns: string[] }) {
  const { t } = useI18n()
  const names = useAsNames(asns)
  const { data, loading } = useAsync((s) => prefixInfo(prefix, s), [prefix])
  const sk = <Skeleton w="7rem" />
  return (
    <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <Item label={t('asn.origin')}>
        {asns.map((a) => (
          <div key={a}>
            <AsLink asn={a} /> <span className="text-gray-600">{names[a] ?? ''}</span>
          </div>
        ))}
      </Item>
      <Item label={t('asn.prefix')}>
        <a href={ripeLink(prefix)} target="_blank" rel="noreferrer noopener" className="font-mono underline decoration-gray-300 underline-offset-2 hover:decoration-gray-500">
          {prefix}
        </a>
      </Item>
      <Item label={t('asn.registry')}>{loading ? sk : data?.registry || '—'}</Item>
      <Item label={t('asn.visibility')}>
        {loading ? sk : data?.peers ? (
          <>
            {t('asn.visibilityValue', { seen: data.visible ?? 0, total: data.peers })}
            <span className="text-gray-500"> ({(((data.visible ?? 0) / data.peers) * 100).toFixed(1)}%)</span>
          </>
        ) : '—'}
      </Item>
      <Item label={t('asn.firstSeen')}>
        {loading ? sk : data?.firstSeen ? t('asn.firstSeenValue', { date: data.firstSeen.time.slice(0, 10), asn: data.firstSeen.origin }) : '—'}
      </Item>
    </dl>
  )
}

const NODE_W = 150
const NODE_H = 44
const COL_GAP = 64
const ROW_GAP = 10
const PER_COL = 7

/** Columns sorted by weight; beyond PER_COL the lightest nodes fold into one "+N" node so big ISPs stay compact */
function layoutColumns(topo: Topology) {
  const m = new Map<number, Topology['nodes']>()
  for (const n of topo.nodes) m.set(n.col, [...(m.get(n.col) ?? []), n])
  const rep = new Map<string, string>()
  const folded = new Map<string, string[]>()
  const cols = [...m]
    .sort((a, b) => a[0] - b[0])
    .map(([col, list]) => {
      list.sort((a, b) => b.weight - a.weight)
      if (list.length <= PER_COL) return list
      const keep = list.slice(0, PER_COL - 1)
      const rest = list.slice(PER_COL - 1)
      const id = `more-${col}`
      rest.forEach((n) => rep.set(n.asn, id))
      folded.set(id, rest.map((n) => n.asn))
      return [...keep, { asn: id, col, weight: rest.reduce((s, n) => s + n.weight, 0), tier1: rest.every((n) => n.tier1) }]
    })
  const edgeW = new Map<string, number>()
  for (const e of topo.edges) {
    const k = `${rep.get(e.from) ?? e.from}>${rep.get(e.to) ?? e.to}`
    edgeW.set(k, (edgeW.get(k) ?? 0) + e.weight)
  }
  const edges = [...edgeW].map(([k, weight]) => {
    const [from, to] = k.split('>')
    return { from, to, weight }
  })
  return { cols, edges, folded }
}

function TopologyGraph({ topo }: { topo: Topology }) {
  const { t } = useI18n()
  const names = useAsNames(useMemo(() => topo.nodes.map((n) => n.asn), [topo]))
  const { cols, edges, folded } = useMemo(() => layoutColumns(topo), [topo])
  const rows = Math.max(...cols.map((c) => c.length))
  const W = cols.length * NODE_W + (cols.length - 1) * COL_GAP
  const H = rows * NODE_H + (rows - 1) * ROW_GAP
  const pos = new Map<string, { x: number; y: number }>()
  cols.forEach((list, ci) => {
    const top = (H - (list.length * NODE_H + (list.length - 1) * ROW_GAP)) / 2
    list.forEach((n, ri) => pos.set(n.asn, { x: ci * (NODE_W + COL_GAP), y: top + ri * (NODE_H + ROW_GAP) }))
  })
  const maxW = Math.max(1, ...edges.map((e) => e.weight))
  const origin = topo.nodes.find((n) => n.col === 0)?.asn

  return (
    <div className="overflow-x-auto">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="mx-auto block max-w-none" role="img" aria-label={t('asn.topo')}>
        {edges.map((e) => {
          const a = pos.get(e.from)
          const b = pos.get(e.to)
          if (!a || !b) return null
          const x1 = a.x + NODE_W
          const y1 = a.y + NODE_H / 2
          const x2 = b.x
          const y2 = b.y + NODE_H / 2
          const dx = Math.max(24, (x2 - x1) / 2)
          return (
            <path
              key={`${e.from}>${e.to}`}
              d={`M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`}
              fill="none"
              stroke="#cbd5e1"
              strokeOpacity={0.85}
              strokeWidth={1 + (5 * e.weight) / maxW}
            >
              <title>{folded.has(e.to) ? `AS${e.from} → ${t('asn.more', { n: folded.get(e.to)!.length })}: ${e.weight}` : t('asn.edge', { from: e.from, to: e.to, n: e.weight })}</title>
            </path>
          )
        })}
        {cols.flat().map((n) => {
          const p = pos.get(n.asn)!
          const more = folded.get(n.asn)
          if (more)
            return (
              <g key={n.asn}>
                <title>{more.map((a) => `AS${a} ${names[a] ?? ''}`).join('\n')}</title>
                <rect x={p.x + 0.5} y={p.y + 0.5} width={NODE_W - 1} height={NODE_H - 1} rx={8} fill={n.tier1 ? '#fffbeb' : '#ffffff'} stroke={n.tier1 ? '#f59e0b' : '#d1d5db'} strokeDasharray="4 3" />
                <text x={p.x + 10} y={p.y + 18} fontSize={12} fontWeight={600} fill="#111827">
                  {t('asn.more', { n: more.length })}
                </text>
                <text x={p.x + 10} y={p.y + 34} fontSize={11} fill="#6b7280" fontFamily="ui-monospace, monospace">
                  {more.slice(0, 3).map((a) => `AS${a}`).join(' ')}
                  {more.length > 3 ? ' …' : ''}
                </text>
              </g>
            )
          const kind = n.asn === origin ? 'origin' : n.tier1 ? 'tier1' : 'transit'
          const fill = { origin: '#eff6ff', tier1: '#fffbeb', transit: '#ffffff' }[kind]
          const stroke = { origin: '#3b82f6', tier1: '#f59e0b', transit: '#d1d5db' }[kind]
          const name = names[n.asn] ?? ''
          return (
            <a key={n.asn} href={ripeLink(`AS${n.asn}`)} target="_blank" rel="noreferrer noopener">
              <title>{`AS${n.asn} ${name}`}</title>
              <clipPath id={`asn-clip-${n.asn}`}>
                <rect x={p.x + 8} y={p.y} width={NODE_W - 16} height={NODE_H} />
              </clipPath>
              <rect x={p.x + 0.5} y={p.y + 0.5} width={NODE_W - 1} height={NODE_H - 1} rx={8} fill={fill} stroke={stroke} />
              <text x={p.x + 10} y={p.y + 18} fontSize={12} fontWeight={600} fill="#111827" fontFamily="ui-monospace, monospace">
                AS{n.asn}
              </text>
              <text x={p.x + 10} y={p.y + 34} fontSize={11} fill="#6b7280" clipPath={`url(#asn-clip-${n.asn})`}>
                {name.length > 21 ? `${name.slice(0, 20)}…` : name}
              </text>
            </a>
          )
        })}
      </svg>
    </div>
  )
}

function Upstream({ prefix, origin }: { prefix: string; origin: string }) {
  const { t } = useI18n()
  const { data, error, loading, retry } = useAsync((s) => asPaths(prefix, s), [prefix])
  const topo = useMemo(() => (data ? buildTopology(origin, data) : null), [data, origin])

  let body: ReactNode
  if (loading) body = <p className="animate-pulse text-sm text-gray-500">{t('asn.topoLoading')}</p>
  else if (error || !topo)
    body = (
      <p className="text-sm">
        <ErrorText>{t('common.failedWith', { msg: error?.message ?? '' })}</ErrorText>{' '}
        <button type="button" onClick={retry} className="text-xs text-gray-500 underline hover:text-gray-900">{t('common.retry')}</button>
      </p>
    )
  else if (origin in TIER1) body = <p className="text-sm text-gray-600">{t('asn.topoTier1')}</p>
  else if (topo.nodes.length < 2) body = <p className="text-sm text-gray-600">{t('asn.topoEmpty')}</p>
  else
    body = (
      <>
        <p className="mb-4 text-xs leading-relaxed text-gray-500">
          {topo.fallback ? t('asn.topoFallback', { paths: topo.paths }) : t('asn.topoDesc', { used: topo.used, paths: topo.paths })}
        </p>
        <TopologyGraph topo={topo} />
        <div className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-gray-500">
          <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-sm border border-blue-500 bg-blue-50" />{t('asn.legendOrigin')}</span>
          <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-sm border border-gray-300 bg-white" />{t('asn.legendTransit')}</span>
          <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-sm border border-amber-500 bg-amber-50" />{t('asn.legendTier1')}</span>
        </div>
      </>
    )
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold">{t('asn.topo')}</h3>
      {body}
    </section>
  )
}

const HISTORY_ROWS = 8
const TIP_W = 288

/**
 * Hover/focus/tap popup. Positioned with `position: fixed` from the trigger's rect, because the history
 * table sits in an overflow-x container (and sometimes a modal) that would clip an absolutely placed box.
 */
function Tip({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  const ref = useRef<HTMLButtonElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; above: boolean } | null>(null)
  const show = () => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    const left = Math.min(Math.max(8, r.left + r.width / 2 - TIP_W / 2), window.innerWidth - TIP_W - 8)
    const above = r.top > 200
    setPos({ left, top: above ? r.top - 8 : r.bottom + 8, above })
  }
  const hide = () => setPos(null)
  useEffect(() => {
    if (!pos) return
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [pos])
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-label={label}
        aria-expanded={!!pos}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={() => (pos ? hide() : show())}
        className="ml-1 inline-flex size-5 cursor-help items-center justify-center rounded-full align-[-3px] text-amber-600 hover:bg-amber-50"
      >
        <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M12 3 2 21h20L12 3Z" strokeLinejoin="round" />
          <path d="M12 10v5M12 18h.01" strokeLinecap="round" />
        </svg>
      </button>
      {pos && (
        <div
          role="tooltip"
          className="pointer-events-none fixed z-[60] rounded-lg border border-amber-200 bg-white p-3 text-xs leading-relaxed whitespace-normal text-gray-700 shadow-lg"
          style={{ left: pos.left, top: pos.top, width: TIP_W, transform: pos.above ? 'translateY(-100%)' : undefined }}
        >
          <div className="mb-1 font-semibold text-amber-700">{title}</div>
          {children}
        </div>
      )}
    </>
  )
}

function History({ prefix, ip, origins }: { prefix: string; ip: string; origins: string[] }) {
  const { t } = useI18n()
  const { data, error, loading, retry } = useAsync((s) => prefixHistory(prefix, ip, s), [prefix, ip])
  const [all, setAll] = useState(false)
  const rows = data ? (all ? data : data.slice(0, HISTORY_ROWS)) : []
  const th = 'px-3 py-2 text-left font-semibold whitespace-nowrap'
  const tdc = 'px-3 py-2 whitespace-nowrap'
  return (
    <section>
      <h3 className="mb-1 text-sm font-semibold">{t('asn.history')}</h3>
      <p className="mb-3 text-xs leading-relaxed text-gray-500">{t('asn.historyDesc')}</p>
      {loading ? (
        <Skeleton w="100%" h="6rem" />
      ) : error || !data ? (
        <p className="text-sm">
          <ErrorText>{t('common.failedWith', { msg: error?.message ?? '' })}</ErrorText>{' '}
          <button type="button" onClick={retry} className="text-xs text-gray-500 underline hover:text-gray-900">{t('common.retry')}</button>
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-gray-200">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs">
                <tr>
                  <th className={th}>{t('asn.col.origin')}</th>
                  <th className={th}>{t('asn.col.prefix')}</th>
                  <th className={th}>{t('asn.col.period')}</th>
                  <th className={cx(th, 'text-right')}>{t('asn.col.duration')}</th>
                  <th className={cx(th, 'text-right')}>{t('asn.col.peers')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((r) => {
                  // Long tenures are ordinary changes of hands; only short stints by another AS look suspicious
                  const other = !origins.includes(r.origin) && r.days <= 30
                  return (
                    <tr key={`${r.origin}-${r.prefix}`}>
                      <td className={tdc}>
                        <AsLink asn={r.origin} className={other ? 'text-amber-700' : undefined} />
                        {other && (
                          <Tip label={t('asn.warnTitle')} title={t('asn.warnTitle')}>
                            {t(r.current ? 'asn.warnNow' : 'asn.warnPast', {
                              asn: r.origin,
                              prefix: r.prefix,
                              first: r.first,
                              last: r.last,
                              days: r.days,
                              owner: origins.map((a) => `AS${a}`).join(', '),
                            })}
                          </Tip>
                        )}
                      </td>
                      <td className={cx(tdc, 'font-mono text-xs')}>{r.prefix}</td>
                      <td className={cx(tdc, 'text-xs text-gray-600 tabular-nums')}>
                        {r.first} → {r.current ? <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700">{t('asn.current')}</span> : r.last}
                      </td>
                      <td className={cx(tdc, 'text-right text-xs tabular-nums')}>{t('asn.days', { n: r.days })}</td>
                      <td className={cx(tdc, 'text-right text-xs tabular-nums')}>{r.peers}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {data.length > HISTORY_ROWS && (
            <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-xs text-gray-500 hover:text-gray-900">
              {all ? t('asn.showLess') : t('asn.showAll', { n: data.length })}
            </button>
          )}
        </>
      )}
    </section>
  )
}

/** ASN details, upstream topology and announcement history for one IP, all from RIPEstat */
export default function AsnInfo({ ip }: { ip: string }) {
  const { t } = useI18n()
  const { data, error, loading, retry } = useAsync((s) => networkInfo(ip, s), [ip])

  if (loading)
    return (
      <div className="space-y-2">
        <Skeleton w="60%" />
        <Skeleton w="40%" />
      </div>
    )
  if (error || !data)
    return (
      <p className="text-sm">
        <ErrorText>{t('common.failedWith', { msg: error?.message ?? '' })}</ErrorText>{' '}
        <button type="button" onClick={retry} className="text-xs text-gray-500 underline hover:text-gray-900">{t('common.retry')}</button>
      </p>
    )
  if (!data.prefix || !data.asns.length) return <p className="text-sm text-gray-600">{t('asn.notRouted')}</p>

  return (
    <div className="space-y-6">
      <Overview prefix={data.prefix} asns={data.asns} />
      <Upstream prefix={data.prefix} origin={data.asns[0]} />
      <History prefix={data.prefix} ip={ip} origins={data.asns} />
      <p className="text-xs text-gray-400">{t('asn.source')}</p>
    </div>
  )
}
