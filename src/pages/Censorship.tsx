import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Card, Flag, PageHeader, Skeleton, cx } from '../components/ui'
import { useI18n } from '../i18n'
import { lookup, parseHost, WINDOWS, type Country, type Method, type Progress, type Tier } from '../lib/censorship'
import { useAsync } from '../lib/hooks'

const EXAMPLES = ['wikipedia.org', 'bbc.com', 'x.com', 'telegram.org']

/** Fewer countries than this is too thin a sample for an all-clear. */
const SPARSE_COUNTRIES = 5

const TIER_CLS: Record<Exclude<Tier, 'ok'>, string> = {
  confirmed: 'bg-rose-50 text-rose-700 ring-rose-200',
  likely: 'bg-amber-50 text-amber-700 ring-amber-200',
  signs: 'bg-sky-50 text-sky-700 ring-sky-200',
}
const BAR_CLS: Record<Exclude<Tier, 'ok'>, string> = {
  confirmed: 'bg-rose-500',
  likely: 'bg-amber-500',
  signs: 'bg-sky-500',
}

function Chip({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded-full border border-gray-200 px-2 py-0.5 font-mono text-xs text-gray-700 hover:bg-gray-50">
      {children}
    </button>
  )
}

function FlaggedRow({ c }: { c: Country }) {
  const { t, locale, region } = useI18n()
  const tier = c.tier as Exclude<Tier, 'ok'>
  const pct = Math.round(c.share * 100)
  const methods = (Object.entries(c.methods) as Array<[Method, number]>).sort((a, b) => b[1] - a[1])
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium">
          <Flag cc={c.cc} />
          {region(c.cc)}
        </span>
        <span className={cx('inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ring-1 ring-inset', TIER_CLS[tier])}>
          {t(`cen.tier.${tier}`)}
        </span>
        <span className="ml-auto text-xs whitespace-nowrap text-gray-500">
          {t('cen.share', { pct })} · {t('cen.measurements', { n: c.measurements.toLocaleString(locale) })}
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-100" aria-hidden>
        <div className={cx('h-full rounded-full', BAR_CLS[tier])} style={{ width: `${Math.max(pct, 2)}%` }} />
      </div>
      {methods.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {methods.map(([m, n]) => (
            <span key={m} className="rounded-md bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600" title={t('cen.measurements', { n: n.toLocaleString(locale) })}>
              {t(`cen.method.${m}`)}
            </span>
          ))}
        </div>
      )}
    </li>
  )
}

