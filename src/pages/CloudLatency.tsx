import { useEffect, useMemo, useRef, useState } from 'react'
import { Card, Flag, PageHeader, Table, cx, td } from '../components/ui'
import { useI18n, type Key } from '../i18n'
import { CLOUD_REGIONS, PROVIDERS, SAMPLES, measureRegion, placeCountry, placeName, type CloudRegion, type ProviderId } from '../lib/cloudLatency'
import { usePersistentState } from '../lib/hooks'
import { pool } from '../lib/net'

/** Few at a time: requests that queue behind each other in the browser would be timed too long */
const CONCURRENCY = 8

type Result = number | 'fail'

const PROVIDER_NAME: Record<ProviderId, Key> = {
  aws: 'cr.p.aws',
  gcp: 'cr.p.gcp',
  azure: 'cr.p.azure',
  alibaba: 'cr.p.alibaba',
  tencent: 'cr.p.tencent',
}
const PROVIDER_COLOR = Object.fromEntries(PROVIDERS.map((p) => [p.id, p.color])) as Record<ProviderId, string>
const ALL_IDS = PROVIDERS.map((p) => p.id)

function barColor(ms: number) {
  if (ms < 100) return 'bg-emerald-500'
  if (ms < 200) return 'bg-amber-400'
  return 'bg-orange-500'
}

function ProviderName({ id }: { id: ProviderId }) {
  const { t } = useI18n()
  return (
    <span className="inline-flex items-center gap-2">
      <span className="size-2.5 shrink-0 rounded-sm" style={{ background: PROVIDER_COLOR[id] }} />
      {t(PROVIDER_NAME[id])}
    </span>
  )
}

function Location({ region }: { region: CloudRegion }) {
  const { locale, region: countryName } = useI18n()
  const cc = placeCountry(region.place)
  const place = placeName(region.place, locale)
  const country = countryName(cc)
  return (
    <>
      <Flag cc={cc} />
      {place}
      {country !== place && <span className="text-gray-400"> · {country}</span>}
    </>
  )
}

