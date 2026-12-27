import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Card, CopyButton, ErrorText, PageHeader, Skeleton, cx } from '../components/ui'
import { useI18n } from '../i18n'
import { FONT_CANDIDATES, collect, type FieldValue, type Fingerprint, type FpItem, type Power } from '../lib/fingerprint'
import { diffBaseline, loadBaseline, saveBaseline, toBaseline, type Baseline, type ItemDiff } from '../lib/fpBaseline'
import { useAsync } from '../lib/hooks'
import { compare, fetchServerView, readBrowserView, type CompareRow } from '../lib/serverView'

const POWERS: Power[] = ['high', 'medium', 'low']

const POWER_CLS: Record<Power, string> = {
  high: 'bg-rose-50 text-rose-700 ring-rose-200',
  medium: 'bg-amber-50 text-amber-700 ring-amber-200',
  low: 'bg-gray-50 text-gray-600 ring-gray-200',
}

function Pill({ cls, title, children }: { cls: string; title?: string; children: ReactNode }) {
  return (
    <span title={title} className={cx('inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ring-1 ring-inset', cls)}>
      {children}
    </span>
  )
}

function Value({ v }: { v: FieldValue }) {
  const { t } = useI18n()
  if (v === null) return <span className="text-gray-400">{t('fp.na')}</span>
  if (typeof v === 'boolean') return <>{t(v ? 'fp.yes' : 'fp.no')}</>
  return <>{v}</>
}

