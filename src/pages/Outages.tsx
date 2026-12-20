import { useMemo, useState } from 'react'
import { Card, ErrorText, Flag, PageHeader, Skeleton, cx } from '../components/ui'
import { useI18n, type Key, type Locale } from '../i18n'
import { useAsync } from '../lib/hooks'

interface OutageEvent {
  kind: 'outage' | 'anomaly'
  id: string
  startDate: string
  endDate: string | null
  locations: string[]
  asns: Array<{ asn: number; name: string }>
  origins: string[]
  cause: string | null
  level: string | null
  description: string | null
  scope: string | null
  url: string | null
}

interface Feed {
  events: OutageEvent[]
  partial: boolean
  updatedAt: string
}

class NotConfiguredError extends Error {}

async function loadFeed(signal: AbortSignal): Promise<Feed> {
  const res = await fetch('/api/outages', { signal })
  if (res.status === 503) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    if (body?.error === 'not_configured') throw new NotConfiguredError()
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const feed = (await res.json()) as Feed
  if (!Array.isArray(feed?.events)) throw new Error('Unexpected response')
  return feed
}

const CAUSES = [
  'GOVERNMENT_DIRECTED',
  'POWER_OUTAGE',
  'CABLE_CUT',
  'TECHNICAL_PROBLEM',
  'MECHANICAL',
  'UNKNOWN',
  'WEATHER',
  'FIRE',
  'CYBERATTACK',
  'NATURAL_DISASTER',
  'MAINTENANCE',
  'MILITARY_ACTION',
  'SOFTWARE',
  'NETWORK_PROBLEM',
] as const
const LEVELS = ['NATIONWIDE', 'REGIONAL', 'NETWORK', 'PLATFORM'] as const

/** Fallback for enum values Radar adds later: "CABLE_CUT" → "Cable Cut" */
const titleCase = (token: string) =>
  token
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')

const FILTERS = ['all', 'ongoing', 'outage', 'anomaly'] as const
type Filter = (typeof FILTERS)[number]

const KIND_CLS: Record<OutageEvent['kind'], string> = {
  outage: 'bg-rose-50 text-rose-700 ring-rose-200',
  anomaly: 'bg-amber-50 text-amber-700 ring-amber-200',
}

const PAGE = 20

function relativeTime(iso: string, locale: Locale): string {
  const diff = Date.parse(iso) - Date.now()
  const abs = Math.abs(diff)
  const [value, unit]: [number, Intl.RelativeTimeFormatUnit] =
    abs < 3_600_000 ? [diff / 60_000, 'minute'] : abs < 86_400_000 ? [diff / 3_600_000, 'hour'] : [diff / 86_400_000, 'day']
  try {
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(Math.round(value), unit)
  } catch {
    return new Date(iso).toLocaleString(locale)
  }
}

function EventItem({ e }: { e: OutageEvent }) {
  const { t, locale, region } = useI18n()

  const duration = (ms: number) => {
    const min = Math.max(1, Math.round(ms / 60_000))
    const d = Math.floor(min / 1440)
    const h = Math.floor((min % 1440) / 60)
    const m = min % 60
    const parts = d > 0 ? [t('out.dur.d', { n: d }), h > 0 && t('out.dur.h', { n: h })] : h > 0 ? [t('out.dur.h', { n: h }), m > 0 && t('out.dur.m', { n: m })] : [t('out.dur.m', { n: m })]
    return parts.filter(Boolean).join(' ')
  }

  const subject = (() => {
    if (e.locations.length > 0) {
      const first = region(e.locations[0])
      return e.locations.length > 1 ? t('out.multiCountry', { total: e.locations.length, first }) : first
    }
    if (e.asns.length > 0) return e.asns.map((a) => (a.name ? `AS${a.asn} ${a.name}` : `AS${a.asn}`)).join(t('common.listSep'))
    if (e.origins.length > 0) return e.origins.join(t('common.listSep'))
    return e.scope ?? '—'
  })()

  // Networks are worth a second line only when a country already took the subject line.
  const networks = e.locations.length > 0 ? e.asns : []

  const meta = [
    e.cause && ((CAUSES as readonly string[]).includes(e.cause) ? t(`out.cause.${e.cause}` as Key) : titleCase(e.cause)),
    e.level && ((LEVELS as readonly string[]).includes(e.level) ? t(`out.level.${e.level}` as Key) : titleCase(e.level)),
    e.locations.length > 0 && e.scope,
  ].filter(Boolean)

  const start = new Date(e.startDate)
  const end = e.endDate ? new Date(e.endDate) : null
  const absolute = end ? `${start.toLocaleString(locale)} → ${end.toLocaleString(locale)}` : start.toLocaleString(locale)

  return (
    <li className="px-4 py-3.5">
      <div className="flex items-center justify-between gap-3">
        <span className={cx('inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ring-1 ring-inset', KIND_CLS[e.kind])}>
          {t(`out.kind.${e.kind}`)}
        </span>
        {end ? (
          <span className="shrink-0 text-xs text-emerald-600">{t('out.ended')}</span>
        ) : (
          <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-amber-600">
            <span className="size-1.5 animate-pulse rounded-full bg-amber-500" aria-hidden />
            {t('out.ongoing')}
          </span>
        )}
      </div>

      <div className="mt-2 font-medium break-words">
        <Flag cc={e.locations[0]} />
        {subject}
      </div>
      {networks.length > 0 && (
        <div className="mt-0.5 text-xs break-words text-gray-500">
          {networks.map((a) => (a.name ? `AS${a.asn} ${a.name}` : `AS${a.asn}`)).join(t('common.listSep'))}
        </div>
      )}
      {meta.length > 0 && <div className="mt-1 text-sm text-gray-700">{meta.join(' · ')}</div>}
      {e.description && (
        <p className="mt-1 text-sm leading-relaxed break-words text-gray-500" lang="en">
          {e.description}
        </p>
      )}

      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-400">
        <span title={absolute}>
          {t('out.started', { time: relativeTime(e.startDate, locale) })}
          {end && ` · ${t('out.lasted', { duration: duration(end.getTime() - start.getTime()) })}`}
        </span>
        {e.url && (
          <a href={e.url} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
            {t('out.source')}
          </a>
        )}
      </div>
    </li>
  )
}

