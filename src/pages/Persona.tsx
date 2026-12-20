import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Card, Flag, PageHeader, cx } from '../components/ui'
import { useI18n, type Key, type Locale } from '../i18n'
import { usePersistentState } from '../lib/hooks'
import {
  COUNTRIES,
  PENALTY,
  STEPS,
  buildProfile,
  collect,
  evaluate,
  gradeOf,
  type Axis,
  type CheckId,
  type CheckResult,
  type Grade,
  type Step,
  type Val,
  type Verdict,
  type Visibility,
} from '../lib/persona'

const AXES: Axis[] = ['leak', 'coherence', 'match']

/** Checks of each axis, listed on the intro cards before anything has run */
const AXIS_CHECKS: Record<Axis, CheckId[]> = {
  leak: ['webrtc', 'dns'],
  coherence: ['exits', 'ipTz', 'tzReal'],
  match: ['ipCountry', 'ipType', 'tzTarget', 'lang', 'fonts', 'formats'],
}

/** Offered as one-tap choices above the full list */
const QUICK = ['US', 'GB', 'JP', 'DE', 'SG', 'HK', 'CA', 'AU']

/** Worst first: the order problems are listed in */
const SEVERITY: Record<Verdict, number> = { leak: 0, unnatural: 1, mismatch: 2, pass: 3, na: 4 }

