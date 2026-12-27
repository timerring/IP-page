import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card, Flag, PageHeader, Skeleton, Switch, cx } from '../components/ui'
import { useI18n, type Key } from '../i18n'
import { usePersistentState } from '../lib/hooks'
import { maskIP } from '../lib/ip'
import { DETAIL_PAGE, LEAK_IDS, STEPS, evaluateLeaks, observe, type LeakResult, type LeakValue, type LeakVerdict } from '../lib/leak'

const BADGE: Record<LeakVerdict, { key: Key; cls: string }> = {
  pass: { key: 'leak.badge.pass', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  warn: { key: 'leak.badge.warn', cls: 'bg-amber-50 text-amber-700 ring-amber-200' },
  leak: { key: 'leak.badge.leak', cls: 'bg-rose-50 text-rose-700 ring-rose-200' },
  na: { key: 'leak.badge.na', cls: 'bg-gray-50 text-gray-600 ring-gray-200' },
}

/** Long lists (resolvers, exits) are cut so one check cannot push the others off the screen */
const MAX_VALUES = 6

function Value({ v, hideIp }: { v: LeakValue; hideIp: boolean }) {
  const { t } = useI18n()
  return (
    <div className="break-all">
      {v.label && <span className="text-gray-500">{t(v.label)}: </span>}
      <Flag cc={v.cc} />
      {v.ip && <span className="font-mono">{hideIp ? maskIP(v.ip) : v.ip}</span>}
      {v.text && <span className={cx(v.ip && 'ml-2 text-gray-500')}>{v.text}</span>}
    </div>
  )
}

export default function LeakCheck() {
  const { t, locale } = useI18n()
  const [hideIp, setHideIp] = usePersistentState('hide-ip', false)
  const [results, setResults] = useState<LeakResult[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [steps, setSteps] = useState(0)
  const [round, setRound] = useState(0)

  useEffect(() => {
    const ctrl = new AbortController()
    setResults(null)
    setFailed(false)
    setSteps(0)
    observe(locale, ctrl.signal, () => setSteps((n) => n + 1)).then(
      (o) => !ctrl.signal.aborted && setResults(evaluateLeaks(o)),
      () => !ctrl.signal.aborted && setFailed(true),
    )
    return () => ctrl.abort()
    // The interface language only changes how resolver locations are worded: no need to run again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round])

  const running = !results && !failed
  const count = (v: LeakVerdict) => results?.filter((r) => r.verdict === v).length ?? 0
  const tone = !results ? 'text-gray-900' : count('leak') ? 'text-rose-700' : count('warn') ? 'text-amber-700' : 'text-emerald-700'

  return (
    <>
      <PageHeader title={t('nav.leak.title')}>{t('leak.desc')}</PageHeader>

      <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <span className={cx('text-sm font-semibold', tone)}>
          {running
            ? t('leak.running', { done: Math.min(steps, STEPS.length), total: STEPS.length })
            : failed
              ? t('common.failed')
              : count('leak')
                ? t('leak.sum.leak', { leak: count('leak'), warn: count('warn') })
                : count('warn')
                  ? t('leak.sum.warn', { warn: count('warn') })
                  : t('leak.sum.ok')}
        </span>
        <div className="flex items-center gap-5" data-screenshot-exclude>
          <Switch label={t('home.hideIp')} checked={hideIp} onChange={setHideIp} />
          <button type="button" disabled={running} onClick={() => setRound((r) => r + 1)} className="shrink-0 text-xs text-gray-500 hover:text-gray-900 disabled:opacity-40">
            {t('common.rerun')}
          </button>
        </div>
      </Card>

      <div className="grid gap-3 md:grid-cols-2">
        {LEAK_IDS.map((id) => {
          const r = results?.find((x) => x.id === id)
          const badge = r && BADGE[r.verdict]
          return (
            <Card key={id} className="flex flex-col p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">{t(`leak.${id}.title`)}</h2>
                {badge ? (
                  <span className={cx('inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ring-1 ring-inset', badge.cls)}>{t(badge.key)}</span>
                ) : (
                  !failed && <Skeleton w="3.5rem" />
                )}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-gray-500">{t(`leak.${id}.what`)}</p>
              <div className="mt-3 border-t border-gray-100 pt-3 text-sm leading-relaxed">
                {!r ? (
                  failed ? '—' : <Skeleton w="12rem" />
                ) : (
                  <>
                    <p>{r.verdict === 'na' || !r.msg ? t('leak.naText') : t(`leak.${id}.${r.msg}` as Key)}</p>
                    {r.values.length > 0 && (
                      <div className="mt-2 space-y-0.5 text-xs">
                        {r.values.slice(0, MAX_VALUES).map((v, i) => <Value key={i} v={v} hideIp={hideIp} />)}
                        {r.values.length > MAX_VALUES && <div className="text-gray-500">{t('asn.more', { n: r.values.length - MAX_VALUES })}</div>}
                      </div>
                    )}
                  </>
                )}
              </div>
              <Link to={DETAIL_PAGE[id]} data-screenshot-exclude className="mt-auto inline-flex items-center gap-0.5 self-start pt-3 text-xs text-gray-500 hover:text-gray-900">
                {t('leak.details')}
                <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="2"><path d="m9 6 6 6-6 6" /></svg>
              </Link>
            </Card>
          )
        })}
      </div>

      <p className="mt-4 text-xs leading-relaxed text-gray-500">{t('leak.note')}</p>
    </>
  )
}
