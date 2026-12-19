import { useEffect, useMemo, useState } from 'react'
import { Card, PageHeader, Skeleton, cx } from '../components/ui'
import { useI18n } from '../i18n'
import { CATEGORIES, CONTROLS, TARGETS, TIMEOUT, probe, reachable, type Category, type Verdict } from '../lib/adblock'
import { pool } from '../lib/net'

const ITEMS = CATEGORIES.flatMap((cat) => TARGETS[cat].map((t) => ({ ...t, cat, host: new URL(t.url).hostname })))

type Result = Verdict | null

interface Tally {
  blocked: number
  allowed: number
  uncertain: number
  total: number
}

function tally(results: Result[], idx: number[]): Tally {
  const c = { blocked: 0, allowed: 0, uncertain: 0, total: idx.length }
  for (const i of idx) {
    const r = results[i]
    if (r) c[r.state]++
  }
  return c
}

const rateOf = (c: Tally) => (c.blocked + c.allowed ? c.blocked / (c.blocked + c.allowed) : null)
const pct = (r: number | null) => (r === null ? '—' : `${Math.round(r * 100)}%`)

const STATE_CLS: Record<Verdict['state'], string> = {
  blocked: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  allowed: 'bg-rose-50 text-rose-700 ring-rose-200',
  uncertain: 'bg-gray-50 text-gray-500 ring-gray-200',
}

function StatePill({ r }: { r: Result }) {
  const { t } = useI18n()
  if (!r) return <Skeleton w="3.5rem" />
  const detail =
    r.state === 'allowed'
      ? t('adblock.detail.allowed', { ms: r.ms })
      : r.state === 'blocked'
        ? t(r.how === 'instant' ? 'adblock.detail.instant' : 'adblock.detail.network', { ms: r.ms })
        : t(`adblock.detail.${r.why}`, { s: TIMEOUT / 1000 })
  return (
    <span
      title={detail}
      className={cx('inline-flex shrink-0 cursor-help items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ring-1 ring-inset', STATE_CLS[r.state])}
    >
      {t(`adblock.state.${r.state}`)}
    </span>
  )
}

function Bar({ c }: { c: Tally }) {
  const w = (n: number) => `${(n / c.total) * 100}%`
  return (
    <div className="flex h-2 w-full overflow-hidden rounded-full bg-gray-100">
      <div className="bg-emerald-500 transition-all" style={{ width: w(c.blocked) }} />
      <div className="bg-rose-400 transition-all" style={{ width: w(c.allowed) }} />
      <div className="bg-gray-300 transition-all" style={{ width: w(c.uncertain) }} />
    </div>
  )
}

export default function AdBlock() {
  const { t } = useI18n()
  const [results, setResults] = useState<Result[]>(() => ITEMS.map(() => null))
  const [offline, setOffline] = useState(false)
  const [running, setRunning] = useState(true)
  const [round, setRound] = useState(0)
  const [ctrl, setCtrl] = useState<AbortController | null>(null)

  useEffect(() => {
    const c = new AbortController()
    setCtrl(c)
    setResults(ITEMS.map(() => null))
    setOffline(false)
    setRunning(true)
    Promise.all(CONTROLS.map((u) => reachable(u, c.signal))).then((ok) => {
      if (!c.signal.aborted) setOffline(!ok.some(Boolean))
    })
    pool(
      ITEMS,
      6,
      async (it, i) => {
        const r = await probe(it.url, c.signal)
        if (!c.signal.aborted) setResults((prev) => prev.map((x, j) => (j === i ? r : x)))
      },
      c.signal,
    ).finally(() => {
      if (!c.signal.aborted) setRunning(false)
    })
    return () => c.abort()
  }, [round])

  const stop = () => {
    ctrl?.abort()
    setRunning(false)
  }

  const all = useMemo(() => tally(results, ITEMS.map((_, i) => i)), [results])
  const byCat = useMemo(
    () => Object.fromEntries(CATEGORIES.map((cat) => [cat, tally(results, ITEMS.flatMap((it, i) => (it.cat === cat ? [i] : [])))])) as Record<Category, Tally>,
    [results],
  )
  const done = all.blocked + all.allowed + all.uncertain
  const rate = rateOf(all)
  const verdict = rate === null ? null : rate >= 0.8 ? 'strong' : rate >= 0.4 ? 'partial' : rate > 0 ? 'weak' : 'none'
  const verdictCls = { strong: 'text-emerald-600', partial: 'text-amber-600', weak: 'text-rose-600', none: 'text-rose-600' }

  return (
    <>
      <PageHeader title={t('nav.adblock.title')}>{t('adblock.desc')}</PageHeader>

      <Card className="grid gap-6 p-5 md:grid-cols-[minmax(0,16rem)_1fr]">
        <div>
          <div className="text-xs text-gray-500">{t('adblock.rate')}</div>
          <div className={cx('mt-1 text-5xl font-bold tabular-nums', verdict ? verdictCls[verdict] : 'text-gray-300')}>{pct(rate)}</div>
          <div className="mt-2 text-sm font-medium">
            {running ? t('adblock.progress', { done, total: all.total }) : verdict && t(`adblock.verdict.${verdict}`)}
          </div>
          <div className="mt-1 text-xs text-gray-500">{t('adblock.counts', { blocked: all.blocked, allowed: all.allowed, uncertain: all.uncertain })}</div>
          <div className="mt-3 flex gap-3 text-xs">
            {running ? (
              <button type="button" onClick={stop} className="text-gray-500 hover:text-gray-900">
                {t('common.stop')}
              </button>
            ) : (
              <button type="button" onClick={() => setRound((r) => r + 1)} className="text-gray-500 hover:text-gray-900">
                {t('common.rerun')}
              </button>
            )}
          </div>
        </div>
        <div className="space-y-3">
          {CATEGORIES.map((cat) => (
            <div key={cat}>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                <span>{t(`adblock.cat.${cat}`)}</span>
                <span className="text-xs text-gray-500 tabular-nums">
                  {byCat[cat].blocked}/{byCat[cat].total} · <span className="font-semibold text-gray-900">{pct(rateOf(byCat[cat]))}</span>
                </span>
              </div>
              <Bar c={byCat[cat]} />
            </div>
          ))}
          <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-gray-500">
            <span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-emerald-500" />{t('adblock.state.blocked')}</span>
            <span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-rose-400" />{t('adblock.state.allowed')}</span>
            <span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-gray-300" />{t('adblock.state.uncertain')}</span>
          </div>
        </div>
      </Card>

      {offline && <p className="mt-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-700">{t('adblock.offline')}</p>}

      <div className="mt-6 grid gap-4 md:grid-cols-2">
        {CATEGORIES.map((cat) => (
          <Card key={cat} className="overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-gray-100 bg-gray-50 px-4 py-2.5">
              <h2 className="text-sm font-semibold">{t(`adblock.cat.${cat}`)}</h2>
              <span className="text-xs text-gray-500 tabular-nums">{pct(rateOf(byCat[cat]))}</span>
            </div>
            <ul className="divide-y divide-gray-100">
              {ITEMS.map((it, i) =>
                it.cat !== cat ? null : (
                  <li key={it.url} className="flex items-center justify-between gap-3 px-4 py-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm">{it.name}</div>
                      <div className="truncate font-mono text-xs text-gray-400" title={it.url}>{it.host}</div>
                    </div>
                    <StatePill r={results[i]} />
                  </li>
                ),
              )}
            </ul>
          </Card>
        ))}
      </div>

      <p className="mt-4 text-xs leading-relaxed text-gray-500">{t('adblock.note')}</p>
    </>
  )
}
