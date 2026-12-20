import { useCallback, useEffect, useRef, useState } from 'react'
import type SpeedTestEngine from '@cloudflare/speedtest'
import { BlockedHint, Card, CopyButton, ErrorText, Flag, PageHeader, Skeleton, cx } from '../components/ui'
import { useI18n } from '../i18n'
import { useAsync, usePersistentState } from '../lib/hooks'
import { BlockedError, cfTrace } from '../lib/net'
import { CF_HOST, DEFAULT_SIZE, SIZES, engineConfig, maxTransferMB, measurementsFor, pickTarget, type Size } from '../lib/speedtest'

type Status = 'idle' | 'running' | 'paused' | 'done' | 'error'
type Phase = 'latency' | 'download' | 'upload'
type Quality = 'bad' | 'poor' | 'average' | 'good' | 'great'
type Summary = ReturnType<SpeedTestEngine['results']['getSummary']>

const EXPERIENCES = ['streaming', 'gaming', 'rtc'] as const

const QUALITY_CLS: Record<Quality, string> = {
  bad: 'bg-rose-50 text-rose-700 ring-rose-200',
  poor: 'bg-amber-50 text-amber-700 ring-amber-200',
  average: 'bg-gray-50 text-gray-600 ring-gray-200',
  good: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  great: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
}

const mbps = (bps: number | undefined) => {
  if (bps == null) return '—'
  const v = bps / 1e6
  return v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)
}
const ms = (v: number | null | undefined) => (v == null ? '—' : v >= 100 ? v.toFixed(0) : v.toFixed(1))

function Big({ label, value, active, arrow }: { label: string; value: string; active: boolean; arrow: 'down' | 'up' }) {
  return (
    <div>
      <div className="flex items-center gap-1.5 text-xs text-gray-500">
        <svg viewBox="0 0 24 24" className={cx('size-3.5', active && 'text-blue-600')} fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
          <path d={arrow === 'down' ? 'M12 4v16m0 0-6-6m6 6 6-6' : 'M12 20V4m0 0-6 6m6-6 6 6'} />
        </svg>
        {label}
      </div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className={cx('text-4xl font-bold tabular-nums sm:text-5xl', value === '—' ? 'text-gray-300' : active ? 'text-blue-600' : 'text-gray-900')}>{value}</span>
        <span className="text-sm text-gray-500">Mbps</span>
      </div>
    </div>
  )
}

function Small({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div title={hint} className={cx(hint && 'cursor-help')}>
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-0.5 text-sm">
        <span className={cx('font-semibold tabular-nums', value === '—' && 'text-gray-300')}>{value}</span>
        <span className="ml-1 text-xs text-gray-500">ms</span>
      </div>
    </div>
  )
}

const btn = 'rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50'
const btnPrimary = cx(btn, 'bg-blue-600 text-white hover:bg-blue-700')
const btnPlain = cx(btn, 'border border-gray-200 hover:bg-gray-50')

