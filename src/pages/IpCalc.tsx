import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Card, CopyButton, PageHeader, cx } from '../components/ui'
import { useI18n, type Key } from '../i18n'
import { useAsync } from '../lib/hooks'
import {
  BITS,
  CalcError,
  aggregate,
  classV4,
  formatIp,
  formatV4,
  formatV6,
  lastOf,
  networkOf,
  parseInput,
  prefixMask,
  ptrV4,
  ptrV6,
  ptrZone,
  rangeToCidrs,
  scopeV4,
  sizeOf,
  v4Representations,
  v6Details,
  maxOf,
  type Family,
  type Parsed,
  type Scope,
} from '../lib/ipcalc'
import { fromIpSbFamily } from '../lib/sources'

const EXAMPLES = [
  '192.168.1.10/24',
  '10.0.0.5 - 10.0.3.200',
  '2001:db8:abcd::/48',
  'fe80::21b:21ff:fe12:3456',
  '2001:0:4136:e378:8000:63bf:3fff:fdd2',
  '3232235777',
  '0300.0250.1.1',
  '10.0.0.0/24, 10.0.1.0/24, 10.0.2.0/23',
]

const MCAST_SCOPE: Record<number, string> = {
  1: 'interface-local',
  2: 'link-local',
  3: 'realm-local',
  4: 'admin-local',
  5: 'site-local',
  8: 'organization-local',
  14: 'global',
}

function useCount() {
  const { locale } = useI18n()
  return (n: bigint) => {
    const s = n.toLocaleString(locale)
    const isPow2 = n > 1n && (n & (n - 1n)) === 0n
    return isPow2 && n > 65536n ? `${s} (2^${n.toString(2).length - 1})` : s
  }
}

/** wide: spans both grid columns and lays its rows out in two columns on large screens */
function Section({ title, children, action, className, wide }: { title: string; children: ReactNode; action?: ReactNode; className?: string; wide?: boolean }) {
  return (
    <Card className={cx('p-4', wide && 'lg:col-span-2', className)}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {action}
      </div>
      <dl
        className={cx(
          'grid gap-x-8 [&>div]:border-t [&>div]:border-gray-100 [&>div:first-child]:border-0',
          wide && 'lg:grid-cols-2 lg:[&>div:nth-child(2)]:border-0',
        )}
      >
        {children}
      </dl>
    </Card>
  )
}

