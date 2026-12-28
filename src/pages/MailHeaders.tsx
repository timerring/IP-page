import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Card, Flag, PageHeader, cx } from '../components/ui'
import { useI18n, type Key } from '../i18n'
import { useGeo } from '../lib/hooks'
import { isPrivateIP } from '../lib/ip'
import { SAMPLE, analyze, formatDuration, type Alignment, type AuthResult, type Hop } from '../lib/mailHeaders'

/** A step that took at least this long is highlighted */
const SLOW_SECONDS = 60

const GOOD = new Set(['pass'])
const BAD = new Set(['fail', 'softfail', 'permerror', 'policy', 'hardfail'])

function resultTone(result: string) {
  return GOOD.has(result) ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : BAD.has(result) ? 'bg-rose-50 text-rose-700 ring-rose-200' : 'bg-amber-50 text-amber-700 ring-amber-200'
}

function AuthRow({ r }: { r: AuthResult }) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5 first:pt-0 last:pb-0">
      <span className="w-14 shrink-0 text-sm font-semibold uppercase">{r.method}</span>
      <span className={cx('rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', resultTone(r.result))}>{r.result}</span>
      <span className="min-w-0 flex-1 text-xs leading-relaxed break-all text-gray-600">
        {r.props.length > 0 && <span className="font-mono">{r.props.join('  ')}</span>}
        {r.comment && <span className="block text-gray-500">{r.comment}</span>}
      </span>
    </li>
  )
}

/** Location of a public address; private ones never leave the browser */
function IpInfo({ ip }: { ip: string }) {
  const { t } = useI18n()
  const priv = isPrivateIP(ip)
  const { data } = useGeo(priv ? null : ip)
  return (
    <div className="text-xs text-gray-500">
      {priv ? (
        <>
          <span className="font-mono">{ip}</span> · {t('mh.private')}
        </>
      ) : (
        <>
          <Link to={`/query?ip=${encodeURIComponent(ip)}`} className="font-mono text-blue-600 hover:underline">
            {ip}
          </Link>
          {data && (
            <span className="ml-2">
              <Flag cc={data.countryCode} />
              {data.geoString}
            </span>
          )}
        </>
      )}
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-0.5 text-sm break-words">{children}</div>
    </div>
  )
}

const ALIGN_TONE: Record<Alignment, string> = { aligned: 'bg-emerald-500', mismatch: 'bg-rose-500', absent: 'bg-gray-400' }

const td = 'px-4 py-2.5 align-top'