export default function Censorship() {
  const { t, locale, region } = useI18n()
  const [params, setParams] = useSearchParams()
  const q = (params.get('q') ?? '').trim()
  const host = q ? parseHost(q) : null
  const [input, setInput] = useState(q)
  const [progress, setProgress] = useState<Progress | null>(null)

  useEffect(() => setInput(q), [q])

  const go = (v: string) => {
    const s = v.trim()
    setInput(s)
    setParams(s ? { q: s } : {})
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    go(input)
  }

  const res = useAsync(host ? (s) => lookup(host, s, setProgress) : null, [host])
  const data = res.data

  const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC', month: 'short', day: 'numeric' })

  const flagged = data?.countries.filter((c) => c.tier !== 'ok') ?? []
  // Best-sampled first: these are the countries whose all-clear means the most.
  const clear = (data?.countries.filter((c) => c.tier === 'ok') ?? []).sort((a, b) => b.measurements - a.measurements)
  const total = data?.countries.length ?? 0
  const sparse = total > 0 && total < SPARSE_COUNTRIES
  const measurements = data?.countries.reduce((s, c) => s + c.measurements, 0) ?? 0

  const summary = !data
    ? ''
    : sparse
      ? flagged.length > 0
        ? t('cen.sum.sparseFlagged', { total, n: flagged.length, days: data.days })
        : t('cen.sum.sparseClean', { total, m: measurements.toLocaleString(locale), days: data.days })
      : flagged.length > 0
        ? t('cen.sum.flagged', { n: flagged.length, total, days: data.days })
        : t('cen.sum.clean', { total, days: data.days })
  const summaryCls = flagged.some((c) => c.tier !== 'signs')
    ? 'border-rose-200 bg-rose-50 text-rose-800'
    : flagged.length > 0
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : sparse
        ? 'border-sky-200 bg-sky-50 text-sky-800'
        : 'border-emerald-200 bg-emerald-50 text-emerald-800'

  return (
    <>
      <PageHeader title={t('nav.cen.title')}>{t('cen.desc')}</PageHeader>

      <Card className="mb-4 p-4">
        <form onSubmit={onSubmit} className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t('cen.placeholder')}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-sm outline-none focus:border-blue-500"
          />
          <button type="submit" disabled={!input.trim() || res.loading} className="shrink-0 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            {t('cen.submit')}
          </button>
        </form>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
          <span className="mr-0.5">{t('calc.examples')}</span>
          {EXAMPLES.map((ex) => (
            <Chip key={ex} onClick={() => go(ex)}>
              {ex}
            </Chip>
          ))}
        </div>
      </Card>

      {q && !host && (
        <Card className="p-4 text-sm">
          <p className="text-red-500">{t('cen.invalid', { q })}</p>
        </Card>
      )}

      {host && res.loading && (
        <Card className="p-4">
          <div className="grid gap-3">
            <Skeleton w="12rem" />
            <Skeleton w="20rem" />
            <Skeleton w="16rem" />
          </div>
          <p className="mt-3 text-xs text-gray-500" aria-live="polite">
            {progress && `${t('cen.loading', { host: progress.host, days: progress.days })} `}
            {t('cen.loadingHint')}
          </p>
        </Card>
      )}

      {host && !res.loading && res.error && (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
          <p className="text-red-500">{t('cen.err')}</p>
          <button type="button" onClick={res.retry} className="shrink-0 rounded-lg border border-gray-200 px-3 py-1.5 hover:bg-gray-50">
            {t('common.retry')}
          </button>
        </Card>
      )}

      {host && !res.loading && data && (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-500">
            <span className="font-mono text-gray-900">{data.domain}</span>
            <span className="text-xs">
              {day(data.since)} → {day(data.until)}
            </span>
            <a href={`https://explorer.ooni.org/domain/${data.hosts[0]}`} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-600 hover:underline">
              {t('cen.explorer')}
            </a>
          </div>

          {total === 0 ? (
            <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2.5 text-sm leading-relaxed text-sky-800">{t('cen.noData', { days: data.days })}</p>
          ) : (
            <>
              <p className={cx('rounded-lg border px-3 py-2.5 text-sm leading-relaxed', summaryCls)}>{summary}</p>

              {flagged.length > 0 && (
                <Card className="mt-4 overflow-hidden">
                  <h2 className="border-b border-gray-200 bg-gray-50 px-4 py-2.5 text-sm font-semibold">{t('cen.flaggedTitle')}</h2>
                  <ul className="divide-y divide-gray-100">
                    {flagged.map((c) => (
                      <FlaggedRow key={c.cc} c={c} />
                    ))}
                  </ul>
                </Card>
              )}

              {clear.length > 0 && (
                <Card className="mt-4">
                  <details>
                    <summary className="cursor-pointer px-4 py-3 text-sm font-semibold select-none">{t('cen.clearTitle', { n: clear.length })}</summary>
                    <ul className="flex flex-wrap gap-1.5 border-t border-gray-100 px-4 py-3">
                      {clear.map((c) => (
                        <li key={c.cc} className="rounded-md bg-gray-50 px-2 py-1 text-xs text-gray-700" title={`${t('cen.share', { pct: Math.round(c.share * 100) })} · ${t('cen.measurements', { n: c.measurements.toLocaleString(locale) })}`}>
                          <Flag cc={c.cc} className="mr-1" />
                          {region(c.cc)}
                          <span className="ml-1.5 text-gray-400">{c.measurements.toLocaleString(locale)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                </Card>
              )}
            </>
          )}

          {(data.days < WINDOWS[0] || data.partial) && (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-700">
              {[data.days < WINDOWS[0] && t('cen.shortened', { full: WINDOWS[0], days: data.days }), data.partial && t('cen.partial')].filter(Boolean).join(' ')}
            </p>
          )}

          <p className="mt-4 text-xs leading-relaxed text-gray-500">
            {t('cen.note')}{' '}
            <a href="https://ooni.org/about/" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
              OONI
            </a>
          </p>
        </>
      )}
    </>
  )
}