function Row({ label, value, copy = true, mono = true, note }: { label: string; value: ReactNode; copy?: boolean; mono?: boolean; note?: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-0.5 py-2 sm:grid-cols-[11rem_1fr] sm:gap-3">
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

function ScopeBadge({ scope }: { scope: Scope }) {
  const { t } = useI18n()
  const cls = scope === 'global' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : scope === 'private' || scope === 'shared' ? 'bg-indigo-50 text-indigo-700 ring-indigo-200' : 'bg-gray-50 text-gray-600 ring-gray-200'
  return <span className={cx('inline-flex rounded-full px-2 py-0.5 font-sans text-xs font-medium ring-1 ring-inset', cls)}>{t(`calc.scope.${scope}` as Key)}</span>
}

// ---------- IPv4 ----------

function V4Address({ value, obfuscated }: { value: bigint; obfuscated?: boolean }) {
  const { t } = useI18n()
  const r = v4Representations(value)
  return (
    <>
      <Section title={t('calc.sec.address')}>
        <Row label={t('calc.f.address')} value={formatV4(value)} note={obfuscated ? t('calc.obfInput') : undefined} />
        <Row label={t('calc.f.scope')} value={<ScopeBadge scope={scopeV4(value)} />} copy={false} />
        <Row label={t('calc.f.class')} value={classV4(value)} copy={false} />
        <Row label={t('calc.f.ptr')} value={ptrV4(value)} />
      </Section>
      <Section title={t('calc.sec.repr')}>
        <Row label={t('calc.f.decimal')} value={r.decimal} />
        <Row label={t('calc.f.hex')} value={r.hex} />
        <Row label={t('calc.f.octal')} value={r.octal} />
        <Row label={t('calc.f.binary')} value={r.binary} />
      </Section>
      <Section title={t('calc.sec.obfuscated')}>
        <Row label={t('calc.f.dottedHex')} value={r.dottedHex} />
        <Row label={t('calc.f.dottedOctal')} value={r.dottedOctal} />
        <Row label={t('calc.f.short', { parts: 3 })} value={r.short3} />
        <Row label={t('calc.f.short', { parts: 2 })} value={r.short2} note={t('calc.obfNote')} />
      </Section>
      <Section title={t('calc.sec.asV6')}>
        <Row label={t('calc.f.mapped')} value={r.mapped} />
        <Row label={t('calc.f.mappedHex')} value={r.mappedHex} />
        <Row label="NAT64" value={r.nat64} />
        <Row label={t('calc.f.sixToFour')} value={r.sixToFour} />
      </Section>
    </>
  )
}

function V4Prefix({ value, prefix }: { value: bigint; prefix: number }) {
  const { t } = useI18n()
  const count = useCount()
  const net = networkOf(value, prefix, 4)
  const last = lastOf(value, prefix, 4)
  const mask = prefixMask(prefix, 4)
  const total = sizeOf(prefix, 4)
  const tiny = prefix >= 31
  return (
    <>
      <Section title={t('calc.sec.network')} wide>
        <Row label={t('calc.f.network')} value={`${formatV4(net)}/${prefix}`} />
        {!tiny && <Row label={t('calc.f.broadcast')} value={formatV4(last)} />}
        <Row label={t('calc.f.netmask')} value={formatV4(mask)} />
        <Row label={t('calc.f.wildcard')} value={formatV4(maxOf(4) ^ mask)} />
        <Row label={t('calc.f.firstHost')} value={formatV4(tiny ? net : net + 1n)} />
        <Row label={t('calc.f.lastHost')} value={formatV4(tiny ? last : last - 1n)} note={tiny ? t('calc.rfc3021') : undefined} />
        <Row label={t('calc.f.usable')} value={count(tiny ? total : total - 2n)} copy={false} />
        <Row label={t('calc.f.total')} value={count(total)} copy={false} />
        <Row label={t('calc.f.bits')} value={`${prefix} / ${32 - prefix}`} copy={false} />
        <Row label={t('calc.f.scope')} value={<ScopeBadge scope={scopeV4(net)} />} copy={false} />
        <Row label={t('calc.f.class')} value={classV4(net)} copy={false} />
        <Row label={t('calc.f.ptrZone')} value={ptrZone(net, prefix, 4)} />
      </Section>
      {prefix < 32 && <Splitter network={net} prefix={prefix} family={4} />}
      {value !== net && <V4Address value={value} />}
    </>
  )
}

// ---------- IPv6 ----------

function V6Address({ value, zone }: { value: bigint; zone?: string }) {
  const { t } = useI18n()
  const d = v6Details(value)
  const yesNo = (b: boolean) => t(b ? 'calc.yes' : 'calc.no')
  const flags = d.multicast && [d.multicast.flags.r && 'R', d.multicast.flags.p && 'P', d.multicast.flags.t && 'T'].filter(Boolean).join(' ')
  const hasSpecial = d.kind || d.embeddedV4 || d.multicast
  return (
    <>
      <Section title={t('calc.sec.address')}>
        <Row label={t('calc.f.compressed')} value={formatV6(value)} />
        <Row label={t('calc.f.expanded')} value={formatV6(value, true)} />
        {zone && <Row label={t('calc.f.zone')} value={zone} />}
        <Row label={t('calc.f.scope')} value={<ScopeBadge scope={d.scope} />} copy={false} />
        <Row label={t('calc.f.ptr')} value={ptrV6(value)} />
      </Section>
      {hasSpecial && (
        <Section title={t('calc.sec.special')}>
          {d.kind && <Row label={t('calc.f.block')} value={t(`calc.v6kind.${d.kind}` as Key)} copy={false} mono={false} />}
          {d.embeddedV4 && <Row label={t('calc.f.embeddedV4')} value={d.embeddedV4} />}
          {d.teredo && (
            <>
              <Row label={t('calc.f.teredoServer')} value={d.teredo.server} />
              <Row label={t('calc.f.teredoClient')} value={d.teredo.client} />
              <Row label={t('calc.f.teredoPort')} value={String(d.teredo.port)} />
              <Row label={t('calc.f.teredoCone')} value={yesNo(d.teredo.cone)} copy={false} mono={false} />
            </>
          )}
          {d.ula && (
            <>
              <Row label={t('calc.f.globalId')} value={d.ula.globalId} />
              <Row label={t('calc.f.subnetId')} value={d.ula.subnetId} />
            </>
          )}
          {d.multicast && (
            <>
              <Row label={t('calc.f.mcastScope')} value={`${d.multicast.scope.toString(16)} (${MCAST_SCOPE[d.multicast.scope] ?? 'unassigned'})`} copy={false} />
              <Row label={t('calc.f.flags')} value={flags || t('calc.noFlags')} copy={false} />
            </>
          )}
        </Section>
      )}
      {d.iid && (
        <Section title={t('calc.sec.iid')}>
          <Row
            label={t('calc.f.iid')}
            value={d.iid.value}
            note={t(d.iid.type === 'anycast' ? 'calc.iid.anycast' : d.iid.type === 'other' ? 'calc.iid.other' : d.iid.universal ? 'calc.iid.universal' : 'calc.iid.local')}
          />
          {d.iid.mac && <Row label={t('calc.f.mac')} value={d.iid.mac} />}
          {d.solicitedNode && <Row label={t('calc.f.solicitedNode')} value={d.solicitedNode} />}
        </Section>
      )}
    </>
  )
}

function V6Prefix({ value, prefix }: { value: bigint; prefix: number }) {
  const { t } = useI18n()
  const count = useCount()
  const net = networkOf(value, prefix, 6)
  return (
    <>
      <Section title={t('calc.sec.prefix')} wide>
        <Row label={t('calc.f.network')} value={`${formatV6(net)}/${prefix}`} />
        <Row label={t('calc.f.first')} value={formatV6(net)} />
        <Row label={t('calc.f.last')} value={formatV6(lastOf(value, prefix, 6))} />
        <Row label={t('calc.f.total')} value={count(sizeOf(prefix, 6))} copy={false} />
        {prefix <= 64 && <Row label={t('calc.f.slash64s')} value={count(1n << BigInt(64 - prefix))} copy={false} />}
        <Row label={t('calc.f.scope')} value={<ScopeBadge scope={v6Details(net).scope} />} copy={false} />
        <Row label={t('calc.f.ptrZone')} value={ptrZone(net, prefix, 6)} />
      </Section>
      {prefix < 128 && <Splitter network={net} prefix={prefix} family={6} />}
      {value !== net && <V6Address value={value} />}
    </>
  )
}

// ---------- subnet splitter ----------

const SPLIT_SHOWN = 256

function Splitter({ network, prefix, family }: { network: bigint; prefix: number; family: Family }) {
  const { t } = useI18n()
  const count = useCount()
  const bits = BITS[family]
  const options = Array.from({ length: Math.min(16, bits - prefix) }, (_, i) => prefix + 1 + i)
  const [to, setTo] = useState(() => options[Math.min(1, options.length - 1)])
  const target = options.includes(to) ? to : options[0]
  const n = 1n << BigInt(target - prefix)
  const size = sizeOf(target, family)
  const shown = Number(n < BigInt(SPLIT_SHOWN) ? n : BigInt(SPLIT_SHOWN))
  const subnets = Array.from({ length: shown }, (_, i) => network + BigInt(i) * size)
  const text = subnets.map((s) => `${formatIp(s, family)}/${target}`).join('\n')
  return (
    <Section
      title={t('calc.sec.split')}
      className="lg:col-span-2"
      action={
        <span className="flex items-center gap-2 text-xs text-gray-500">
          <label>
            {t('calc.splitTo')}
            <select value={target} onChange={(e) => setTo(Number(e.target.value))} className="ml-1 rounded border border-gray-200 bg-white px-1 py-0.5 font-mono">
              {options.map((p) => (
                <option key={p} value={p}>
                  /{p}
                </option>
              ))}
            </select>
          </label>
          <CopyButton text={text} />
        </span>
      }
    >
      <div className="pb-2 text-xs text-gray-500">
        {t('calc.subnetCount', { count: count(n) })}
        {BigInt(shown) < n && ` · ${t('calc.showingFirst', { shown })}`}
      </div>
      <div className="max-h-72 overflow-y-auto rounded-lg border border-gray-100">
        <table className="w-full text-sm">
          <tbody className="divide-y divide-gray-100 font-mono">
            {subnets.map((s, i) => (
              <tr key={i}>
                <td className="w-12 px-3 py-1.5 text-right text-xs text-gray-400">{i + 1}</td>
                <td className="px-3 py-1.5 whitespace-nowrap">{`${formatIp(s, family)}/${target}`}</td>
                {family === 4 && (
                  <td className="px-3 py-1.5 whitespace-nowrap text-gray-500">
                    {formatV4(s)} – {formatV4(s + size - 1n)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}

// ---------- range & list ----------

function BlockList({ title, blocks, family, summary }: { title: string; blocks: Array<{ network: bigint; prefix: number }>; family: Family; summary?: string }) {
  const text = blocks.map((b) => `${formatIp(b.network, family)}/${b.prefix}`).join('\n')
  return (
    <Section title={title} action={<CopyButton text={text} />}>
      {summary && <div className="pb-2 text-xs text-gray-500">{summary}</div>}
      <pre className="max-h-72 overflow-y-auto rounded-lg bg-gray-50 p-3 font-mono text-sm leading-relaxed whitespace-pre-wrap">{text}</pre>
    </Section>
  )
}

function RangeResult({ family, start, end }: { family: Family; start: bigint; end: bigint }) {
  const { t } = useI18n()
  const count = useCount()
  const blocks = rangeToCidrs(start, end, family)
  return (
    <>
      <Section title={t('calc.sec.range')}>
        <Row label={t('calc.f.start')} value={formatIp(start, family)} />
        <Row label={t('calc.f.end')} value={formatIp(end, family)} />
        <Row label={t('calc.f.total')} value={count(end - start + 1n)} copy={false} />
      </Section>
      <BlockList title={t('calc.sec.cidrs')} blocks={blocks} family={family} summary={t('calc.blockCount', { n: blocks.length })} />
    </>
  )
}

function ListResult({ p }: { p: Extract<Parsed, { kind: 'cidrList' }> }) {
  const { t } = useI18n()
  const count = useCount()
  return (
    <>
      {([4, 6] as Family[]).map((f) => {
        const inF = p.spans.filter((s) => s.family === f)
        if (!inF.length) return null
        const { blocks, addresses } = aggregate(p.spans, f)
        return (
          <BlockList
            key={f}
            title={t(f === 4 ? 'calc.sec.v4blocks' : 'calc.sec.v6blocks')}
            blocks={blocks}
            family={f}
            summary={t('calc.summary', { input: inF.length, output: blocks.length, addresses: count(addresses) })}
          />
        )
      })}
      {p.invalid.length > 0 && <p className="text-xs text-amber-600 lg:col-span-2">{t('calc.ignored', { list: p.invalid.join(t('common.listSep')) })}</p>}
    </>
  )
}

function Result({ p }: { p: Parsed }) {
  switch (p.kind) {
    case 'ipv4Cidr':
      return <V4Prefix value={p.value} prefix={p.prefix} />
    case 'ipv6Cidr':
      return <V6Prefix value={p.value} prefix={p.prefix} />
    case 'range':
      return <RangeResult family={p.family} start={p.start} end={p.end} />
    case 'cidrList':
      return <ListResult p={p} />
    default:
      return p.family === 4 ? <V4Address value={p.value} obfuscated={p.obfuscated} /> : <V6Address value={p.value} zone={p.zone} />
  }
}

function Chip({ children, onClick, title }: { children: ReactNode; onClick: () => void; title?: string }) {
  return (
    <button type="button" title={title} onClick={onClick} className="rounded-full border border-gray-200 bg-white px-2.5 py-0.5 font-mono text-xs text-gray-600 hover:border-gray-300 hover:text-gray-900">
      {children}
    </button>
  )
}

export default function IpCalc() {
  const { t } = useI18n()
  const [params, setParams] = useSearchParams()
  const [input, setInput] = useState(() => params.get('q') ?? '')
  const q = useDeferredValue(input)
  const my4 = useAsync((s) => fromIpSbFamily(4, s), [])
  const my6 = useAsync((s) => fromIpSbFamily(6, s), [])

  // keep ?q= in sync (replace, so typing does not flood the history)
  useEffect(() => {
    const id = setTimeout(() => setParams(input.trim() ? { q: input.trim() } : {}, { replace: true }), 400)
    return () => clearTimeout(id)
  }, [input, setParams])

  const result = useMemo((): { p: Parsed } | { err: string } | null => {
    try {
      return { p: parseInput(q) }
    } catch (e) {
      const code = e instanceof CalcError ? e.code : 'unrecognized'
      return code === 'empty' ? null : { err: code }
    }
  }, [q])

  return (
    <>
      <PageHeader title={t('nav.calc.title')}>{t('calc.desc')}</PageHeader>
      <Card className="mb-4 p-4">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t('calc.placeholder')}
          rows={2}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className="w-full resize-y rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-sm outline-none focus:border-blue-500"
        />
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
          {(my4.data || my6.data) && <span className="mr-0.5">{t('calc.myIps')}</span>}
          {my4.data && <Chip onClick={() => setInput(my4.data!.ip)}>{my4.data.ip}</Chip>}
          {my6.data && <Chip onClick={() => setInput(my6.data!.ip)}>{my6.data.ip}</Chip>}
          <span className="mr-0.5 ml-1">{t('calc.examples')}</span>
          {EXAMPLES.map((ex) => (
            <Chip key={ex} onClick={() => setInput(ex)}>
              {ex}
            </Chip>
          ))}
        </div>
      </Card>

      {result && 'err' in result && <p className="mb-4 text-sm text-red-500">{t(`calc.err.${result.err}` as Key)}</p>}
      {result && 'p' in result && (
        <>
          <div className="mb-3 text-sm text-gray-500">
            {t('calc.detected')}{' '}
            <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700 ring-1 ring-blue-200 ring-inset">{t(`calc.kind.${result.p.kind}` as Key)}</span>
          </div>
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Result p={result.p} />
          </div>
        </>
      )}
    </>
  )
}
