import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Card, Flag, PageHeader, Skeleton, Table, cx, td } from '../components/ui'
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
  runCheckHost,
  runGlobalping,
  type Continent,
  type Preset,
  type Proto,
  type Quota,
  type Row,
  type Source,
} from '../lib/latency'
import { fromIpSbFamily } from '../lib/sources'

const EXAMPLES = ['cloudflare.com', 'google.com', 'baidu.com', 'github.com', '1.1.1.1', '8.8.8.8']
const BUDGETS = [10, 20, 30, 50]
type SourceChoice = 'auto' | Source
type Notice = { kind: 'fallback'; reason: 'rateLimited' | 'network'; resetAt?: number } | { kind: 'error'; text: string } | null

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

export default function Latency() {
  const { t, region } = useI18n()
  const [params, setParams] = useSearchParams()
  const target = normalizeTarget(params.get('target') ?? '')
  const preset = (PRESETS.includes(params.get('preset') as Preset) ? params.get('preset') : 'world') as Preset
  const budget = BUDGETS.includes(Number(params.get('n'))) ? Number(params.get('n')) : 20
  const proto: Proto = params.get('proto') === 'tcp' ? 'tcp' : 'icmp'
  const port = Number(params.get('port')) || 443
  const custom = params.get('loc') ?? ''
  const src = (['auto', 'globalping', 'checkhost'].includes(params.get('src') ?? '') ? params.get('src') : 'auto') as SourceChoice

  const [input, setInput] = useState(params.get('target') ?? '')
  const [customInput, setCustomInput] = useState(custom)
  const [portInput, setPortInput] = useState(String(port))
  const [invalid, setInvalid] = useState(false)
  const [token, setToken] = usePersistentState('globalping-token', '')
  const [rows, setRows] = useState<Row[]>([])
  const [running, setRunning] = useState(false)
  const [usedSource, setUsedSource] = useState<Source | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const [quota, setQuota] = useState<Quota | undefined>()
  const [sort, setSort] = useState<'latency' | 'location'>('latency')
  const [nonce, setNonce] = useState(0)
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
    setNotice(null)
    setRunning(true)

    const viaCheckHost = async (reason?: 'rateLimited' | 'network', resetAt?: number) => {
      setUsedSource('checkhost')
      if (reason) setNotice({ kind: 'fallback', reason, resetAt })
      await runCheckHost({ target, proto, port, signal, onRows: setRows })
    }

    const run = async () => {
      if (src === 'checkhost') return viaCheckHost()
      setUsedSource('globalping')
      try {
        await runGlobalping({ target, proto, port, locations, token: token || undefined, signal, onRows: setRows, onQuota: setQuota })
      } catch (e) {
        if (signal.aborted) return
        if (e instanceof GlobalpingError) {
          if (e.status === 429 && src === 'auto') return viaCheckHost('rateLimited', e.resetAt)
          if (e.status === 429) return setNotice({ kind: 'error', text: t('lat.err.rateLimited', { min: minutesUntil(e.resetAt ?? Date.now() + 3600e3) }) })
          if (e.type === 'no_probes_found') return setNotice({ kind: 'error', text: t('lat.err.noProbes') })
          if (e.type === 'validation_error') return setNotice({ kind: 'error', text: t('lat.err.invalid', { msg: e.message }) })
          return setNotice({ kind: 'error', text: t('lat.err.generic', { msg: e.message }) })
        }
        if (src === 'auto') return viaCheckHost('network')
        throw e
      }
    }

    run()
      .catch((e) => !signal.aborted && setNotice({ kind: 'error', text: t('lat.err.generic', { msg: e instanceof Error ? e.message : String(e) }) }))
      .finally(() => !signal.aborted && setRunning(false))
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, nonce])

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
  const lowQuota = src !== 'checkhost' && quota != null && quota.remaining < estimate

  return (
    <>
      <PageHeader title={t('nav.latency.title')}>{t('lat.desc')}</PageHeader>

      <Card className="mb-4 p-4">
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
            <select value={budget} onChange={(e) => update({ n: e.target.value === '20' ? null : e.target.value })} className={selectCls}>
              {BUDGETS.map((b) => (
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
          <Field label={t('lat.source')}>
            <select value={src} onChange={(e) => update({ src: e.target.value === 'auto' ? null : e.target.value })} className={selectCls}>
              {(['auto', 'globalping', 'checkhost'] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`lat.source.${s}`)}
                </option>
              ))}
            </select>
          </Field>
          {src !== 'checkhost' && <span className="text-xs text-gray-400">{t('lat.estimate', { n: estimate })}</span>}
        </div>

        {preset === 'custom' && src !== 'checkhost' && (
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

      {notice && (
        <p className={cx('mb-4 rounded-lg px-4 py-3 text-sm', notice.kind === 'error' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700')}>
          {notice.kind === 'error'
            ? notice.text
            : t(`lat.fallback.${notice.reason}`, { min: minutesUntil(notice.resetAt ?? Date.now() + 3600e3) })}
        </p>
      )}

      {target && (rows.length > 0 || running) && (
        <>
          <Summary rows={rows} />
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
            <span>
              {usedSource && <>{t('lat.via', { source: t(`lat.source.${usedSource}`) })} · </>}
              {rows.length ? t('lat.progress', { done, total: rows.length }) : t('lat.running')}
              {usedSource === 'checkhost' && ` · ${t('lat.checkhostNote')}`}
            </span>
            <span className="flex items-center gap-2">
              {(['latency', 'location'] as const).map((s) => (
                <button key={s} type="button" onClick={() => setSort(s)} className={cx('hover:text-gray-900', sort === s && 'font-semibold text-gray-900')}>
                  {t(`lat.sort.${s}`)}
                </button>
              ))}
              {!running && (
                <button type="button" onClick={() => setNonce((n) => n + 1)} className="ml-2 hover:text-gray-900">
                  {t('common.rerun')}
                </button>
              )}
            </span>
          </div>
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
        </>
      )}

      <p className="mt-4 text-xs leading-relaxed text-gray-500">{t('lat.note')}</p>
    </>
  )
}
