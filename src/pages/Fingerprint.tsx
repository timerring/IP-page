import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Card, CopyButton, PageHeader, Skeleton, cx } from '../components/ui'
import { useI18n } from '../i18n'
import { FONT_CANDIDATES, collect, type FieldValue, type Fingerprint, type FpItem, type Power } from '../lib/fingerprint'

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

function ItemCard({ it }: { it: FpItem }) {
  const { t } = useI18n()
  return (
    <Card className="flex flex-col p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t(`fp.item.${it.id}`)}</h3>
        <div className="flex items-center gap-1.5">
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
    </Card>
  )
}

export default function FingerprintPage() {
  const { t } = useI18n()
  const [fp, setFp] = useState<Fingerprint | null>(null)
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
      </Card>

      {POWERS.map((power) => (
        <section key={power} className="mt-8">
          <div className="mb-3 flex items-center gap-2">
            <h2 className="text-base font-semibold">{t(`fp.power.${power}`)}</h2>
            <Pill cls={POWER_CLS[power]}>{t(`fp.powerTag.${power}`)}</Pill>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {fp
              ? fp.items.filter((it) => it.power === power).map((it) => <ItemCard key={it.id} it={it} />)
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

      <p className="mt-6 text-xs leading-relaxed text-gray-500">{t('fp.note')}</p>
    </>
  )
}
