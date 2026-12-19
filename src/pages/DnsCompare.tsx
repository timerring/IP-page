import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Card, Flag, PageHeader, Skeleton, Table, Tag, cx, td } from '../components/ui'
import { useI18n } from '../i18n'
import { useGeo } from '../lib/hooks'
import { isIP, isPrivateIP, lookupGeo, type GeoSummary } from '../lib/ip'
import { RR_TYPES, base64url, decodeMessage, encodeQuery, rcodeName, type DnsMessage, type DnsRecord, type RrTypeName } from '../lib/dns'
import { fetchWithTimeout } from '../lib/net'

// ---------- resolvers ----------

type Mode = 'wire' | 'json' | 'proxy'

interface Resolver {
  id: string
  name: string
  /** well-known plain DNS address, for display only */
  addr?: string
  domestic: boolean
  mode: Mode
  url?: string
}

/**
 * Resolvers that send CORS headers are queried straight from the browser, so they see the visitor's own address.
 * The rest go through /api/doh, which adds an EDNS Client Subnet option carrying the visitor's /24 (or /56).
 */
const RESOLVERS: Resolver[] = [
  { id: 'alidns', name: 'AliDNS', addr: '223.5.5.5', domestic: true, mode: 'json', url: 'https://dns.alidns.com/resolve' },
  { id: 'dnspod', name: 'DNSPod', addr: '119.29.29.29', domestic: true, mode: 'wire', url: 'https://sm2.doh.pub/dns-query' },
  { id: '360', name: '360 DNS', addr: '101.198.198.198', domestic: true, mode: 'proxy' },
  { id: 'cloudflare', name: 'Cloudflare', addr: '1.1.1.1', domestic: false, mode: 'wire', url: 'https://cloudflare-dns.com/dns-query' },
  { id: 'google', name: 'Google', addr: '8.8.8.8', domestic: false, mode: 'wire', url: 'https://dns.google/dns-query' },
  { id: 'quad9', name: 'Quad9', addr: '9.9.9.9', domestic: false, mode: 'wire', url: 'https://dns.quad9.net/dns-query' },
  { id: 'opendns', name: 'OpenDNS', addr: '208.67.222.222', domestic: false, mode: 'proxy' },
  { id: 'adguard', name: 'AdGuard', addr: '94.140.14.140', domestic: false, mode: 'proxy' },
  { id: 'nextdns', name: 'NextDNS', domestic: false, mode: 'proxy' },
  { id: 'controld', name: 'Control D', addr: '76.76.2.0', domestic: false, mode: 'wire', url: 'https://freedns.controld.com/p0' },
  { id: 'dnssb', name: 'DNS.SB', addr: '185.222.222.222', domestic: false, mode: 'wire', url: 'https://doh.dns.sb/dns-query' },
  { id: 'iij', name: 'IIJ', domestic: false, mode: 'wire', url: 'https://public.dns.iij.jp/dns-query' },
  { id: 'twnic', name: 'TWNIC', addr: '101.101.101.101', domestic: false, mode: 'proxy' },
]

const TYPES: RrTypeName[] = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT', 'HTTPS', 'CAA', 'SOA']
const EXAMPLES = ['www.taobao.com', 'www.google.com', 'www.netflix.com', 'x.com', 'github.com', 'www.bilibili.com']

interface Ok {
  msg: DnsMessage
  ms: number
}
type State = { loading: true } | { ok: Ok } | { error: string }

async function query(r: Resolver, name: string, type: number, signal: AbortSignal): Promise<Ok> {
  const t0 = performance.now()
  if (r.mode === 'json') {
    const res = await fetchWithTimeout(`${r.url}?name=${encodeURIComponent(name)}&type=${type}&short=0`, { timeout: 8000, signal, headers: { accept: 'application/dns-json' } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const d = (await res.json()) as { Status: number; AD?: boolean; TC?: boolean; Answer?: Array<{ name: string; type: number; TTL: number; data: string }>; Authority?: unknown[] }
    const ms = performance.now() - t0
    const answers: DnsRecord[] = (d.Answer ?? []).map((a) => ({ name: a.name, type: a.type, ttl: a.TTL, data: a.data }))
    return { ms, msg: { id: 0, rcode: d.Status, ad: !!d.AD, tc: !!d.TC, answers, authority: [] } }
  }
  const url = r.mode === 'proxy' ? `/api/doh?r=${r.id}&name=${encodeURIComponent(name)}&type=${type}` : `${r.url}?dns=${base64url(encodeQuery(name, type))}`
  const res = await fetchWithTimeout(url, { timeout: 9000, signal, headers: { accept: 'application/dns-message' } })
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      msg = ((await res.json()) as { error?: string }).error ?? msg
    } catch {
      /* binary or empty body */
    }
    throw new Error(msg)
  }
  const buf = new Uint8Array(await res.arrayBuffer())
  return { ms: performance.now() - t0, msg: decodeMessage(buf) }
}

