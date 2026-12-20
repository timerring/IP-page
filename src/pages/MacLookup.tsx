import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Card, CopyButton, Flag, PageHeader, Skeleton, Table, cx, td } from '../components/ui'
import { useI18n } from '../i18n'
import { useAsync } from '../lib/hooks'
import {
  anatomy,
  bitReversed,
  blockRange,
  lookupVendor,
  notations,
  ouiMeta,
  parseMacList,
  type Anatomy,
  type MacEntry,
  type Vendor,
} from '../lib/mac'

const EXAMPLES = ['3c:22:fb:12:34:56', '00-15-5D-01-02-03', '001b.2112.3456', '70:B3:D5:12:3A:BC', 'fe80::21b:21ff:fe12:3456', 'da:a1:19:6e:5f:02', '01:00:5e:00:00:fb']

type Lookup = Vendor | null | 'error'

function Chip({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded-full border border-gray-200 bg-white px-2.5 py-0.5 font-mono text-xs text-gray-600 hover:border-gray-300 hover:text-gray-900">
      {children}
    </button>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="p-4">
      <h2 className="mb-2 text-sm font-semibold">{title}</h2>
      <dl className="[&>div]:border-t [&>div]:border-gray-100 [&>div:first-child]:border-0">{children}</dl>
    </Card>
  )
}

function Row({ label, value, copy = true, mono = true, note }: { label: string; value: ReactNode; copy?: boolean; mono?: boolean; note?: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-0.5 py-2 sm:grid-cols-[10rem_1fr] sm:gap-3">
      <dt className="text-xs text-gray-500 sm:pt-0.5">{label}</dt>
      <dd className="min-w-0">
        <span className={cx('inline-flex max-w-full items-start gap-1 text-sm', mono && 'font-mono')}>
          <span className="min-w-0 break-all">{value}</span>
          {copy && typeof value === 'string' && <CopyButton text={value} className="-my-0.5 shrink-0" />}
        </span>
        {note && <p className="mt-1 text-xs leading-relaxed text-gray-500">{note}</p>}
      </dd>
    </div>
  )
}

function Badge({ tone, children }: { tone: 'green' | 'amber' | 'blue' | 'gray'; children: ReactNode }) {
  const cls = {
    green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    amber: 'bg-amber-50 text-amber-700 ring-amber-200',
    blue: 'bg-blue-50 text-blue-700 ring-blue-200',
    gray: 'bg-gray-50 text-gray-600 ring-gray-200',
  }[tone]
  return <span className={cx('inline-flex shrink-0 items-center rounded-full px-2 py-0.5 font-sans text-[11px] leading-4 font-medium whitespace-nowrap ring-1 ring-inset', cls)}>{children}</span>
}

/** Badges summarising the address type; shared by the detail view and the batch table */
function TypeBadges({ a }: { a: Anatomy }) {
  const { t } = useI18n()
  return (
    <span className="inline-flex flex-wrap gap-1">
      {a.special?.key === 'broadcast' ? (
        <Badge tone="gray">{t('mac.special.broadcast')}</Badge>
      ) : (
        <>
          <Badge tone={a.multicast ? 'blue' : 'gray'}>{t(a.multicast ? 'mac.multicast' : 'mac.unicast')}</Badge>
          <Badge tone={a.local ? 'amber' : 'green'}>{t(a.local ? 'mac.local' : 'mac.universal')}</Badge>
        </>
      )}
      {a.special?.virtual && <Badge tone="blue">{t('mac.virtual')}</Badge>}
    </span>
  )
}

function VendorName({ v, a }: { v: Lookup | undefined; a: Anatomy }) {
  const { t } = useI18n()
  if (v === undefined) return <Skeleton w="10rem" />
  if (v === 'error') return <span className="text-red-500">{t('common.failed')}</span>
  if (!v) return <span className="text-gray-400">{t(a.local && !a.multicast ? 'mac.vendor.random' : 'mac.vendor.none')}</span>
  if (v.name === 'Private') return <span className="text-gray-500">{t('mac.vendor.private')}</span>
  return <>{v.name}</>
}