const TONE: Record<Verdict, { pill: string; icon: string; bar: string; soft: string }> = {
  pass: { pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200', icon: 'bg-emerald-100 text-emerald-700', bar: 'border-l-emerald-500', soft: 'bg-emerald-50' },
  mismatch: { pill: 'bg-amber-50 text-amber-800 ring-amber-200', icon: 'bg-amber-100 text-amber-700', bar: 'border-l-amber-400', soft: 'bg-amber-50' },
  unnatural: { pill: 'bg-orange-50 text-orange-800 ring-orange-200', icon: 'bg-orange-100 text-orange-700', bar: 'border-l-orange-500', soft: 'bg-orange-50' },
  leak: { pill: 'bg-red-50 text-red-700 ring-red-200', icon: 'bg-red-100 text-red-700', bar: 'border-l-red-500', soft: 'bg-red-50' },
  na: { pill: 'bg-gray-50 text-gray-500 ring-gray-200', icon: 'bg-gray-100 text-gray-400', bar: 'border-l-gray-300', soft: 'bg-gray-50' },
}

const GRADE_COLOR: Record<Grade, string> = { A: '#10b981', B: '#84cc16', C: '#f59e0b', D: '#ef4444', unknown: '#d1d5db' }

const VIS_KEY: Record<Visibility, Key> = { public: 'persona.vis.public', probed: 'persona.vis.probed', risk: 'persona.vis.risk' }

/** Country to preselect on a first visit: the region of the browser's own locale */
function guessCountry(): string {
  for (const tag of navigator.languages ?? []) {
    try {
      const r = new Intl.Locale(tag).maximize().region
      if (r && COUNTRIES.includes(r)) return r
    } catch {
      /* malformed tag */
    }
  }
  return 'US'
}

function displayName(type: 'language' | 'script', code: string, locale: Locale): string {
  try {
    return new Intl.DisplayNames([locale], { type }).of(code) ?? code
  } catch {
    return code
  }
}

/** Status glyph in a tinted circle, so the state does not rely on color alone */
function VerdictIcon({ verdict, className }: { verdict: Verdict; className?: string }) {
  const path = {
    pass: <path d="m5 12.5 4.5 4.5L19 7.5" />,
    mismatch: <path d="M12 6v7m0 4.5v.5" />,
    unnatural: <path d="M7 9h10M7 15h10M15 5l-6 14" />,
    leak: <path d="M7 7l10 10M17 7 7 17" />,
    na: <path d="M7 12h10" />,
  }[verdict]
  return (
    <span className={cx('inline-flex size-6 shrink-0 items-center justify-center rounded-full', TONE[verdict].icon, className)} aria-hidden>
      <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        {path}
      </svg>
    </span>
  )
}

function Pill({ verdict, children }: { verdict: Verdict; children: ReactNode }) {
  return <span className={cx('inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', TONE[verdict].pill)}>{children}</span>
}

function Values({ vals }: { vals: Val[] }) {
  const { t, region, locale } = useI18n()
  return (
    <>
      {vals.map((v, i) => (
        <span key={i}>
          {i > 0 && t('common.listSep')}
          {v.k === 'cc' ? (
            <span className="whitespace-nowrap">
              <Flag cc={v.v} className="mr-1" />
              {region(v.v)}
            </span>
          ) : v.k === 'lang' ? (
            displayName('language', v.v, locale)
          ) : v.k === 'script' ? (
            displayName('script', v.v, locale)
          ) : v.k === 'type' ? (
            t(`persona.type.${v.v}`)
          ) : v.k === 'key' ? (
            t(v.v)
          ) : (
            <span className="font-mono text-[13px]">{v.v}</span>
          )}
        </span>
      ))}
    </>
  )
}

/** Expected and observed side by side; the observed side takes the verdict's tint when it is the problem */
function Compare({ r }: { r: CheckResult }) {
  const { t } = useI18n()
  if (!r.expected && !r.actual) return null
  const failed = r.verdict !== 'pass' && r.verdict !== 'na'
  return (
    <div className={cx('mt-3 grid gap-2', r.expected && r.actual && 'sm:grid-cols-2')}>
      {r.expected && (
        <div className="min-w-0 rounded-lg bg-gray-50 px-3 py-2">
          <div className="text-[11px] font-medium tracking-wide text-gray-500 uppercase">{t('persona.expected')}</div>
          <div className="mt-0.5 text-sm break-words">
            <Values vals={r.expected} />
          </div>
        </div>
      )}
      {r.actual && (
        <div className={cx('min-w-0 rounded-lg px-3 py-2', failed ? TONE[r.verdict].soft : 'bg-gray-50')}>
          <div className="text-[11px] font-medium tracking-wide text-gray-500 uppercase">{t('persona.actual')}</div>
          <div className={cx('mt-0.5 text-sm break-words', failed && 'font-medium')}>
            <Values vals={r.actual} />
          </div>
        </div>
      )}
    </div>
  )
}

/** A problem, spelled out: what was found, what was expected and what to do about it */
function IssueCard({ r }: { r: CheckResult }) {
  const { t } = useI18n()
  return (
    <div className={cx('rounded-xl border border-l-4 border-gray-200 bg-white p-4 shadow-xs sm:p-5', TONE[r.verdict].bar)}>
      <div className="flex items-start gap-3">
        <VerdictIcon verdict={r.verdict} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-[15px] font-semibold">{t(`persona.c.${r.id}`)}</h3>
            <Pill verdict={r.verdict}>{t(`persona.v.${r.verdict}`)}</Pill>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-gray-600">{t(`persona.c.${r.id}.what`)}</p>
          <Compare r={r} />
          <div className="mt-3 flex gap-2 text-sm leading-relaxed">
            <svg viewBox="0 0 24 24" className="mt-0.5 size-4 shrink-0 text-gray-400" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4 2.6-2.6Z" />
            </svg>
            <p>
              <span className="font-semibold">{t('persona.fix')}</span> {t(`persona.c.${r.id}.fix`)}
            </p>
          </div>
          <p className="mt-2 text-xs text-gray-400">
            {t(`persona.axis.${r.axis}`)} · {t(VIS_KEY[r.vis])}
          </p>
        </div>
      </div>
    </div>
  )
}

/** A check that needs no action: one line, with the details a click away */
function QuietRow({ r }: { r: CheckResult }) {
  const { t } = useI18n()
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-gray-50 sm:px-5 [&::-webkit-details-marker]:hidden">
        <VerdictIcon verdict={r.verdict} />
        <span className="shrink-0 text-sm font-medium">{t(`persona.c.${r.id}`)}</span>
        <span className="min-w-0 flex-1 truncate text-right text-sm text-gray-500">{r.actual && <Values vals={r.actual} />}</span>
        <svg viewBox="0 0 24 24" className="size-4 shrink-0 text-gray-400 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="px-4 pb-4 pl-13 sm:px-5 sm:pl-14">
        <p className="text-sm leading-relaxed text-gray-600">{t(`persona.c.${r.id}.what`)}</p>
        <Compare r={r} />
        <p className="mt-2 text-xs text-gray-400">
          {t(`persona.axis.${r.axis}`)} · {t(VIS_KEY[r.vis])}
        </p>
      </div>
    </details>
  )
}

/** Grade letter inside a ring filled in proportion to the score */
function ScoreRing({ grade, score }: { grade: Grade; score: number }) {
  const R = 34
  const C = 2 * Math.PI * R
  const part = grade === 'unknown' ? 0 : score / 100
  return (
    <div className="relative size-24 shrink-0">
      <svg viewBox="0 0 80 80" className="size-full -rotate-90" aria-hidden>
        <circle cx="40" cy="40" r={R} fill="none" stroke="#f3f4f6" strokeWidth="7" />
        {part > 0 && <circle cx="40" cy="40" r={R} fill="none" stroke={GRADE_COLOR[grade]} strokeWidth="7" strokeLinecap="round" strokeDasharray={`${C * part} ${C}`} />}
      </svg>
      <div className="absolute inset-0 flex items-center justify-center text-4xl font-bold" style={{ color: grade === 'unknown' ? '#9ca3af' : GRADE_COLOR[grade] }}>
        {grade === 'unknown' ? '?' : grade}
      </div>
    </div>
  )
}