// ---------- analysis ----------

const norm = (s: string) => s.replace(/\.$/, '').toLowerCase()

function finalRecords(m: DnsMessage, type: number) {
  return m.answers.filter((a) => a.type === type)
}

/** stable identity of an answer set (order and TTL ignored); null when there is no answer to compare */
function answerKey(s: State, type: number): string | null {
  if (!('ok' in s) || s.ok.msg.rcode !== 0) return null
  const recs = finalRecords(s.ok.msg, type)
  if (!recs.length) return null
  return recs
    .map((r) => norm(r.data))
    .sort()
    .join('\n')
}

const GROUP_COLORS = [
  'bg-blue-50 text-blue-700 ring-blue-200',
  'bg-emerald-50 text-emerald-700 ring-emerald-200',
  'bg-amber-50 text-amber-700 ring-amber-200',
  'bg-violet-50 text-violet-700 ring-violet-200',
  'bg-rose-50 text-rose-700 ring-rose-200',
  'bg-cyan-50 text-cyan-700 ring-cyan-200',
  'bg-lime-50 text-lime-700 ring-lime-200',
  'bg-orange-50 text-orange-700 ring-orange-200',
]

function GroupBadge({ index }: { index: number }) {
  return (
    <span className={cx('inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ring-1 ring-inset', GROUP_COLORS[index % GROUP_COLORS.length])}>
      {String.fromCharCode(65 + index)}
    </span>
  )
}

// ---------- presentation ----------

function IpGeo({ ip }: { ip: string }) {
  const { t } = useI18n()
  const priv = isPrivateIP(ip)
  const geo = useGeo(priv ? null : ip)
  if (priv) return <span className="text-xs text-red-500">{t('dnsCmp.bogon')}</span>
  if (geo.loading) return <Skeleton w="7rem" h="0.8em" />
  if (!geo.data) return null
  return (
    <span className="text-xs text-gray-500">
      <Flag cc={geo.data.countryCode} />
      {geo.data.asn ? `AS${geo.data.asn} ` : ''}
      {geo.data.org}
    </span>
  )
}

function Answers({ s, type }: { s: State; type: number }) {
  const { t } = useI18n()
  if ('loading' in s) return <Skeleton w="9rem" />
  if ('error' in s) return <span className="text-xs text-red-500">{t('common.failedWith', { msg: s.error })}</span>
  const m = s.ok.msg
  if (m.rcode !== 0) return <span className="font-mono text-xs text-red-500">{rcodeName(m.rcode)}</span>
  const chain = type === RR_TYPES.CNAME ? [] : m.answers.filter((a) => a.type === RR_TYPES.CNAME)
  const recs = finalRecords(m, type)
  const ipType = type === RR_TYPES.A || type === RR_TYPES.AAAA
  return (
    <div className="min-w-0 font-mono text-xs leading-5">
      {chain.map((c) => (
        <div key={c.data} className="text-gray-400" title={`CNAME ${c.name}`}>
          → {norm(c.data)}
        </div>
      ))}
      {!recs.length && <span className="text-gray-400">{t('dnsCmp.noData')}</span>}
      {recs.map((r) => (
        <div key={r.data} className={cx(ipType ? 'flex flex-wrap items-baseline gap-x-2' : 'break-all whitespace-normal')}>
          <span className="text-gray-900">{ipType ? r.data : norm(r.data)}</span>
          {ipType && isIP(r.data) && <IpGeo ip={r.data} />}
        </div>
      ))}
    </div>
  )
}

function minTtl(s: State, type: number): number | undefined {
  if (!('ok' in s)) return
  const recs = finalRecords(s.ok.msg, type)
  return recs.length ? Math.min(...recs.map((r) => r.ttl)) : undefined
}