/** The first octet with the I/G (bit 0) and U/L (bit 1) bits highlighted */
function OctetBits({ a }: { a: Anatomy }) {
  const { t } = useI18n()
  const bits = a.firstOctet.toString(2).padStart(8, '0').split('')
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="inline-flex font-mono text-sm">
        {bits.map((b, i) => (
          <span
            key={i}
            className={cx(
              'w-5 border-y border-l border-gray-200 py-0.5 text-center last:border-r',
              i === 7 && 'bg-blue-50 font-semibold text-blue-700',
              i === 6 && 'bg-amber-50 font-semibold text-amber-700',
            )}
          >
            {b}
          </span>
        ))}
      </span>
      <span className="text-xs text-gray-500">
        <span className="font-semibold text-amber-700">U/L</span> {t(a.local ? 'mac.local' : 'mac.universal')} ·{' '}
        <span className="font-semibold text-blue-700">I/G</span> {t(a.multicast ? 'mac.multicast' : 'mac.unicast')}
      </span>
    </div>
  )
}

function Detail({ e, v }: { e: MacEntry; v: Lookup | undefined }) {
  const { t, region } = useI18n()
  const a = anatomy(e.hex)
  const n = notations(e.hex, e.kind)
  const vendor = v && v !== 'error' ? v : null
  const range = vendor ? blockRange(vendor.prefix) : null
  const blockSize = vendor ? 2 ** (48 - vendor.bits) : 0

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Section title={t('mac.sec.vendor')}>
        <Row label={t('mac.org')} value={<VendorName v={v} a={a} />} copy={false} mono={false} note={!vendor && v === null && a.local && !a.multicast ? t('mac.note.random') : undefined} />
        {vendor && vendor.name !== 'Private' && vendor.address && (
          <Row
            label={t('mac.country')}
            value={
              <span className="inline-flex items-center gap-1.5">
                {vendor.cc && <Flag cc={vendor.cc} />}
                {vendor.cc ? region(vendor.cc) : '—'}
              </span>
            }
            copy={false}
            mono={false}
          />
        )}
        {vendor && vendor.address && <Row label={t('mac.address')} value={vendor.address} mono={false} />}
        {vendor && (
          <Row
            label={t('mac.block')}
            value={`${vendor.registry} · /${vendor.bits}`}
            copy={false}
            note={t(`mac.registry.${vendor.registry}`, { count: blockSize.toLocaleString() })}
          />
        )}
        {range && <Row label={t('mac.range')} value={`${range[0]} – ${range[1]}`} copy={false} />}
        {e.kind === 'ipv6' && <Row label={t('mac.fromIpv6')} value={e.input} note={t('mac.note.ipv6')} />}
      </Section>

      <Section title={t('mac.sec.type')}>
        <Row label={t('mac.type')} value={<TypeBadges a={a} />} copy={false} mono={false} />
        <Row label={t('mac.firstOctet')} value={<OctetBits a={a} />} copy={false} mono={false} />
        {a.special && <Row label={t('mac.special')} value={t(`mac.special.${a.special.key}`)} copy={false} mono={false} />}
        {a.local && a.slap && !a.multicast && (
          <Row label={t('mac.slap')} value={t(`mac.slap.${a.slap}`)} copy={false} mono={false} note={t('mac.note.slap')} />
        )}
      </Section>

      <Section title={t('mac.sec.notations')}>
        {e.kind === 'prefix' ? (
          <>
            <Row label={t('mac.fmt.colon')} value={n.colon} />
            <Row label={t('mac.fmt.bare')} value={n.bare} />
          </>
        ) : (
          <>
            <Row label={t('mac.fmt.colon')} value={n.colon} />
            <Row label={t('mac.fmt.hyphen')} value={n.upperHyphen} />
            <Row label={t('mac.fmt.cisco')} value={n.cisco} />
            <Row label={t('mac.fmt.bare')} value={n.bare} />
            {n.eui64 && <Row label="EUI-64" value={n.eui64} />}
            {!a.multicast && <Row label={t('mac.fmt.linkLocal')} value={n.linkLocal} note={t('mac.note.linkLocal')} />}
            <Row label={t('mac.fmt.reversed')} value={bitReversed(e.hex)} note={t('mac.note.reversed')} />
          </>
        )}
      </Section>
    </div>
  )
}