function HopRow({ hop, n, locale }: { hop: Hop; n: number; locale: string }) {
  const { t } = useI18n()
  const slow = hop.delay != null && hop.delay >= SLOW_SECONDS
  return (
    <tr>
      <td className={cx(td, 'text-gray-500 tabular-nums')}>{n}</td>
      <td className={td}>
        <div className="font-mono text-sm break-all">{hop.from ?? (hop.ip ? '' : '—')}</div>
        {hop.ip && <IpInfo ip={hop.ip} />}
      </td>
      <td className={cx(td, 'font-mono text-sm break-all')}>{hop.by ?? '—'}</td>
      <td className={cx(td, 'whitespace-nowrap')}>
        {hop.with ?? '—'}
        {hop.tls && <span className="ml-2 rounded-full bg-emerald-50 px-1.5 py-0.5 text-xs text-emerald-700 ring-1 ring-emerald-200 ring-inset">{t('mh.tls')}</span>}
      </td>
      <td className={cx(td, 'text-xs whitespace-nowrap text-gray-600 tabular-nums')}>{hop.date ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium' }).format(hop.date) : '—'}</td>
      <td className={cx(td, 'whitespace-nowrap tabular-nums', slow && 'font-semibold text-amber-600', hop.delay != null && hop.delay < 0 && 'text-gray-500')}>
        {hop.delay == null ? '—' : formatDuration(hop.delay)}
        {hop.delay != null && hop.delay < 0 && <span className="ml-1 text-xs">({t('mh.skew')})</span>}
      </td>
    </tr>
  )
}

export default function MailHeaders() {
  const { t, locale } = useI18n()
  const [text, setText] = useState('')
  const [raw, setRaw] = useState('')
  const a = useMemo(() => (raw.trim() ? analyze(raw) : null), [raw])
  const recognised = a && (a.hops.length > 0 || a.sender.from || a.auth)

  const run = (v: string) => {
    setText(v)
    setRaw(v)
  }
  const btn = 'rounded-lg border border-gray-200 px-3 py-2 text-sm hover:bg-gray-50 disabled:opacity-50'

  const slowest = a?.hops.reduce<{ n: number; delay: number } | null>((best, h, i) => (h.delay != null && h.delay >= SLOW_SECONDS && (!best || h.delay > best.delay) ? { n: i + 1, delay: h.delay } : best), null)
  const s = a?.sender
  const fields: Array<[Key, string | undefined]> = s
    ? [
        ['mh.f.from', s.from],
        ['mh.f.to', s.to],
        ['mh.f.subject', s.subject],
        ['mh.f.date', s.date],
        ['mh.f.returnPath', s.returnPath],
        ['mh.f.replyTo', s.replyTo],
        ['mh.f.messageId', s.messageId],
        ['mh.f.mailer', s.mailer],
      ]
    : []
  const selector = a?.signatures.find((x) => a.fromDomain && (x.domain === a.fromDomain || x.domain.endsWith(`.${a.fromDomain}`) || a.fromDomain.endsWith(`.${x.domain}`)))?.selector
  const replyDiffers = s?.replyTo && s.from && /@([^>\s]+)/.exec(s.replyTo)?.[1].toLowerCase() !== a?.fromDomain

  return (
    <>
      <PageHeader title={t('nav.mailHdr.title')}>{t('mh.desc')}</PageHeader>

      <Card className="mb-4 p-4">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('mh.placeholder')}
          aria-label={t('mh.placeholder')}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          rows={9}
          className="block w-full resize-y rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-xs leading-relaxed outline-none focus:border-blue-500"
        />
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" onClick={() => setRaw(text)} disabled={!text.trim()} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            {t('mh.analyze')}
          </button>
          <button type="button" onClick={() => run(SAMPLE)} className={btn}>
            {t('mh.sample')}
          </button>
          <button type="button" onClick={() => run('')} disabled={!text && !raw} className={btn}>
            {t('mh.clear')}
          </button>
        </div>
        {a && !recognised && <p className="mt-2 text-xs text-red-500">{t('mh.empty')}</p>}
      </Card>

      {a && recognised && s && (
        <>
          <Card className="p-5">
            <h2 className="text-base font-semibold">{t('mh.sum.title')}</h2>
            <div className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {fields
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <Field key={k} label={t(k)}>
                    {v}
                  </Field>
                ))}
              {s.originIp && (
                <Field label={t('mh.f.originIp')}>
                  <IpInfo ip={s.originIp} />
                </Field>
              )}
            </div>
            {replyDiffers && <p className="mt-3 text-xs text-amber-600">{t('mh.replyDiffers')}</p>}
          </Card>

          <Card className="mt-4 p-5">
            <h2 className="text-base font-semibold">{t('mh.auth.title')}</h2>
            {a.auth ? (
              <>
                <ul className="mt-3 divide-y divide-gray-100">
                  {a.auth.results.map((r, i) => (
                    <AuthRow key={i} r={r} />
                  ))}
                </ul>
                <p className="mt-3 text-xs text-gray-500">{a.auth.server ? t('mh.auth.by', { server: a.auth.server, header: a.auth.source }) : t('mh.auth.byHeader', { header: a.auth.source })}</p>
              </>
            ) : (
              <p className="mt-3 text-sm text-gray-600">{t('mh.auth.none')}</p>
            )}
            {a.fromDomain && (
              <ul className="mt-3 space-y-1.5 border-t border-gray-100 pt-3 text-sm">
                <li className="flex gap-2">
                  <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', ALIGN_TONE[a.dkimAlignment])} aria-hidden />
                  <span className="min-w-0 break-words">{t(`mh.align.dkim.${a.dkimAlignment}`, { domain: [...new Set(a.signatures.map((x) => x.domain))].join(', '), from: a.fromDomain })}</span>
                </li>
                <li className="flex gap-2">
                  <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', ALIGN_TONE[a.spfAlignment])} aria-hidden />
                  <span className="min-w-0 break-words">{t(`mh.align.spf.${a.spfAlignment}`, { domain: a.returnPathDomain ?? '', from: a.fromDomain })}</span>
                </li>
              </ul>
            )}
            {a.fromDomain && (
              <p className="mt-3 text-sm">
                <Link className="text-blue-600 hover:underline" to={`/mail-check?domain=${encodeURIComponent(a.fromDomain)}${selector ? `&selector=${encodeURIComponent(selector)}` : ''}`}>
                  {t('mh.align.check', { domain: a.fromDomain })}
                </Link>
              </p>
            )}
            <p className="mt-3 text-xs leading-relaxed text-gray-500">{t('mh.auth.note')}</p>
          </Card>

          <Card className="mt-4 overflow-hidden">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 pt-5 pb-3">
              <h2 className="text-base font-semibold">{t('mh.hops.title')}</h2>
              {a.hops.length > 0 && (
                <span className="text-xs text-gray-500">
                  {a.totalSeconds != null ? t('mh.hops.count', { n: a.hops.length, time: formatDuration(a.totalSeconds) }) : t('mh.hops.countOnly', { n: a.hops.length })}
                </span>
              )}
            </div>
            {a.hops.length ? (
              <div className="overflow-x-auto border-t border-gray-200">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 bg-gray-50 text-left">
                      {(['mh.col.hop', 'mh.col.from', 'mh.col.by', 'mh.col.with', 'mh.col.time', 'mh.col.delay'] as const).map((k) => (
                        <th key={k} className="px-4 py-2.5 font-semibold whitespace-nowrap">
                          {t(k)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {a.hops.map((h, i) => (
                      <HopRow key={i} hop={h} n={i + 1} locale={locale} />
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="border-t border-gray-100 px-5 py-4 text-sm text-gray-600">{t('mh.hops.none')}</p>
            )}
            {slowest && <p className="border-t border-gray-100 px-5 py-3 text-sm text-amber-600">{t('mh.slowest', { n: slowest.n, time: formatDuration(slowest.delay) })}</p>}
          </Card>
        </>
      )}

      <div className="mt-4 space-y-1 text-xs leading-relaxed text-gray-500">
        <p>{t('mh.hops.note')}</p>
        <p>{t('mh.geo.note')}</p>
      </div>
    </>
  )
}