/** geolocation for a set of addresses (shares lookupGeo's cache with the table rows) */
function useGeoMap(ips: string[]): Map<string, GeoSummary | null> {
  const [map, setMap] = useState(() => new Map<string, GeoSummary | null>())
  const key = ips.join(',')
  useEffect(() => {
    let alive = true
    for (const ip of ips) {
      lookupGeo(ip).then(
        (g) => alive && setMap((m) => new Map(m).set(ip, g)),
        () => alive && setMap((m) => new Map(m).set(ip, null)),
      )
    }
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return map
}

/** Which networks (AS) each resolver's addresses belong to: CDN answers differ per resolver, the operator usually does not. */
function Networks({ rows, type }: { rows: Array<{ r: Resolver; s: State }>; type: number }) {
  const { t } = useI18n()
  const perResolver = rows.map(({ r, s }) => ({ r, ips: 'ok' in s && s.ok.msg.rcode === 0 ? finalRecords(s.ok.msg, type).map((x) => x.data).filter((ip) => isIP(ip) && !isPrivateIP(ip)) : [] }))
  const ips = [...new Set(perResolver.flatMap((x) => x.ips))].sort()
  const geo = useGeoMap(ips)
  if (!ips.length || ips.some((ip) => !geo.has(ip))) return null
  const nets = new Map<string, { label: string; cc?: string; resolvers: string[]; domestic: number; global: number }>()
  for (const { r, ips: list } of perResolver) {
    for (const k of new Set(list.map((ip) => (geo.get(ip)?.asn ? `AS${geo.get(ip)!.asn}` : '?')))) {
      const g = list.map((ip) => geo.get(ip)).find((x) => (x?.asn ? `AS${x.asn}` : '?') === k)
      const n = nets.get(k) ?? { label: k === '?' ? t('dnsCmp.unknownNet') : `${k} ${g?.org ?? ''}`.trim(), cc: g?.countryCode, resolvers: [], domestic: 0, global: 0 }
      n.resolvers.push(r.name)
      if (r.domestic) n.domestic++
      else n.global++
      nets.set(k, n)
    }
  }
  const sorted = [...nets.values()].sort((a, b) => b.resolvers.length - a.resolvers.length)
  // Pollution signature: only mainland resolvers hand out this network, resolvers abroad agree on others, and the address is
  // outside mainland China. (Domestic CDNs legitimately answer with Chinese ISP nodes that only mainland resolvers return.)
  const globalAnswered = perResolver.some((x) => !x.r.domestic && x.ips.length)
  const suspect = (n: { domestic: number; global: number; cc?: string }) => globalAnswered && n.global === 0 && n.domestic > 0 && !!n.cc && n.cc.toUpperCase() !== 'CN'
  return (
    <div className="mt-3 border-t border-gray-100 pt-2">
      <div className="mb-1 text-xs font-medium text-gray-700">{t('dnsCmp.networks', { n: sorted.length })}</div>
      <ul className="space-y-0.5 text-xs text-gray-600">
        {sorted.map((n) => (
          <li key={n.label}>
            <span className="font-mono text-gray-900">{n.label}</span>
            <span className="text-gray-400"> · </span>
            {n.resolvers.join(t('common.listSep'))}
            {suspect(n) && <span className="ml-2 rounded bg-amber-100 px-1.5 py-px text-[11px] font-medium text-amber-800">{t('dnsCmp.suspect')}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Summary({ rows, type }: { rows: Array<{ r: Resolver; s: State; group: number }>; type: number }) {
  const { t } = useI18n()
  const done = rows.filter((x) => !('loading' in x.s))
  if (done.length < rows.length) return null
  const answered = rows.filter((x) => x.group >= 0)
  const groups = [...new Set(answered.map((x) => x.group))].sort((a, b) => a - b)
  const failed = rows.filter((x) => 'error' in x.s)
  const bogon = rows.filter((x) => 'ok' in x.s && finalRecords(x.s.ok.msg, type).some((rec) => isIP(rec.data) && isPrivateIP(rec.data)))
  const rcodes = new Map<string, Resolver[]>()
  for (const x of rows) if ('ok' in x.s && x.s.ok.msg.rcode !== 0) rcodes.set(rcodeName(x.s.ok.msg.rcode), [...(rcodes.get(rcodeName(x.s.ok.msg.rcode)) ?? []), x.r])
  const someAnswered = rows.some((x) => 'ok' in x.s && x.s.ok.msg.rcode === 0)

  let tone: 'ok' | 'info' | 'warn'
  let text: ReactNode
  if (groups.length <= 1) {
    tone = 'ok'
    text = t('dnsCmp.sum.same', { n: answered.length })
  } else {
    tone = 'info'
    text = t('dnsCmp.sum.diff', { n: answered.length, k: groups.length })
  }
  const notes: ReactNode[] = []
  if (bogon.length) {
    tone = 'warn'
    notes.push(t('dnsCmp.sum.bogon', { list: bogon.map((x) => x.r.name).join(t('common.listSep')) }))
  }
  if (someAnswered && rcodes.size) {
    tone = 'warn'
    for (const [code, rs] of rcodes) notes.push(t('dnsCmp.sum.rcode', { code, list: rs.map((r) => r.name).join(t('common.listSep')) }))
  }
  if (failed.length) notes.push(t('dnsCmp.sum.failed', { list: failed.map((x) => x.r.name).join(t('common.listSep')) }))
  const ipType = type === RR_TYPES.A || type === RR_TYPES.AAAA
  if (groups.length > 1 && ipType) notes.push(t('dnsCmp.sum.geoHint'))

  return (
    <Card className={cx('mb-4 p-4 text-sm', tone === 'warn' && 'border-amber-300 bg-amber-50/40', tone === 'ok' && 'border-emerald-200 bg-emerald-50/40')}>
      <p className={cx('font-medium', tone === 'warn' ? 'text-amber-800' : tone === 'ok' ? 'text-emerald-800' : 'text-gray-900')}>{text}</p>
      {groups.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
          {groups.map((g) => (
            <span key={g} className="inline-flex items-center gap-1.5">
              <GroupBadge index={g} />
              {answered
                .filter((x) => x.group === g)
                .map((x) => x.r.name)
                .join(t('common.listSep'))}
            </span>
          ))}
        </div>
      )}
      {groups.length > 1 && ipType && <Networks rows={rows} type={type} />}
      {notes.length > 0 && (
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs leading-relaxed text-gray-600">
          {notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function Chip({ children, onClick, active }: { children: ReactNode; onClick: () => void; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx('rounded-full border px-2 py-0.5 font-mono', active ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-gray-200 text-gray-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700')}
    >
      {children}
    </button>
  )
}

function normalizeDomain(s: string): string | null {
  const host = s
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .split(/[/?#]/)[0]
  if (!host) return null
  try {
    const h = new URL(`http://${host}/`).hostname.replace(/\.$/, '')
    return /^[a-z0-9_.-]+$/.test(h) && h.includes('.') && !isIP(h) ? h : null
  } catch {
    return null
  }
}

export default function DnsCompare() {
  const { t } = useI18n()
  const [params, setParams] = useSearchParams()
  const q = normalizeDomain(params.get('q') ?? '')
  const typeParam = (params.get('type') ?? 'A').toUpperCase() as RrTypeName
  const type: RrTypeName = TYPES.includes(typeParam) ? typeParam : 'A'
  const [input, setInput] = useState(params.get('q') ?? '')
  const [invalid, setInvalid] = useState(false)
  const [states, setStates] = useState<Record<string, State>>({})
  const [nonce, setNonce] = useState(0)

  useEffect(() => setInput(params.get('q') ?? ''), [params])

  const go = (domain: string, ty: RrTypeName = type) => {
    const d = normalizeDomain(domain)
    setInvalid(!d)
    if (!d) return
    setInput(d)
    setParams(ty === 'A' ? { q: d } : { q: d, type: ty })
    setNonce((n) => n + 1)
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    go(input)
  }

  useEffect(() => {
    if (!q) return
    const ctrl = new AbortController()
    const code = RR_TYPES[type]
    setStates(Object.fromEntries(RESOLVERS.map((r) => [r.id, { loading: true } as State])))
    for (const r of RESOLVERS) {
      query(r, q, code, ctrl.signal).then(
        (ok) => !ctrl.signal.aborted && setStates((s) => ({ ...s, [r.id]: { ok } })),
        (e) => !ctrl.signal.aborted && setStates((s) => ({ ...s, [r.id]: { error: e instanceof Error ? (e.name === 'AbortError' || e.name === 'TimeoutError' ? t('dnsCmp.timeout') : e.message) : String(e) } })),
      )
    }
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, type, nonce])

  const code = RR_TYPES[type]
  const rows = useMemo(() => {
    const keys: string[] = []
    return RESOLVERS.map((r) => {
      const s = states[r.id] ?? ({ loading: true } as State)
      const k = answerKey(s, code)
      let group = -1
      if (k != null) {
        group = keys.indexOf(k)
        if (group < 0) group = keys.push(k) - 1
      }
      return { r, s, group }
    })
  }, [states, code])
  const distinct = new Set(rows.filter((x) => x.group >= 0).map((x) => x.group)).size

  return (
    <>
      <PageHeader title={t('nav.dnsCmp.title')}>{t('dnsCmp.desc')}</PageHeader>
      <Card className="mb-4 p-4">
        <form onSubmit={onSubmit} className="flex flex-wrap gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t('dnsCmp.placeholder')}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="min-w-0 flex-1 basis-60 rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-sm outline-none focus:border-blue-500"
          />
          <select
            value={type}
            onChange={(e) => (q ? go(q, e.target.value as RrTypeName) : setParams(e.target.value === 'A' ? {} : { type: e.target.value }))}
            aria-label={t('dnsCmp.type')}
            className="rounded-lg border border-gray-200 bg-white px-2 py-2 font-mono text-sm outline-none focus:border-blue-500"
          >
            {TYPES.map((ty) => (
              <option key={ty} value={ty}>
                {ty}
              </option>
            ))}
          </select>
          <button type="submit" disabled={!input.trim()} className="shrink-0 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            {t('dnsCmp.submit')}
          </button>
        </form>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
          <span className="mr-0.5">{t('dnsCmp.examples')}</span>
          {EXAMPLES.map((ex) => (
            <Chip key={ex} onClick={() => go(ex)} active={q === ex}>
              {ex}
            </Chip>
          ))}
        </div>
        {invalid && <p className="mt-2 text-sm text-red-500">{t('dnsCmp.invalid')}</p>}
      </Card>

      {q && (
        <>
          <Summary rows={rows} type={code} />
          <Table
            head={[
              { label: t('dnsCmp.col.resolver'), minW: 170 },
              { label: t('dnsCmp.col.answer'), minW: 300 },
              { label: 'TTL' },
              { label: t('dnsCmp.col.latency') },
            ]}
          >
            {rows.map(({ r, s, group }) => (
              <tr key={r.id} className="align-top">
                <td className={cx(td, 'align-top')}>
                  <div className="flex items-center gap-2">
                    {distinct > 1 && group >= 0 ? <GroupBadge index={group} /> : <span className="size-5 shrink-0" />}
                    <div>
                      <div className="flex items-center gap-1.5 font-medium">
                        {r.name}
                        <Tag kind={r.domestic ? 'domestic' : 'international'} />
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-xs text-gray-400">
                        {r.addr && <span className="font-mono">{r.addr}</span>}
                        <span title={t(r.mode === 'proxy' ? 'dnsCmp.via.proxyHint' : 'dnsCmp.via.directHint')}>{t(r.mode === 'proxy' ? 'dnsCmp.via.proxy' : 'dnsCmp.via.direct')}</span>
                        {'ok' in s && s.ok.msg.ad && (
                          <span className="rounded bg-emerald-50 px-1 text-[10px] font-medium text-emerald-700 ring-1 ring-emerald-200 ring-inset" title={t('dnsCmp.adHint')}>
                            DNSSEC
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </td>
                <td className={cx(td, 'align-top whitespace-normal')}>
                  <Answers s={s} type={code} />
                </td>
                <td className={cx(td, 'align-top font-mono text-xs text-gray-500')}>{minTtl(s, code) ?? ''}</td>
                <td className={cx(td, 'align-top font-mono text-xs')}>
                  {'ok' in s ? <span className={s.ok.ms > 1000 ? 'text-amber-600' : 'text-gray-600'}>{Math.round(s.ok.ms)} ms</span> : 'loading' in s ? <Skeleton w="3rem" /> : null}
                </td>
              </tr>
            ))}
          </Table>
          <p className="mt-3 text-xs leading-relaxed text-gray-500">{t('dnsCmp.note')}</p>
        </>
      )}
    </>
  )
}

