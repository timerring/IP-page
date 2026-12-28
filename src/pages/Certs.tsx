import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Card, ErrorText, PageHeader, Skeleton, cx, td } from '../components/ui'
import { useI18n, type Key } from '../i18n'
import { CertError, MAX_PAGES, SOON_DAYS, certStatus, fetchCerts, namesCsv, parseDomain, summarize, type Cert, type CertSource, type CertStatus, type NameInfo } from '../lib/certs'
import { useAsync } from '../lib/hooks'
import { pool } from '../lib/net'
import { resolveHost, type ForwardResult } from '../lib/rdns'

const EXAMPLES = ['wikipedia.org', 'debian.org', 'kernel.org']

/** Rows shown before "Show all" */
const PREVIEW_ROWS = 30
/** Names resolved per search: each one costs two DNS queries */
const DNS_MAX = 60
const DAY = 86400000

function Chip({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded-full border border-gray-200 px-2 py-0.5 font-mono text-xs text-gray-700 hover:bg-gray-50">
      {children}
    </button>
  )
}

const BADGE: Record<CertStatus, string> = {
  valid: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  soon: 'bg-amber-50 text-amber-700 ring-amber-200',
  expired: 'bg-gray-50 text-gray-600 ring-gray-200',
  revoked: 'bg-rose-50 text-rose-700 ring-rose-200',
}

function Badge({ cls, children }: { cls: string; children: ReactNode }) {
  return <span className={cx('inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ring-1 ring-inset', cls)}>{children}</span>
}

function useDay() {
  const { locale } = useI18n()
  return (ms: number) => <span title={new Date(ms).toISOString()}>{new Date(ms).toLocaleDateString(locale, { dateStyle: 'medium' })}</span>
}

function Stat({ label, children, sub }: { label: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-0.5 text-lg font-semibold break-words">{children}</div>
      {sub && <div className="mt-0.5 text-xs break-all text-gray-500">{sub}</div>}
    </div>
  )
}

type Dns = ForwardResult | 'error' | undefined