/** One of the three questions, with how many of its checks passed */
function AxisTile({ axis, results }: { axis: Axis; results: CheckResult[] }) {
  const { t } = useI18n()
  const mine = results.filter((r) => r.axis === axis)
  const measured = mine.filter((r) => r.verdict !== 'na')
  const pass = measured.filter((r) => r.verdict === 'pass').length
  const worst = measured.length ? [...measured].sort((a, b) => SEVERITY[a.verdict] - SEVERITY[b.verdict])[0].verdict : 'na'
  return (
    <div className="flex items-center gap-3 rounded-lg bg-gray-50 px-3 py-2.5">
      <VerdictIcon verdict={worst} />
      <div className="min-w-0">
        <div className="truncate text-sm font-medium">{t(`persona.axis.${axis}`)}</div>
        <div className="text-xs text-gray-500">
          {worst === 'na' ? t('persona.v.na') : worst === 'pass' ? t('persona.v.pass') : t(`persona.v.${worst}`)} · {pass}/{measured.length}
        </div>
      </div>
    </div>
  )
}

function Spinner() {
  return <span className="inline-block size-4 animate-spin rounded-full border-2 border-gray-200 border-t-gray-600" aria-hidden />
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="mt-8 mb-3 text-sm font-semibold tracking-wide text-gray-500">{children}</h2>
}

type State =
  | { status: 'idle' }
  | { status: 'running'; done: Step[] }
  | { status: 'done'; cc: string; results: CheckResult[] }
  | { status: 'error' }