function BatchTable({ entries, results }: { entries: MacEntry[]; results: Record<string, Lookup> }) {
  const { t, region } = useI18n()
  const csv = useMemo(
    () =>
      [['input', 'mac', 'vendor', 'country', 'registry'].join(',')]
        .concat(
          entries.map((e) => {
            const v = results[e.hex]
            const vendor = v && v !== 'error' ? v : null
            const q = (s: string) => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
            return [e.input, notations(e.hex, e.kind).colon, vendor?.name ?? '', vendor?.cc ?? '', vendor?.registry ?? ''].map(q).join(',')
          }),
        )
        .join('\n'),
    [entries, results],
  )
  return (
    <>
      <div className="mb-2 flex items-center justify-between gap-2 text-sm text-gray-500">
        <span>{t('mac.batchCount', { n: entries.length })}</span>
        <span className="inline-flex items-center gap-1 text-xs">
          {t('mac.copyCsv')}
          <CopyButton text={csv} />
        </span>
      </div>
      <Table
        head={[
          { label: t('mac.col.mac'), minW: 150 },
          { label: t('mac.org'), minW: 220 },
          { label: t('mac.country') },
          { label: t('mac.type') },
        ]}
      >
        {entries.map((e) => {
          const a = anatomy(e.hex)
          const v = results[e.hex]
          const vendor = v && v !== 'error' ? v : null
          return (
            <tr key={e.hex}>
              <td className={cx(td, 'font-mono')} title={e.input}>
                {notations(e.hex, e.kind).colon}
              </td>
              <td className={cx(td, 'whitespace-normal')}>
                <VendorName v={v} a={a} />
              </td>
              <td className={td}>
                {vendor?.cc ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Flag cc={vendor.cc} />
                    {region(vendor.cc)}
                  </span>
                ) : (
                  <span className="text-gray-300">—</span>
                )}
              </td>
              <td className={td}>
                <TypeBadges a={a} />
              </td>
            </tr>
          )
        })}
      </Table>
    </>
  )
}

export default function MacLookup() {
  const { t } = useI18n()
  const [params, setParams] = useSearchParams()
  const [input, setInput] = useState(() => params.get('q') ?? '')
  const q = useDeferredValue(input)
  const [results, setResults] = useState<Record<string, Lookup>>({})
  const meta = useAsync(() => ouiMeta(), [])

  useEffect(() => {
    const id = setTimeout(() => setParams(input.trim() && input.length < 500 ? { q: input.trim() } : {}, { replace: true }), 400)
    return () => clearTimeout(id)
  }, [input, setParams])

  const parsed = useMemo(() => parseMacList(q), [q])
  const entries = useMemo(() => parsed.items.filter((it): it is MacEntry => 'hex' in it), [parsed])
  const invalid = parsed.items.filter((it) => 'error' in it)

  useEffect(() => {
    let live = true
    for (const e of entries) {
      if (e.hex in results) continue
      lookupVendor(e.hex).then(
        (v) => live && setResults((r) => ({ ...r, [e.hex]: v })),
        () => live && setResults((r) => ({ ...r, [e.hex]: 'error' })),
      )
    }
    return () => {
      live = false
    }
    // results is only read to skip finished lookups
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries])

  return (
    <>
      <PageHeader title={t('nav.mac.title')}>{t('mac.desc')}</PageHeader>
      <Card className="mb-4 p-4">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t('mac.placeholder')}
          rows={3}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className="w-full resize-y rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-sm outline-none focus:border-blue-500"
        />
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
          <span className="mr-0.5">{t('calc.examples')}</span>
          {EXAMPLES.map((ex) => (
            <Chip key={ex} onClick={() => setInput(ex)}>
              {ex}
            </Chip>
          ))}
        </div>
        <p className="mt-3 text-xs leading-relaxed text-gray-500">
          {t('mac.howto')} <code className="rounded bg-gray-100 px-1">ifconfig en0 | grep ether</code> (macOS) · <code className="rounded bg-gray-100 px-1">getmac /v</code> (Windows) ·{' '}
          <code className="rounded bg-gray-100 px-1">ip link</code> (Linux) · <code className="rounded bg-gray-100 px-1">arp -a</code>
        </p>
      </Card>

      {invalid.length > 0 && (
        <p className="mb-4 text-sm break-all text-red-500">
          {entries.length === 0 && invalid.length === 1
            ? t(invalid[0].error === 'noEui64' ? 'mac.err.noEui64' : 'mac.err.invalid')
            : t('mac.ignored', { list: invalid.map((it) => it.input).join(t('common.listSep')) })}
        </p>
      )}
      {parsed.truncated && <p className="mb-4 text-sm text-amber-600">{t('mac.truncated', { n: entries.length })}</p>}

      {entries.length === 1 && <Detail e={entries[0]} v={results[entries[0].hex]} />}
      {entries.length > 1 && <BatchTable entries={entries} results={results} />}

      <p className="mt-6 text-xs text-gray-400">
        {meta.data
          ? t('mac.source', {
              date: meta.data.updated,
              n: Object.values(meta.data.counts)
                .reduce((s, x) => s + x, 0)
                .toLocaleString(),
            })
          : t('mac.sourceShort')}
      </p>
    </>
  )
}
