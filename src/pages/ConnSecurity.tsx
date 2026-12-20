import { useEffect, useState } from 'react'
import { Card, PageHeader, Skeleton, cx } from '../components/ui'
import { useI18n, type Key } from '../i18n'
import { CHECK_IDS, runChecks, type CheckId, type CheckResult, type Verdict } from '../lib/connsec'

const BADGE: Record<Verdict, { key: Key; cls: string }> = {
  pass: { key: 'sec.pass', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  fail: { key: 'sec.fail', cls: 'bg-rose-50 text-rose-700 ring-rose-200' },
  unknown: { key: 'sec.unknown', cls: 'bg-gray-50 text-gray-600 ring-gray-200' },
}

type Results = Partial<Record<CheckId, CheckResult>>

export default function ConnSecurity() {
  const { t } = useI18n()
  const [results, setResults] = useState<Results>({})
  const [round, setRound] = useState(0)

  useEffect(() => {
    let live = true
    setResults({})
    runChecks((id, r) => live && setResults((prev) => ({ ...prev, [id]: r })))
    return () => {
      live = false
    }
  }, [round])

  const done = CHECK_IDS.filter((id) => results[id])
  const running = done.length < CHECK_IDS.length
  const passed = done.filter((id) => results[id]?.verdict === 'pass').length

  return (
    <>
      <PageHeader title={t('nav.sec.title')}>{t('sec.desc')}</PageHeader>

      <Card className="mb-4 flex items-center justify-between gap-3 px-4 py-3">
        <span className="text-sm font-semibold">
          {running ? t('sec.running', { done: done.length, total: CHECK_IDS.length }) : t('sec.summary', { pass: passed, total: CHECK_IDS.length })}
        </span>
        <button
          type="button"
          data-screenshot-exclude
          disabled={running}
          onClick={() => setRound((r) => r + 1)}
          className="shrink-0 text-xs text-gray-500 hover:text-gray-900 disabled:opacity-40"
        >
          {t('common.rerun')}
        </button>
      </Card>

      <div className="grid gap-3 md:grid-cols-2">
        {CHECK_IDS.map((id) => {
          const r = results[id]
          const badge = r && BADGE[r.verdict]
          return (
            <Card key={id} className="p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">{t(`sec.${id}.title`)}</h2>
                {badge ? (
                  <span className={cx('inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ring-1 ring-inset', badge.cls)}>
                    {t(badge.key)}
                  </span>
                ) : (
                  <Skeleton w="3.5rem" />
                )}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-gray-500">{t(`sec.${id}.what`)}</p>
              <div className="mt-3 border-t border-gray-100 pt-3 text-sm leading-relaxed">
                {!r ? (
                  <Skeleton w="12rem" />
                ) : (
                  <>
                    {r.value && <div className="mb-1 font-mono text-xs break-all text-gray-500">{r.value}</div>}
                    {r.verdict === 'unknown' ? t('sec.unknownText') : t(`sec.${id}.${r.verdict}`)}
                  </>
                )}
              </div>
            </Card>
          )
        })}
      </div>

      <p className="mt-4 text-xs leading-relaxed text-gray-500">{t('sec.note')}</p>
    </>
  )
}