export default function Outages() {
  const { t, locale } = useI18n()
  const { data, error, loading, retry } = useAsync(loadFeed, [])
  const [filter, setFilter] = useState<Filter>('all')
  const [shown, setShown] = useState(PAGE)

  const events = useMemo(() => {
    const all = data?.events ?? []
    if (filter === 'ongoing') return all.filter((e) => !e.endDate)
    if (filter === 'outage' || filter === 'anomaly') return all.filter((e) => e.kind === filter)
    return all
  }, [data, filter])

  const ongoing = data?.events.filter((e) => !e.endDate).length ?? 0

  return (
    <>
      <PageHeader title={t('nav.outages.title')}>{t('out.desc')}</PageHeader>

      {error instanceof NotConfiguredError ? (
        <Card className="p-5 text-sm leading-relaxed text-gray-600">{t('out.notConfigured')}</Card>
      ) : error ? (
        <Card className="flex items-center justify-between gap-3 p-5 text-sm">
          <ErrorText>{t('common.failedWith', { msg: error.message })}</ErrorText>
          <button type="button" onClick={retry} className="shrink-0 rounded-lg border border-gray-200 px-3 py-1.5 hover:bg-gray-50">
            {t('common.retry')}
          </button>
        </Card>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex flex-wrap gap-1" role="tablist">
              {FILTERS.map((f) => (
                <button
                  key={f}
                  type="button"
                  role="tab"
                  aria-selected={filter === f}
                  onClick={() => {
                    setFilter(f)
                    setShown(PAGE)
                  }}
                  className={cx(
                    'rounded-full px-3 py-1 text-sm transition-colors',
                    filter === f ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100',
                  )}
                >
                  {t(`out.filter.${f}`)}
                </button>
              ))}
            </div>
            <div className="text-xs text-gray-500">
              {loading || !data ? (
                <Skeleton w="12rem" />
              ) : (
                <>
                  {t('out.count', { n: data.events.length, ongoing })}
                  {' · '}
                  <span title={new Date(data.updatedAt).toLocaleString(locale)}>{t('out.updated', { time: relativeTime(data.updatedAt, locale) })}</span>
                </>
              )}
            </div>
          </div>

          {data?.partial && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">{t('out.partial')}</p>}

          <Card className="overflow-hidden">
            {loading || !data ? (
              <ul className="divide-y divide-gray-100">
                {Array.from({ length: 6 }, (_, i) => (
                  <li key={i} className="space-y-2 px-4 py-3.5">
                    <Skeleton w="6rem" />
                    <div>
                      <Skeleton w="12rem" />
                    </div>
                    <div>
                      <Skeleton w="70%" />
                    </div>
                  </li>
                ))}
              </ul>
            ) : events.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-gray-500">{t(data.events.length === 0 ? 'out.quiet' : 'out.empty')}</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {events.slice(0, shown).map((e) => (
                  <EventItem key={e.id} e={e} />
                ))}
              </ul>
            )}
          </Card>

          {events.length > shown && (
            <div className="mt-3 text-center">
              <button type="button" onClick={() => setShown((n) => n + PAGE)} className="rounded-lg border border-gray-200 px-4 py-1.5 text-sm hover:bg-gray-50">
                {t('out.showMore', { n: events.length - shown })}
              </button>
            </div>
          )}

          <p className="mt-4 text-xs leading-relaxed text-gray-500">
            {t('out.note')}{' '}
            <a href="https://radar.cloudflare.com/outage-center" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
              Cloudflare Radar
            </a>
          </p>
        </>
      )}
    </>
  )
}