export default function SpeedTest() {
  const { t } = useI18n()
  const [saved, setSize] = usePersistentState<Size>('speedtest.size', DEFAULT_SIZE)
  const size = SIZES.includes(saved) ? saved : DEFAULT_SIZE
  const [status, setStatus] = useState<Status>('idle')
  const [phase, setPhase] = useState<Phase>('latency')
  const [progress, setProgress] = useState(0)
  const [summary, setSummary] = useState<Summary>({})
  const [scores, setScores] = useState<Partial<Record<(typeof EXPERIENCES)[number], Quality>>>({})
  const [error, setError] = useState('')
  const engineRef = useRef<SpeedTestEngine | null>(null)

  // Decided once per visit, before the first test: which server the test runs against.
  const target = useAsync(() => pickTarget(), [])
  const traceHost = target.data === 'self' ? location.host : CF_HOST
  const trace = useAsync(target.data ? () => cfTrace(traceHost) : null, [target.data])

  /** Detach the handlers first: pausing fires onRunningChange, which must not reach a discarded test. */
  const dispose = useCallback(() => {
    const e = engineRef.current
    if (!e) return
    engineRef.current = null
    e.onRunningChange = () => {}
    e.onResultsChange = () => {}
    e.onPhaseChange = () => {}
    e.onFinish = () => {}
    e.onError = () => {}
    e.pause()
  }, [])

  useEffect(() => dispose, [dispose])

  const start = async () => {
    dispose()
    setStatus('running')
    setPhase('latency')
    setProgress(0)
    setSummary({})
    setScores({})
    setError('')
    let engine: SpeedTestEngine
    try {
      const { default: Engine } = await import('@cloudflare/speedtest')
      engine = new Engine(engineConfig(size, target.data ?? (await pickTarget())))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setStatus('error')
      return
    }
    const steps = measurementsFor(size).length
    const live = () => engineRef.current === engine
    engineRef.current = engine
    engine.onPhaseChange = ({ measurementId, measurement }) => {
      if (!live()) return
      setPhase(measurement.type as Phase)
      setProgress(measurementId / steps)
    }
    engine.onResultsChange = () => {
      if (live()) setSummary(engine.results.getSummary())
    }
    // A failed request is reported here and the test moves on to the next step, so this is not final by itself.
    engine.onError = (message) => {
      if (live()) setError(message)
    }
    engine.onFinish = (results) => {
      if (!live()) return
      const s = results.getSummary()
      setSummary(s)
      setProgress(1)
      if (s.download == null && s.upload == null) {
        setStatus('error')
        return
      }
      const sc = results.getScores()
      setScores(Object.fromEntries(EXPERIENCES.flatMap((k) => (sc[k] ? [[k, sc[k].classificationName]] : []))))
      setStatus('done')
    }
    engine.play()
  }

  const pause = () => {
    engineRef.current?.pause()
    setStatus('paused')
  }
  const resume = () => {
    engineRef.current?.play()
    setStatus('running')
  }

  const busy = status === 'running' || status === 'paused'
  const phaseLabel =
    status === 'idle'
      ? t('speed.phase.idle')
      : status === 'done'
        ? t('speed.phase.done')
        : status === 'error'
          ? t('speed.phase.error')
          : status === 'paused'
            ? t('speed.phase.paused', { phase: t(`speed.phase.${phase}`) })
            : t(`speed.phase.${phase}`)

  return (
    <>
      <PageHeader title={t('nav.speed.title')}>{t('speed.desc')}</PageHeader>

      <Card className="p-5">
        <div className="grid gap-6 sm:grid-cols-2">
          <Big label={t('speed.download')} value={mbps(summary.download)} active={status === 'running' && phase === 'download'} arrow="down" />
          <Big label={t('speed.upload')} value={mbps(summary.upload)} active={status === 'running' && phase === 'upload'} arrow="up" />
        </div>

        <div className="mt-6 grid grid-cols-2 gap-4 border-t border-gray-100 pt-4 sm:grid-cols-4">
          <Small label={t('speed.latency')} value={ms(summary.latency)} />
          <Small label={t('speed.jitter')} value={ms(summary.jitter)} />
          <Small label={t('speed.loadedDown')} value={ms(summary.downLoadedLatency)} hint={t('speed.loadedHint')} />
          <Small label={t('speed.loadedUp')} value={ms(summary.upLoadedLatency)} hint={t('speed.loadedHint')} />
        </div>

        <div className="mt-5">
          <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs text-gray-500">
            <span className={cx(status === 'error' && 'text-red-500')}>{phaseLabel}</span>
            <span className="tabular-nums">{Math.round(progress * 100)}%</span>
          </div>
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-gray-100"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <div
              className={cx('h-full transition-all', status === 'error' ? 'bg-rose-400' : status === 'done' ? 'bg-emerald-500' : 'bg-blue-600')}
              style={{ width: `${progress * 100}%` }}
            />
          </div>
        </div>

        {error && (
          <p className={cx('mt-4 rounded-lg px-4 py-3 text-sm', status === 'error' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700')}>
            {t(status === 'error' ? 'speed.failed' : 'speed.partial')}
            <span className="mt-1 block font-mono text-xs break-all opacity-80">{error}</span>
          </p>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-3">
          {status === 'running' ? (
            <button type="button" className={btnPlain} onClick={pause}>
              {t('speed.pause')}
            </button>
          ) : status === 'paused' ? (
            <button type="button" className={btnPrimary} onClick={resume}>
              {t('speed.resume')}
            </button>
          ) : (
            <button type="button" className={btnPrimary} onClick={start}>
              {status === 'idle' ? t('speed.start') : t('common.rerun')}
            </button>
          )}
          {status === 'paused' && (
            <button type="button" className={btnPlain} onClick={start}>
              {t('speed.restart')}
            </button>
          )}
          <label className="flex items-center gap-2 text-sm text-gray-600">
            {t('speed.size')}
            <select
              value={size}
              disabled={busy}
              onChange={(e) => setSize(Number(e.target.value) as Size)}
              className="rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm disabled:opacity-50"
            >
              {SIZES.map((s) => (
                <option key={s} value={s}>
                  {s} MB
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="mt-2 text-xs text-gray-500">{t('speed.estimate', { n: maxTransferMB(size) })}</p>
      </Card>

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-sm font-semibold">{t('speed.conn')}</h2>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-gray-500">{t('speed.server')}</dt>
              <dd className="font-mono">
                {trace.loading || target.loading ? <Skeleton w="4rem" /> : trace.data ? `Cloudflare ${trace.data.colo ?? ''}` : trace.error instanceof BlockedError ? <BlockedHint /> : <ErrorText />}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-gray-500">{t('speed.yourIp')}</dt>
              <dd className="flex min-w-0 items-center gap-1 font-mono">
                {trace.loading || target.loading ? (
                  <Skeleton w="8rem" />
                ) : trace.data ? (
                  <>
                    <Flag cc={trace.data.loc} />
                    <span className="truncate">{trace.data.ip}</span>
                    <CopyButton text={trace.data.ip} />
                  </>
                ) : (
                  <button type="button" className="font-sans text-xs text-gray-500 hover:text-gray-900" onClick={trace.retry}>
                    {t('common.retry')}
                  </button>
                )}
              </dd>
            </div>
          </dl>
          <p className="mt-3 text-xs leading-relaxed text-gray-500">{t('speed.connNote')}</p>
          {target.data === 'self' && <p className="mt-2 text-xs leading-relaxed text-amber-600">{t('speed.viaSelf')}</p>}
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold">{t('speed.scores')}</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {EXPERIENCES.map((k) => {
              const q = scores[k]
              return (
                <li key={k} className="flex items-center justify-between gap-3">
                  <span className="text-gray-500">{t(`speed.score.${k}`)}</span>
                  {q ? (
                    <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ring-1 ring-inset', QUALITY_CLS[q])}>
                      {t(`speed.q.${q}`)}
                    </span>
                  ) : (
                    <span className="text-gray-300">—</span>
                  )}
                </li>
              )
            })}
          </ul>
          <p className="mt-3 text-xs leading-relaxed text-gray-500">{t('speed.scoresNote')}</p>
        </Card>
      </div>

      <p className="mt-4 text-xs leading-relaxed text-gray-500">{t('speed.note')}</p>
    </>
  )
}
