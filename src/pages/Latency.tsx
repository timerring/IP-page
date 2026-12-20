import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Card, CopyButton, Flag, PageHeader, Skeleton, Table, cx, td } from '../components/ui'
import { useI18n } from '../i18n'
import { useAsync, usePersistentState } from '../lib/hooks'
import {
  CONTINENTS,
  GlobalpingError,
  PRESETS,
  buildLocations,
  estimateProbes,
  fetchQuota,
  latencyTone,
  median,
  normalizeTarget,
  runGlobalping,
  type Continent,
  type Hop,
  type Mode,
  type Preset,
  type Proto,
  type Quota,
  type Row,
} from '../lib/latency'
import { fromIpSbFamily } from '../lib/sources'

const EXAMPLES = ['cloudflare.com', 'google.com', 'baidu.com', 'github.com', '1.1.1.1', '8.8.8.8']
const BUDGETS: Record<Mode, number[]> = { ping: [10, 20, 30, 50], mtr: [1, 3, 5, 10] }
const DEFAULT_BUDGET: Record<Mode, number> = { ping: 20, mtr: 3 }

const minutesUntil = (at: number) => Math.max(1, Math.ceil((at - Date.now()) / 60000))
const fmt = (n: number | undefined) => (n == null ? '—' : n < 10 ? n.toFixed(1) : String(Math.round(n)))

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

function LatencyBar({ row, scale }: { row: Row; scale: number }) {
  if (row.status !== 'ok' || row.avg == null) return <div className="h-1.5 w-full rounded-full bg-gray-100" />
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
      <div className={cx('h-full rounded-full', latencyTone(row.avg))} style={{ width: `${Math.max(3, Math.min(100, (row.avg / scale) * 100))}%` }} />
    </div>
  )
}

function Summary({ rows }: { rows: Row[] }) {
  const { t, region } = useI18n()
  const ok = rows.filter((r) => r.status === 'ok' && r.avg != null)
  const done = rows.filter((r) => r.status !== 'pending').length
  if (!ok.length) return null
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
        <Stat label={t('lat.sum.reach')} value={`${ok.length} / ${done}`} />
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
                <i className={cx('size-2 rounded-full', latencyTone(avg))} />
                {t(`lat.cont.${c}`)}
                <span className="font-semibold tabular-nums">{fmt(avg)} ms</span>
                <span className="text-gray-400">×{n}</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </Card>
  )
}

const lossCls = (loss: number) => (loss >= 50 ? 'text-red-500' : loss > 0 ? 'text-amber-600' : 'text-gray-500')

function HopTable({ hops }: { hops: Hop[] }) {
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
            <tr key={i}>
              <td className={cx(cell, 'text-right text-gray-400')}>{i + 1}</td>
              {h.address == null ? (
                <td className={cx(cell, 'text-gray-400')} colSpan={8}>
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

function MtrCard({ row, open, onToggle }: { row: Row; open: boolean; onToggle: () => void }) {
  const { t, region } = useI18n()
  const hops = row.hops ?? []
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
              <i className={cx('size-2 rounded-full', latencyTone(row.avg))} />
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
          {hops.length ? (
            <HopTable hops={hops} />
          ) : row.status === 'pending' ? (
            <div className="px-4 py-3">
              <Skeleton w="60%" />
            </div>
          ) : (
            <p className="px-4 py-3 text-xs text-gray-500">{row.error}</p>
          )}
          {row.raw && row.status !== 'pending' && (
            <div className="flex items-center justify-end gap-1 border-t border-gray-50 px-3 py-1.5 text-xs text-gray-500">
              {t('lat.mtr.copyRaw')}
              <CopyButton text={row.raw} />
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
  const target = normalizeTarget(params.get('target') ?? '')
  const preset = (PRESETS.includes(params.get('preset') as Preset) ? params.get('preset') : 'world') as Preset
  const mode: Mode = params.get('mode') === 'mtr' ? 'mtr' : 'ping'
  const budget = BUDGETS[mode].includes(Number(params.get('n'))) ? Number(params.get('n')) : DEFAULT_BUDGET[mode]
  const proto: Proto = params.get('proto') === 'tcp' ? 'tcp' : 'icmp'
  const port = Number(params.get('port')) || 443
  const custom = params.get('loc') ?? ''

  const [input, setInput] = useState(params.get('target') ?? '')
  const [customInput, setCustomInput] = useState(custom)
  const [portInput, setPortInput] = useState(String(port))
  const [invalid, setInvalid] = useState(false)
  const [token, setToken] = usePersistentState('globalping-token', '')
  const [rows, setRows] = useState<Row[]>([])
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [quota, setQuota] = useState<Quota | undefined>()
  const [sort, setSort] = useState<'latency' | 'location'>('latency')
  const [nonce, setNonce] = useState(0)
  // MTR cards the user flipped away from their default (open when there are at most 3 probes)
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
    const tg = normalizeTarget(raw)
    setInvalid(!tg)
    if (!tg) return
    setInput(tg)
    const p = Number(portInput)
    update(
      { target: tg, loc: preset === 'custom' ? customInput.trim() : null, port: proto === 'tcp' && p > 0 && p < 65536 && p !== 443 ? String(p) : null },
      true,
    )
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

    runGlobalping({ mode, target, proto, port, locations, token: token || undefined, signal, onRows: setRows, onQuota: setQuota })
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
  const scale = Math.max(150, ...rows.map((r) => r.avg ?? 0))
  const lowQuota = quota != null && quota.remaining < estimate
  const defaultOpen = rows.length <= 3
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
            {(['ping', 'mtr'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => mode !== m && update({ mode: m === 'mtr' ? 'mtr' : null, n: null })}
                className={cx('rounded-md px-3 py-1 font-medium', mode === m ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500 hover:text-gray-900')}
              >
                {m === 'ping' ? 'Ping' : 'MTR'}
              </button>
            ))}
          </div>
          <span className="text-xs text-gray-500">{t(mode === 'mtr' ? 'lat.mode.mtrHint' : 'lat.mode.pingHint')}</span>
        </div>
        <form onSubmit={onSubmit} className="flex flex-wrap gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t('lat.placeholder')}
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
          <Field label={t('lat.proto')}>
            <select value={proto} onChange={(e) => update({ proto: e.target.value === 'tcp' ? 'tcp' : null })} className={selectCls}>
              <option value="icmp">ICMP</option>
              <option value="tcp">TCP</option>
            </select>
          </Field>
          {proto === 'tcp' && (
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
          {my4.data && (
            <>
              <span className="mr-0.5">{t('calc.myIps')}</span>
              <Chip onClick={() => go(my4.data!.ip)} active={target === my4.data.ip}>
                {my4.data.ip}
              </Chip>
            </>
          )}
          <span className="mr-0.5 ml-1">{t('calc.examples')}</span>
          {EXAMPLES.map((ex) => (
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
          <Summary rows={rows} />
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
                  <td className={td}>
                    <div className="flex items-center gap-1.5">
                      <Flag cc={r.cc} />
                      <span>{region(r.cc)}</span>
                    </div>
                    <div className="text-xs text-gray-400">{r.city}</div>
                  </td>
                  <td className={cx(td, 'max-w-60')}>
                    <div className="truncate text-xs" title={r.network}>
                      {r.network ?? ''}
                    </div>
                    <div className="font-mono text-xs text-gray-400">{r.asn ? `AS${r.asn}` : ''}</div>
                  </td>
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

      <p className="mt-4 text-xs leading-relaxed text-gray-500">{t(mode === 'mtr' ? 'lat.mtr.note' : 'lat.note')}</p>
    </>
  )
}