export default function Persona() {
  const { t, region, locale } = useI18n()
  const [cc, setCc] = usePersistentState('persona-country', guessCountry())
  const [state, setState] = useState<State>({ status: 'idle' })
  const ctrlRef = useRef<AbortController | null>(null)
  useEffect(() => () => ctrlRef.current?.abort(), [])

  const options = useMemo(
    () => COUNTRIES.map((c) => ({ c, name: region(c) })).sort((a, b) => a.name.localeCompare(b.name, locale)),
    [region, locale],
  )
  const running = state.status === 'running'

  const run = async () => {
    ctrlRef.current?.abort()
    const ctrl = new AbortController()
    ctrlRef.current = ctrl
    setState({ status: 'running', done: [] })
    try {
      const profile = buildProfile(cc)
      const obs = await collect(profile, locale, ctrl.signal, (step) =>
        setState((s) => (s.status === 'running' && !s.done.includes(step) ? { status: 'running', done: [...s.done, step] } : s)),
      )
      if (!ctrl.signal.aborted) setState({ status: 'done', cc, results: evaluate(profile, obs) })
    } catch {
      if (!ctrl.signal.aborted) setState({ status: 'error' })
    }
  }

  const report = useMemo(() => {
    if (state.status !== 'done') return null
    const issues = state.results.filter((r) => r.verdict !== 'pass' && r.verdict !== 'na').sort((a, b) => SEVERITY[a.verdict] - SEVERITY[b.verdict] || (a.vis === 'public' ? 0 : 1) - (b.vis === 'public' ? 0 : 1))
    return {
      summary: gradeOf(state.results),
      issues,
      passed: state.results.filter((r) => r.verdict === 'pass'),
      skipped: state.results.filter((r) => r.verdict === 'na'),
    }
  }, [state])

  return (
    <>
      <PageHeader title={t('nav.persona.title')}>{t('persona.desc')}</PageHeader>

      <Card className="p-5">
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 basis-64">
            <span className="text-sm font-medium">{t('persona.target')}</span>
            <span className="relative mt-1.5 block">
              <Flag cc={cc} className="pointer-events-none absolute top-1/2 left-3 mr-0 -translate-y-1/2 text-lg" />
              <select
                value={cc}
                onChange={(e) => setCc(e.target.value)}
                disabled={running}
                className="block w-full rounded-lg border border-gray-200 bg-white py-2.5 pr-3 pl-11 text-sm outline-none focus:border-gray-400 focus:ring-2 focus:ring-gray-100 disabled:opacity-60"
              >
                {options.map((o) => (
                  <option key={o.c} value={o.c}>
                    {o.name}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <button
            type="button"
            onClick={run}
            disabled={running}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-blue-700 disabled:opacity-60 max-sm:w-full"
          >
            {running && <span className="inline-block size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden />}
            {t(state.status === 'idle' ? 'persona.run' : 'common.rerun')}
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-gray-500">{t('persona.quick')}</span>
          {QUICK.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCc(c)}
              disabled={running}
              aria-pressed={cc === c}
              className={cx(
                'rounded-full border px-2.5 py-1 text-xs transition-colors disabled:opacity-60',
                cc === c ? 'border-blue-600 bg-blue-50 font-medium text-blue-700' : 'border-gray-200 text-gray-600 hover:bg-gray-50',
              )}
            >
              <Flag cc={c} className="mr-1" />
              {region(c)}
            </button>
          ))}
        </div>
      </Card>

      {state.status === 'idle' && (
        <>
          <SectionTitle>{t('persona.willCheck')}</SectionTitle>
          <div className="grid gap-4 md:grid-cols-3">
            {AXES.map((axis) => (
              <Card key={axis} className="p-5">
                <h3 className="text-[15px] font-semibold">{t(`persona.axis.${axis}`)}</h3>
                <p className="mt-1 text-sm leading-relaxed text-gray-600">{t(`persona.axis.${axis}.desc`)}</p>
                <ul className="mt-3 space-y-1.5 text-sm text-gray-700">
                  {AXIS_CHECKS[axis].map((id) => (
                    <li key={id} className="flex items-center gap-2">
                      <span className="size-1.5 shrink-0 rounded-full bg-gray-300" />
                      {t(`persona.c.${id}`)}
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
          </div>
        </>
      )}

      {state.status === 'running' && (
        <Card className="mt-4 p-5">
          <p className="text-sm font-medium" role="status">{t('persona.running')}</p>
          <ul className="mt-4 space-y-3">
            {STEPS.map((s) => {
              const done = state.done.includes(s)
              return (
                <li key={s} className={cx('flex items-center gap-3 text-sm', done ? 'text-gray-900' : 'text-gray-500')}>
                  {done ? <VerdictIcon verdict="pass" className="size-4!" /> : <Spinner />}
                  {t(`persona.step.${s}`)}
                </li>
              )
            })}
          </ul>
        </Card>
      )}

      {state.status === 'error' && <p className="mt-4 text-sm text-red-500">{t('common.failed')}</p>}

      {state.status === 'done' && report && (
        <>
          <Card className="mt-4 p-5 sm:p-6">
            <div className="flex flex-col items-center gap-5 text-center sm:flex-row sm:text-left">
              <ScoreRing grade={report.summary.grade} score={report.summary.score} />
              <div className="min-w-0">
                <h2 className="text-xl font-bold tracking-tight">{t(`persona.grade.${report.summary.grade}`, { country: region(state.cc) })}</h2>
                <p className="mt-1 text-sm leading-relaxed text-gray-600">{t(`persona.gradeNote.${report.summary.grade}`)}</p>
                <p className="mt-2 text-xs text-gray-500">
                  {report.summary.grade !== 'unknown' && <>{t('persona.score', { n: report.summary.score })} · </>}
                  {t('persona.count', { pass: report.summary.pass, issues: report.summary.issues, skipped: report.summary.skipped })}
                </p>
              </div>
            </div>
            <div className="mt-5 grid gap-2 sm:grid-cols-3">
              {AXES.map((axis) => (
                <AxisTile key={axis} axis={axis} results={state.results} />
              ))}
            </div>
          </Card>

          <SectionTitle>{t('persona.todo', { n: report.issues.length })}</SectionTitle>
          {report.issues.length ? (
            <div className="space-y-3">
              {report.issues.map((r) => (
                <IssueCard key={r.id} r={r} />
              ))}
            </div>
          ) : (
            <Card className="flex items-center gap-3 p-5 text-sm">
              <VerdictIcon verdict="pass" />
              {t('persona.allGood')}
            </Card>
          )}

          {report.passed.length > 0 && (
            <>
              <SectionTitle>{t('persona.passed', { n: report.passed.length })}</SectionTitle>
              <Card className="divide-y divide-gray-100 overflow-hidden">
                {report.passed.map((r) => (
                  <QuietRow key={r.id} r={r} />
                ))}
              </Card>
            </>
          )}

          {report.skipped.length > 0 && (
            <>
              <SectionTitle>{t('persona.skipped', { n: report.skipped.length })}</SectionTitle>
              <Card className="divide-y divide-gray-100 overflow-hidden">
                {report.skipped.map((r) => (
                  <QuietRow key={r.id} r={r} />
                ))}
              </Card>
              <p className="mt-2 text-xs text-gray-500">{t('persona.skipped.hint')}</p>
            </>
          )}
        </>
      )}

      <p className="mt-8 border-t border-gray-200 pt-4 text-xs leading-relaxed text-gray-500">
        {t('persona.note', { leak: PENALTY.leak, unnatural: PENALTY.unnatural, pub: PENALTY.mismatchPublic, other: PENALTY.mismatchOther })}
      </p>
    </>
  )
}