export default function CloudLatency() {
  const { t } = useI18n()
  const [saved, setSaved] = usePersistentState<ProviderId[]>('cloud-latency.providers', ALL_IDS)
  const selected = useMemo(() => {
    const valid = ALL_IDS.filter((id) => saved.includes(id))
    return valid.length ? valid : ALL_IDS
  }, [saved])
  const [results, setResults] = useState<Record<string, Result>>({})
  const [running, setRunning] = useState(false)
  const ctrlRef = useRef<AbortController | null>(null)

  useEffect(() => () => ctrlRef.current?.abort(), [])

  const regions = useMemo(() => CLOUD_REGIONS.filter((r) => selected.includes(r.provider)), [selected])
  const done = regions.filter((r) => results[r.key] != null).length

  const stop = () => {
    ctrlRef.current?.abort()
    ctrlRef.current = null
    setRunning(false)
  }

  const start = async () => {
    ctrlRef.current?.abort()
    const ctrl = new AbortController()
    ctrlRef.current = ctrl
    setResults({})
    setRunning(true)
    await pool(
      regions,
      CONCURRENCY,
      async (r) => {
        let res: Result
        try {
          res = await measureRegion(r.url, ctrl.signal)
        } catch {
          res = 'fail'
        }
        if (!ctrl.signal.aborted) setResults((prev) => ({ ...prev, [r.key]: res }))
      },
      ctrl.signal,
    )
    if (ctrlRef.current === ctrl) {
      ctrlRef.current = null
      setRunning(false)
    }
  }

  const toggle = (id: ProviderId) => {
    if (running) return
    const next = selected.includes(id) ? selected.filter((p) => p !== id) : [...selected, id]
    if (next.length) setSaved(next)
  }

  /** Measured regions fastest first, then the ones still waiting, then the unreachable ones */
  const rows = useMemo(() => {
    const rank = (r: CloudRegion) => {
      const v = results[r.key]
      return v == null ? 1e6 : v === 'fail' ? 1e7 : v
    }
    return regions
      .map((r, i) => ({ r, i }))
      .sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i)
      .map((x) => x.r)
  }, [regions, results])

  const slowest = Math.max(1, ...rows.map((r) => (typeof results[r.key] === 'number' ? (results[r.key] as number) : 0)))

  const best = selected.map((id) => {
    const region = rows.find((r) => r.provider === id && typeof results[r.key] === 'number')
    return { id, region, ms: region ? (results[region.key] as number) : null }
  })

  const started = running || done > 0

  return (
    <>
      <PageHeader title={t('nav.cloudLat.title')}>{t('cr.desc')}</PageHeader>

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-center gap-2">
          {PROVIDERS.map((p) => {
            const on = selected.includes(p.id)
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                disabled={running}
                onClick={() => toggle(p.id)}
                className={cx(
                  'rounded-full border px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed',
                  on ? 'border-gray-300 bg-gray-100 font-medium text-gray-900' : 'border-gray-200 text-gray-400 hover:text-gray-700',
                )}
              >
                <ProviderName id={p.id} />
              </button>
            )
          })}
          <div className="ml-auto flex items-center gap-3">
            {started && (
              <span className="text-sm text-gray-500 tabular-nums">
                {t('cr.progress', { done, total: regions.length })}
              </span>
            )}
            {running ? (
              <button type="button" onClick={stop} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium hover:bg-gray-50">
                {t('common.stop')}
              </button>
            ) : (
              <button type="button" onClick={start} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
                {done > 0 ? t('common.rerun') : t('cr.start')}
              </button>
            )}
          </div>
        </div>
        {started && (
          <div className="mt-3 h-1 overflow-hidden rounded-full bg-gray-100">
            <div className="h-full bg-blue-600 transition-[width]" style={{ width: `${(done / regions.length) * 100}%` }} />
          </div>
        )}
      </Card>

      {started && (
        <>
          <h2 className="mb-2 text-sm font-semibold text-gray-700">{t('cr.best')}</h2>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {best.map(({ id, region, ms }) => (
              <Card key={id} className="p-4">
                <div className="text-sm font-semibold">
                  <ProviderName id={id} />
                </div>
                <div className="mt-2 flex items-baseline gap-1">
                  <span className={cx('text-2xl font-bold tabular-nums', ms == null && 'text-gray-300')}>{ms ?? '—'}</span>
                  <span className="text-xs text-gray-500">ms</span>
                </div>
                <div className="mt-1 truncate text-sm text-gray-700">{region ? <Location region={region} /> : '—'}</div>
                <div className="truncate font-mono text-xs text-gray-500">{region?.id ?? ' '}</div>
              </Card>
            ))}
          </div>
        </>
      )}

      <Table
        head={[
          { label: '#' },
          { label: t('cr.col.provider') },
          { label: t('cr.col.location') },
          { label: t('cr.col.region') },
          { label: t('cr.col.latency'), minW: 220 },
        ]}
      >
        {rows.map((r, i) => {
          const v = results[r.key]
          return (
            <tr key={r.key}>
              <td className={cx(td, 'text-gray-400 tabular-nums')}>{typeof v === 'number' ? i + 1 : ''}</td>
              <td className={td}>
                <ProviderName id={r.provider} />
              </td>
              <td className={td}>
                <Location region={r} />
              </td>
              <td className={cx(td, 'font-mono text-xs text-gray-600')}>{r.id}</td>
              <td className={td}>
                {v == null ? (
                  <span className="text-gray-300">{running ? t('cr.waiting') : '—'}</span>
                ) : v === 'fail' ? (
                  <span className="text-red-500">{t('cr.unreachable')}</span>
                ) : (
                  <div className="flex items-center gap-3">
                    <span className="w-16 shrink-0 font-mono font-semibold tabular-nums">{v} ms</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-100">
                      <div className={cx('h-full rounded-full', barColor(v))} style={{ width: `${Math.max(2, (v / slowest) * 100)}%` }} />
                    </div>
                  </div>
                )}
              </td>
            </tr>
          )
        })}
      </Table>

      <p className="mt-4 text-xs leading-relaxed text-gray-500">{t('cr.note', { n: SAMPLES })}</p>
    </>
  )
}