/** What each name resolves to now, asked from the browser. Wildcards cannot be resolved. */
function useDns(hosts: string[]): Record<string, Dns> {
  const [state, setState] = useState<Record<string, Dns>>({})
  const key = hosts.join(',')
  useEffect(() => {
    setState({})
    if (!hosts.length) return
    const ctrl = new AbortController()
    pool(
      hosts,
      6,
      async (host) => {
        let r: Dns
        try {
          r = await resolveHost(host, ctrl.signal)
        } catch {
          r = 'error'
        }
        if (!ctrl.signal.aborted) setState((s) => ({ ...s, [host]: r }))
      },
      ctrl.signal,
    )
    return () => ctrl.abort()
    // hosts is derived from key
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return state
}

function DnsCell({ name, dns, checked }: { name: NameInfo; dns: Dns; checked: boolean }) {
  const { t } = useI18n()
  if (name.wildcard) return <span className="text-gray-400">—</span>
  if (!checked) return <span className="text-xs text-gray-400">{t('ct.dns.skip')}</span>
  if (dns === undefined) return <Skeleton w="7rem" />
  if (dns === 'error') return <ErrorText />
  if (!dns.exists) return <span className="text-xs text-gray-500">{t('ct.dns.nx')}</span>
  const ips = [...dns.v4, ...dns.v6]
  if (!ips.length) return <span className="text-xs text-gray-500">{t('ct.dns.none')}</span>
  return (
    <span className="font-mono text-xs">
      {ips.slice(0, 2).map((ip, i) => (
        <span key={ip}>
          {i > 0 && ', '}
          <Link to={`/query?ip=${encodeURIComponent(ip)}`} className="underline decoration-gray-300 underline-offset-2 hover:decoration-gray-500">
            {ip}
          </Link>
        </span>
      ))}
      {ips.length > 2 && <span className="font-sans text-gray-500"> {t('ct.more', { n: ips.length - 2 })}</span>}
    </span>
  )
}

function Cover({ until, now }: { until: number | null; now: number }) {
  const { t } = useI18n()
  const day = useDay()
  if (until == null) return <span className="text-xs text-gray-500">{t('ct.cover.none')}</span>
  const days = Math.floor((until - now) / DAY)
  return (
    <span className="inline-flex items-center gap-2">
      {day(until)}
      {days <= SOON_DAYS && <Badge cls={BADGE.soon}>{t('ct.daysLeft', { n: days })}</Badge>}
    </span>
  )
}

function ShowAll({ all, total, onToggle }: { all: boolean; total: number; onToggle: () => void }) {
  const { t } = useI18n()
  if (total <= PREVIEW_ROWS) return null
  return (
    <div className="flex justify-center border-t border-gray-100 px-4 py-2">
      <button type="button" onClick={onToggle} className="text-xs text-gray-500 hover:text-gray-900">
        {all ? t('asn.showLess') : t('asn.showAll', { n: total })}
      </button>
    </div>
  )
}

const th = 'px-4 py-2.5 font-semibold whitespace-nowrap'
const btn = 'rounded-lg border border-gray-200 px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50'

function NamesCard({ domain, names, now }: { domain: string; names: NameInfo[]; now: number }) {
  const { t, locale } = useI18n()
  const day = useDay()
  const [all, setAll] = useState(false)
  const [copied, setCopied] = useState(false)
  const hosts = useMemo(() => names.filter((n) => !n.wildcard).slice(0, DNS_MAX).map((n) => n.name), [names])
  const checked = useMemo(() => new Set(hosts), [hosts])
  const dns = useDns(hosts)
  const resolvable = names.filter((n) => !n.wildcard).length
  const shown = all ? names : names.slice(0, PREVIEW_ROWS)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(names.map((n) => n.name).join('\n'))
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard unavailable: the download button still works */
    }
  }
  const download = () => {
    const url = URL.createObjectURL(new Blob([namesCsv(names)], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${domain}-names.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <Card className="mt-4 overflow-hidden">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3 p-5">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">
            {t('ct.names.title')} <span className="font-normal text-gray-500">({names.length.toLocaleString(locale)})</span>
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-gray-500">{t('ct.names.desc')}</p>
        </div>
        <div className="flex gap-2" data-screenshot-exclude>
          <button type="button" onClick={copy} className={btn}>
            {copied ? t('rng.copied') : t('ct.copyAll')}
          </button>
          <button type="button" onClick={download} className={btn}>
            {t('ct.csv')}
          </button>
        </div>
      </div>
      <div className="overflow-x-auto border-t border-gray-200">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left">
              <th className={th}>{t('ct.col.name')}</th>
              <th className={`${th} text-right`}>{t('ct.col.count')}</th>
              <th className={th}>{t('ct.col.first')}</th>
              <th className={th}>{t('ct.col.last')}</th>
              <th className={th}>{t('ct.col.cover')}</th>
              <th className={th}>{t('ct.col.dns')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {shown.map((n) => (
              <tr key={n.name} className="hover:bg-gray-50">
                <td className={`${td} font-mono text-xs`}>
                  <span className="inline-flex items-center gap-2">
                    {n.name}
                    {n.wildcard && <Badge cls="bg-sky-50 font-sans text-sky-700 ring-sky-200">{t('ct.wildcard')}</Badge>}
                  </span>
                </td>
                <td className={`${td} text-right tabular-nums`}>{n.count.toLocaleString(locale)}</td>
                <td className={td}>{day(n.first)}</td>
                <td className={td}>{day(n.last)}</td>
                <td className={td}>
                  <Cover until={n.coveredUntil} now={now} />
                </td>
                <td className={td}>
                  <DnsCell name={n} dns={dns[n.name]} checked={checked.has(n.name)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ShowAll all={all} total={names.length} onToggle={() => setAll((v) => !v)} />
      {resolvable > DNS_MAX && <p className="border-t border-gray-100 px-5 py-2 text-xs text-gray-500">{t('ct.dns.limit', { n: DNS_MAX })}</p>}
    </Card>
  )
}

const STATUS_KEY: Record<CertStatus, Key> = { valid: 'ct.st.valid', soon: 'ct.st.soon', expired: 'ct.st.expired', revoked: 'ct.st.revoked' }

function CertsCard({ certs, now }: { certs: Cert[]; now: number }) {
  const { t, locale } = useI18n()
  const day = useDay()
  const [all, setAll] = useState(false)
  const shown = all ? certs : certs.slice(0, PREVIEW_ROWS)
  return (
    <Card className="mt-4 overflow-hidden">
      <div className="p-5">
        <h2 className="text-base font-semibold">
          {t('ct.certs.title')} <span className="font-normal text-gray-500">({certs.length.toLocaleString(locale)})</span>
        </h2>
      </div>
      <div className="overflow-x-auto border-t border-gray-200">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left">
              <th className={th}>{t('ct.col.issued')}</th>
              <th className={th}>{t('ct.col.expires')}</th>
              <th className={th}>{t('ct.col.status')}</th>
              <th className={th}>{t('ct.col.issuer')}</th>
              <th className={th}>{t('ct.col.names')}</th>
              <th className={th}>{t('ct.col.view')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {shown.map((c) => {
              const st = certStatus(c, now)
              return (
                <tr key={c.id} className="hover:bg-gray-50">
                  <td className={td}>{day(c.notBefore)}</td>
                  <td className={td}>{day(c.notAfter)}</td>
                  <td className={td}>
                    <Badge cls={BADGE[st]}>{t(STATUS_KEY[st])}</Badge>
                  </td>
                  <td className={td}>{c.issuer}</td>
                  <td className="px-4 py-2.5 align-middle font-mono text-xs" title={c.names.join('\n')}>
                    {c.names.slice(0, 3).join(', ')}
                    {c.names.length > 3 && <span className="font-sans text-gray-500"> {t('ct.more', { n: c.names.length - 3 })}</span>}
                  </td>
                  <td className={td}>
                    <a href={c.link} target="_blank" rel="noreferrer noopener" className="text-xs underline decoration-gray-300 underline-offset-2 hover:decoration-gray-500">
                      crt.sh
                    </a>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <ShowAll all={all} total={certs.length} onToggle={() => setAll((v) => !v)} />
    </Card>
  )
}

export default function Certs() {
  const { t, locale } = useI18n()
  const day = useDay()
  const [params, setParams] = useSearchParams()
  const q = (params.get('domain') ?? '').trim()
  const source: CertSource = params.get('source') === 'crtsh' ? 'crtsh' : 'certspotter'
  const [input, setInput] = useState(q)
  const [page, setPage] = useState(1)
  useEffect(() => setInput(q), [q])

  const domain = q ? parseDomain(q) : null
  const res = useAsync(domain ? (signal) => fetchCerts(domain, source, signal, setPage) : null, [domain, source])
  const data = res.data
  // One clock reading per result, so every badge on the page agrees
  const now = useMemo(() => Date.now(), [data]) // eslint-disable-line react-hooks/exhaustive-deps
  const sum = useMemo(() => (data ? summarize(data.certs, now) : null), [data, now])

  const go = (v: string, src: CertSource = 'certspotter') => {
    const d = v.trim()
    setPage(1)
    setParams(d ? (src === 'crtsh' ? { domain: d, source: src } : { domain: d }) : {})
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    go(input)
  }

  const kind = res.error instanceof CertError ? res.error.kind : 'other'
  const wild = sum?.names.filter((n) => n.wildcard).length ?? 0
  const switchBtn = domain && (
    <button type="button" onClick={() => go(domain, source === 'crtsh' ? 'certspotter' : 'crtsh')} className={btn} data-screenshot-exclude>
      {t(source === 'crtsh' ? 'ct.fullBack' : 'ct.full')}
    </button>
  )

  return (
    <>
      <PageHeader title={t('nav.certs.title')}>{t('ct.desc')}</PageHeader>

      <Card className="mb-4 p-4">
        <form onSubmit={onSubmit} className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t('ct.placeholder')}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-sm outline-none focus:border-blue-500"
          />
          <button type="submit" disabled={!input.trim() || res.loading} className="shrink-0 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            {t('ct.submit')}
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
        {q && !domain && <p className="mt-2 text-xs text-red-500">{t('ct.invalid', { q })}</p>}
      </Card>

      {domain && res.loading && (
        <Card className="p-4">
          <div className="grid gap-3">
            <Skeleton w="12rem" />
            <Skeleton w="20rem" />
          </div>
          <p className="mt-3 text-xs text-gray-500" aria-live="polite">
            {source === 'crtsh' ? t('ct.loadingFull') : t('ct.loading', { n: page, max: MAX_PAGES })}
          </p>
        </Card>
      )}

      {domain && !res.loading && res.error && (
        <Card className="p-5">
          <p className="text-sm text-red-600">
            {kind === 'rate' ? t('ct.err.rate') : kind === 'unsupported' ? t('ct.err.unsupported') : kind === 'crtsh' ? t('ct.err.crtsh', { msg: res.error.message }) : t('common.failedWith', { msg: res.error.message })}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {kind !== 'unsupported' && (
              <button type="button" onClick={res.retry} className={btn}>
                {t('common.retry')}
              </button>
            )}
            {kind !== 'unsupported' && switchBtn}
          </div>
        </Card>
      )}

      {domain && !res.loading && data && sum && (
        <>
          <Card className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-mono text-base font-semibold break-all">{data.domain}</h2>
                <p className="mt-1 text-xs text-gray-500">{t(data.source === 'crtsh' ? 'ct.source.crt' : 'ct.source.cs')}</p>
              </div>
              {switchBtn}
            </div>
            {data.certs.length > 0 ? (
              <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-gray-100 pt-4 lg:grid-cols-4">
                <Stat label={t('ct.sum.certs')} sub={t('ct.sum.valid', { n: sum.valid.toLocaleString(locale) })}>
                  {data.certs.length.toLocaleString(locale)}
                </Stat>
                <Stat label={t('ct.sum.names')} sub={wild > 0 && t('ct.sum.wild', { n: wild })}>
                  {sum.names.length.toLocaleString(locale)}
                </Stat>
                <Stat label={t('ct.sum.issuers')} sub={sum.issuers.map((i) => `${i.name} × ${i.count}`).join(t('common.listSep'))}>
                  {sum.issuers.length.toLocaleString(locale)}
                </Stat>
                <Stat label={t('ct.sum.next')} sub={sum.next && <span className="font-mono">{sum.next.name}</span>}>
                  {sum.next?.coveredUntil != null ? day(sum.next.coveredUntil) : '—'}
                </Stat>
              </div>
            ) : (
              <p className="mt-4 border-t border-gray-100 pt-4 text-sm text-gray-700">
                {t('ct.empty', { domain: data.domain })}
                {data.source === 'certspotter' && <span className="text-gray-500"> {t('ct.emptyHint')}</span>}
              </p>
            )}
            {data.truncated && <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">{t('ct.truncated', { n: data.certs.length.toLocaleString(locale) })}</p>}
          </Card>

          {sum.names.length > 0 && <NamesCard key={`${data.source}|${data.domain}`} domain={data.domain} names={sum.names} now={now} />}
          {data.certs.length > 0 && <CertsCard key={`c|${data.source}|${data.domain}`} certs={data.certs} now={now} />}
        </>
      )}

      <div className="mt-4 space-y-1 text-xs leading-relaxed text-gray-500">
        <p>{t('ct.note.live')}</p>
        <p>{t('ct.note.wildcard')}</p>
        <p>{t('ct.note.direct')}</p>
      </div>
    </>
  )
}