function ItemCard({ it, diff }: { it: FpItem; diff?: ItemDiff }) {
  const { t } = useI18n()
  return (
    <Card className={cx('flex flex-col p-4', diff && !diff.noise && 'ring-1 ring-amber-300')}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t(`fp.item.${it.id}`)}</h3>
        <div className="flex items-center gap-1.5">
          {diff && (
            <Pill cls={diff.noise ? 'bg-gray-50 text-gray-600 ring-gray-200' : 'bg-amber-50 text-amber-700 ring-amber-200'} title={t(diff.noise ? 'fp.base.noise.hint' : 'fp.base.changed.hint')}>
              {t('fp.base.changed')}
            </Pill>
          )}
          {it.stable !== undefined &&
            (it.stable ? (
              <Pill cls="bg-gray-50 text-gray-600 ring-gray-200" title={t('fp.stable.hint')}>{t('fp.stable')}</Pill>
            ) : (
              <Pill cls="bg-emerald-50 text-emerald-700 ring-emerald-200" title={t('fp.random.hint')}>{t('fp.random')}</Pill>
            ))}
          {it.hash && <span className="font-mono text-[11px] text-gray-400" title={t('fp.itemHash')}>{it.hash}</span>}
        </div>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-gray-500">{t(`fp.about.${it.id}`, { n: FONT_CANDIDATES.length })}</p>
      {it.image && <img src={it.image} alt="" className="mt-3 h-16 w-full max-w-[280px] rounded border border-gray-100 object-contain object-left" />}
      {it.fields.length > 0 && (
        <dl className="mt-3 space-y-1.5 text-sm">
          {it.fields.map(([f, v]) => (
            <div key={f} className="grid grid-cols-[minmax(0,9rem)_1fr] gap-3">
              <dt className="text-gray-500">{t(`fp.f.${f}`)}</dt>
              <dd className="min-w-0 font-mono text-xs leading-5 break-all">
                <Value v={v} />
                {diff?.fields.has(f) && (
                  <span className="mt-0.5 block text-gray-400">
                    <span className="font-sans">{t('fp.base.was')} </span>
                    <span className="line-through"><Value v={diff.fields.get(f) ?? null} /></span>
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {it.fonts && it.fonts.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1">
          {it.fonts.map((f) => (
            <span key={f} className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-700">
              {f}
            </span>
          ))}
        </div>
      )}
      {diff && (diff.fontsAdded.length > 0 || diff.fontsRemoved.length > 0) && (
        <div className="mt-2 space-y-0.5 text-xs text-gray-500">
          {diff.fontsAdded.length > 0 && <p>{t('fp.base.fontsAdded', { list: diff.fontsAdded.join(t('common.listSep')) })}</p>}
          {diff.fontsRemoved.length > 0 && <p>{t('fp.base.fontsRemoved', { list: diff.fontsRemoved.join(t('common.listSep')) })}</p>}
        </div>
      )}
    </Card>
  )
}

const CMP_LABEL = {
  userAgent: 'fp.f.userAgent',
  languages: 'fp.f.languages',
  platform: 'fp.f.platform',
  brands: 'fp.f.brands',
  mobile: 'fp.srv.mobile',
  dnt: 'fp.f.dnt',
  gpc: 'fp.f.gpc',
} as const

function CmpValue({ v, missing }: { v: CompareRow['browser']; missing: string }) {
  const { t } = useI18n()
  if (v === null) return <span className="text-gray-400">{missing}</span>
  if (typeof v === 'boolean') return <>{t(v ? 'fp.yes' : 'fp.no')}</>
  return <>{v}</>
}

/** The request as this site's server received it, next to what the page script reads for the same traits */
function ServerSection({ round }: { round: number }) {
  const { t } = useI18n()
  const { data, error, loading } = useAsync((s) => fetchServerView(s), [round])
  const rows = data ? compare(readBrowserView(), data) : []
  const mismatches = rows.filter((r) => r.match === false).length
  const conn = data?.connection
  const connRows: Array<[string, string | undefined]> = [
    [t('fp.srv.http'), conn?.httpProtocol],
    [t('fp.srv.tls'), conn?.tlsVersion],
    [t('fp.srv.cipher'), conn?.tlsCipher],
  ]

  return (
    <section className="mt-8">
      <h2 className="text-base font-semibold">{t('fp.srv.title')}</h2>
      <p className="mt-1 mb-3 text-xs leading-relaxed text-gray-500">{t('fp.srv.desc')}</p>

      {error ? (
        <Card className="p-4 text-sm">
          <ErrorText>{t('fp.srv.error', { err: error.message })}</ErrorText>
        </Card>
      ) : (
        <>
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
              <h3 className="text-sm font-semibold">{t('fp.srv.cmp')}</h3>
              {data &&
                (mismatches ? (
                  <Pill cls="bg-rose-50 text-rose-700 ring-rose-200">{t('fp.srv.mismatchN', { n: mismatches })}</Pill>
                ) : (
                  <Pill cls="bg-emerald-50 text-emerald-700 ring-emerald-200">{t('fp.srv.allMatch')}</Pill>
                ))}
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-y border-gray-200 bg-gray-50 text-left">
                    <th className="px-4 py-2 font-semibold whitespace-nowrap">{t('fp.srv.col.item')}</th>
                    <th className="px-4 py-2 font-semibold whitespace-nowrap">{t('fp.srv.col.browser')}</th>
                    <th className="px-4 py-2 font-semibold whitespace-nowrap">{t('fp.srv.col.server')}</th>
                    <th className="px-4 py-2 font-semibold whitespace-nowrap">{t('fp.srv.col.result')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {loading || !data
                    ? Array.from({ length: 4 }, (_, i) => (
                        <tr key={i}>
                          <td className="px-4 py-2.5" colSpan={4}><Skeleton w="60%" /></td>
                        </tr>
                      ))
                    : rows.map((r) => (
                        <tr key={r.id} className={cx(r.match === false && 'bg-rose-50/60')}>
                          <td className="px-4 py-2.5 align-top whitespace-nowrap text-gray-500">{t(CMP_LABEL[r.id])}</td>
                          <td className="min-w-[12rem] px-4 py-2.5 align-top font-mono text-xs leading-5 break-all"><CmpValue v={r.browser} missing={t('fp.na')} /></td>
                          <td className="min-w-[12rem] px-4 py-2.5 align-top font-mono text-xs leading-5 break-all"><CmpValue v={r.server} missing={t('fp.srv.notSent')} /></td>
                          <td className="px-4 py-2.5 align-top whitespace-nowrap">
                            {r.match === undefined ? (
                              <span className="text-gray-400">{t('fp.srv.r.na')}</span>
                            ) : r.match ? (
                              <span className="text-emerald-700">{t('fp.srv.r.match')}</span>
                            ) : (
                              <span className="font-medium text-rose-700">{t('fp.srv.r.mismatch')}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                </tbody>
              </table>
            </div>
          </Card>

          <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <Card className="p-4">
              <h3 className="text-sm font-semibold">{t('fp.srv.conn')}</h3>
              <dl className="mt-3 space-y-1.5 text-sm">
                {connRows.map(([k, v]) => (
                  <div key={k} className="grid grid-cols-[minmax(0,7rem)_1fr] gap-3">
                    <dt className="text-gray-500">{k}</dt>
                    <dd className="min-w-0 font-mono text-xs leading-5 break-all">
                      {loading || !data ? <Skeleton w="6rem" /> : v ?? <span className="text-gray-400">{t('fp.na')}</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            </Card>
            <Card className="p-4">
              <h3 className="text-sm font-semibold">{t('fp.srv.headers')}</h3>
              <dl className="mt-3 space-y-1.5 text-sm">
                {loading || !data
                  ? Array.from({ length: 5 }, (_, i) => <Skeleton key={i} w="80%" className="block" />)
                  : data.headers.map(([k, v]) => (
                      <div key={k} className="grid grid-cols-[minmax(0,11rem)_1fr] gap-3">
                        <dt className="font-mono text-xs leading-5 break-all text-gray-500">{k}</dt>
                        <dd className="min-w-0 font-mono text-xs leading-5 break-all">{v}</dd>
                      </div>
                    ))}
              </dl>
            </Card>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-gray-500">{t('fp.srv.note')}</p>
        </>
      )}
    </section>
  )
}

export default function FingerprintPage() {
  const { t, locale } = useI18n()
  const [fp, setFp] = useState<Fingerprint | null>(null)
  const [baseline, setBaseline] = useState<Baseline | null>(loadBaseline)
  const [saveFailed, setSaveFailed] = useState(false)
  const [round, setRound] = useState(0)
  const [prevId, setPrevId] = useState<string | null>(null)
  const last = useRef<string | null>(null)

  useEffect(() => {
    let alive = true
    setFp(null)
    collect().then((r) => {
      if (!alive) return
      setPrevId(last.current)
      last.current = r.id
      setFp(r)
    })
    return () => {
      alive = false
    }
  }, [round])

  const store = (b: Baseline | null) => {
    const ok = saveBaseline(b)
    setSaveFailed(!ok)
    if (ok) setBaseline(b)
  }

  const diffs = useMemo(() => (fp && baseline ? diffBaseline(fp, baseline) : []), [fp, baseline])
  const diffById = new Map(diffs.map((d) => [d.id, d]))
  const real = diffs.filter((d) => !d.noise)
  const names = (l: ItemDiff[]) => l.map((d) => t(`fp.item.${d.id}`)).join(t('common.listSep'))
  const savedAt = baseline && new Date(baseline.savedAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })

  const shortId = fp?.id.slice(0, 32).match(/.{4}/g)?.join(' ')
  const protList = fp?.protections.map((p) => t(`fp.prot.${p}`)).join(t('common.listSep'))

  return (
    <>
      <PageHeader title={t('nav.fp.title')}>{t('fp.desc')}</PageHeader>

      <Card className="p-5">
        <div className="text-xs text-gray-500">{t('fp.idLabel')}</div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {fp ? (
            <>
              <span className="font-mono text-xl font-semibold tracking-wide break-all sm:text-2xl" title={fp.id}>
                {shortId}
              </span>
              <CopyButton text={fp.id} />
            </>
          ) : (
            <Skeleton w="20rem" h="1.75rem" className="max-w-full" />
          )}
        </div>
        {fp && (
          <>
            <p className={cx('mt-3 text-sm font-medium', fp.protections.length ? 'text-emerald-700' : 'text-amber-700')}>
              {fp.protections.length ? t('fp.prot.some', { list: protList ?? '' }) : t('fp.prot.none')}
            </p>
            {prevId && (
              <p className="mt-1 text-xs text-gray-500">{prevId === fp.id ? t('fp.same') : t('fp.changed')}</p>
            )}
          </>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
          <span>{t('fp.local')}</span>
          <button type="button" disabled={!fp} onClick={() => setRound((r) => r + 1)} className="hover:text-gray-900 disabled:opacity-50">
            {t('fp.recompute')}
          </button>
        </div>

        <div className="mt-4 border-t border-gray-100 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h2 className="text-sm font-semibold">{t('fp.base.title')}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" disabled={!fp} onClick={() => fp && store(toBaseline(fp))} className="rounded-lg border border-gray-200 px-3 py-1 text-xs font-medium hover:bg-gray-50 disabled:opacity-50">
                {t(baseline ? 'fp.base.update' : 'fp.base.set')}
              </button>
              {baseline && (
                <button type="button" onClick={() => store(null)} className="rounded-lg border border-gray-200 px-3 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50">
                  {t('fp.base.clear')}
                </button>
              )}
            </div>
          </div>
          {saveFailed && <p className="mt-2 text-xs text-rose-700">{t('fp.base.saveFailed')}</p>}
          {baseline ? (
            <>
              <p className="mt-2 text-xs text-gray-500">
                {t('fp.base.saved', { time: savedAt ?? '' })} · <span className="font-mono" title={baseline.id}>{baseline.id.slice(0, 16).match(/.{4}/g)?.join(' ')}</span>
              </p>
              {fp &&
                (real.length ? (
                  <p className="mt-1 text-sm font-medium text-amber-700">{t('fp.base.diffN', { n: real.length, list: names(real) })}</p>
                ) : diffs.length ? (
                  <p className="mt-1 text-sm font-medium text-emerald-700">{t('fp.base.noiseOnly', { list: names(diffs) })}</p>
                ) : (
                  <p className="mt-1 text-sm font-medium text-emerald-700">{t('fp.base.same')}</p>
                ))}
            </>
          ) : (
            <p className="mt-2 text-xs leading-relaxed text-gray-500">{t('fp.base.hint')}</p>
          )}
        </div>
      </Card>

      {POWERS.map((power) => (
        <section key={power} className="mt-8">
          <div className="mb-3 flex items-center gap-2">
            <h2 className="text-base font-semibold">{t(`fp.power.${power}`)}</h2>
            <Pill cls={POWER_CLS[power]}>{t(`fp.powerTag.${power}`)}</Pill>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {fp
              ? fp.items.filter((it) => it.power === power).map((it) => <ItemCard key={it.id} it={it} diff={diffById.get(it.id)} />)
              : Array.from({ length: power === 'low' ? 3 : 4 }, (_, i) => (
                  <Card key={i} className="p-4">
                    <Skeleton w="6rem" />
                    <Skeleton w="100%" className="mt-3 block" />
                    <Skeleton w="70%" className="mt-2 block" />
                  </Card>
                ))}
          </div>
        </section>
      ))}

      <ServerSection round={round} />

      <p className="mt-6 text-xs leading-relaxed text-gray-500">{t('fp.note')}</p>
    </>
  )
}
