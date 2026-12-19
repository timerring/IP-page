import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Card, CopyButton, PageHeader, Skeleton, cx } from '../components/ui'
import { useI18n, type Key } from '../i18n'
import { useAsync } from '../lib/hooks'
import { fromIpSbFamily } from '../lib/sources'

const EXAMPLES = ['google.com', 'baidu.cn', 'bbc.co.uk', '8.8.8.8', '2606:4700::1111', '1.1.1.0/24', 'AS13335']

// ---------- API types ----------

/* eslint-disable @typescript-eslint/no-explicit-any */
type Rdap = Record<string, any>

interface RdapEntity {
  roles?: string[]
  handle?: string
  vcardArray?: [string, Array<[string, Record<string, unknown>, string, unknown]>]
  publicIds?: Array<{ type: string; identifier: string }>
  entities?: RdapEntity[]
}

type WhoisResponse =
  | { type: 'domain' | 'ip' | 'autnum'; query: string; source: 'rdap'; server: string; url: string; rdap: Rdap }
  | { type: 'domain'; query: string; source: 'whois'; server: string; text: string }

type Failure = { error: 'invalid' | 'notFound' | 'unsupported' | 'upstream' | 'network'; message?: string }

async function lookup(q: string, signal: AbortSignal): Promise<WhoisResponse | Failure> {
  try {
    const res = await fetch(`/api/whois?q=${encodeURIComponent(q)}`, { signal })
    const body = await res.json()
    return res.ok ? (body as WhoisResponse) : (body as Failure)
  } catch (e) {
    if (signal.aborted) throw e
    return { error: 'network', message: e instanceof Error ? e.message : String(e) }
  }
}

// ---------- RDAP helpers ----------

function vcard(e: RdapEntity | undefined, prop: string): string | undefined {
  const items = e?.vcardArray?.[1]
  if (!items) return
  for (const [name, params, , value] of items) {
    if (name !== prop) continue
    if (prop === 'adr') {
      const label = (params as { label?: string }).label
      if (label) return label.replace(/\s*\n\s*/g, ', ')
      if (Array.isArray(value)) return value.flat().filter((x) => typeof x === 'string' && x).join(', ') || undefined
      return
    }
    const v = Array.isArray(value) ? value.filter(Boolean).join(' ') : String(value ?? '')
    if (v.trim()) return v.replace(/^(mailto|tel):/i, '')
  }
}

/** depth-first search for the first entity carrying a role */
function findEntity(list: RdapEntity[] | undefined, role: string): RdapEntity | undefined {
  for (const e of list ?? []) {
    if (e.roles?.includes(role)) return e
    const sub = findEntity(e.entities, role)
    if (sub) return sub
  }
}

const eventDate = (r: Rdap, action: string): string | undefined =>
  (r.events as Array<{ eventAction: string; eventDate: string }> | undefined)?.find((e) => e.eventAction === action)?.eventDate

const remark = (r: Rdap, re: RegExp): string | undefined =>
  (r.remarks as Array<{ title?: string; description?: string[] }> | undefined)?.find((x) => re.test(x.title ?? ''))?.description?.join(' ')

// ---------- port-43 text parsing ----------

const TEXT_FIELDS: Array<[field: string, re: RegExp]> = [
  ['domain', /^(domain name|domain|domain_name)$/i],
  ['registrar', /^(registrar|sponsoring registrar|registrar name|registrar organization)$/i],
  ['created', /^(creation date|created|created on|registration time|registered|registered on|registration date|domain record activated)$/i],
  ['expires', /^(registry expiry date|expiration time|expiration date|expiry date|expires|expires on|paid-till|registrar registration expiration date)$/i],
  ['updated', /^(updated date|last updated|last update|last-update|changed|last modified|modified)$/i],
  ['status', /^(domain status|status|state)$/i],
  ['ns', /^(name server|name servers|nameserver|nameservers|nserver|dns)$/i],
  ['registrant', /^(registrant|registrant organization|registrant name|org|organization)$/i],
  ['dnssec', /^(dnssec|signing key)$/i],
]

function parseText(text: string): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*[%#>]/.test(line)) continue
    const m = line.match(/^\s*([A-Za-z][\w .\-/]*?)\s*:\s*(\S.*)$/) ?? line.match(/^\s*\[(.+?)\]\s+(\S.*)$/) // "[Name Server]  ns1" (JPRS)
    if (!m) continue
    const hit = TEXT_FIELDS.find(([, re]) => re.test(m[1].trim()))
    if (!hit) continue
    const v = m[2].trim()
    const list = (out[hit[0]] ??= [])
    if (!list.some((x) => x.toLowerCase() === v.toLowerCase())) list.push(v)
  }
  return out
}

// ---------- presentation ----------

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <Card className="p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {action}
      </div>
      <dl className="[&>div]:border-t [&>div]:border-gray-100 [&>div:first-child]:border-0">{children}</dl>
    </Card>
  )
}

function Row({ label, value, mono, copy }: { label: string; value: ReactNode; mono?: boolean; copy?: string }) {
  if (value == null || value === '' || (Array.isArray(value) && !value.length)) return null
  return (
    <div className="grid grid-cols-1 gap-0.5 py-2 sm:grid-cols-[10rem_1fr] sm:gap-3">
      <dt className="text-xs text-gray-500 sm:pt-0.5">{label}</dt>
      <dd className="min-w-0">
        <span className={cx('inline-flex max-w-full items-start gap-1 text-sm', mono && 'font-mono')}>
          <span className="min-w-0 break-words">{value}</span>
          {copy && <CopyButton text={copy} className="-my-0.5 shrink-0" />}
        </span>
      </dd>
    </div>
  )
}

function Pills({ items }: { items?: string[] }) {
  if (!items?.length) return null
  return (
    <span className="flex flex-wrap gap-1">
      {items.map((s) => (
        <span key={s} className="rounded-full bg-gray-50 px-2 py-0.5 font-sans text-xs text-gray-700 ring-1 ring-gray-200 ring-inset">
          {s}
        </span>
      ))}
    </span>
  )
}

function Lines({ items }: { items?: string[] }) {
  if (!items?.length) return null
  return (
    <span className="block">
      {items.map((s) => (
        <span key={s} className="block">
          {s}
        </span>
      ))}
    </span>
  )
}

function useDate() {
  const { locale, t } = useI18n()
  return (iso: string | undefined, relative = false): ReactNode => {
    if (!iso) return null
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return iso
    const abs = d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
    if (!relative) return <span title={iso}>{abs}</span>
    const days = Math.round((d.getTime() - Date.now()) / 86400000)
    const rel = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(Math.abs(days) >= 365 ? Math.round(days / 36.5) / 10 : days, Math.abs(days) >= 365 ? 'year' : 'day')
    return (
      <span title={iso}>
        {abs}{' '}
        <span className={cx('text-xs', days < 0 ? 'text-red-500' : days < 30 ? 'text-amber-600' : 'text-gray-500')}>
          ({days < 0 ? t('whois.expired') : rel})
        </span>
      </span>
    )
  }
}

function Contact({ title, e }: { title: string; e?: RdapEntity }) {
  const { t } = useI18n()
  if (!e) return null
  const name = vcard(e, 'fn')
  const org = vcard(e, 'org')
  const email = vcard(e, 'email')
  const tel = vcard(e, 'tel')
  const adr = vcard(e, 'adr')
  if (!name && !org && !email && !tel && !adr) return null
  return (
    <Section title={title}>
      <Row label={t('whois.f.name')} value={name} />
      <Row label={t('whois.f.org')} value={org !== name ? org : undefined} />
      <Row label={t('whois.f.email')} value={email} mono copy={email} />
      <Row label={t('whois.f.phone')} value={tel} mono />
      <Row label={t('whois.f.address')} value={adr} />
      <Row label={t('whois.f.handle')} value={e.handle} mono />
    </Section>
  )
}

function DomainRdap({ r }: { r: Rdap }) {
  const { t } = useI18n()
  const date = useDate()
  const ents = r.entities as RdapEntity[] | undefined
  const registrar = findEntity(ents, 'registrar')
  const ianaId = registrar?.publicIds?.find((p) => /iana/i.test(p.type))?.identifier
  const ns = (r.nameservers as Array<{ ldhName?: string; unicodeName?: string }> | undefined)?.map((n) => (n.ldhName ?? n.unicodeName ?? '').toLowerCase()).filter(Boolean)
  const signed = r.secureDNS?.delegationSigned
  const name = (r.ldhName ?? r.unicodeName ?? '').toLowerCase()
  return (
    <>
      <Section title={t('whois.sec.overview')}>
        <Row label={t('whois.f.domain')} value={name} mono copy={name} />
        {r.unicodeName && r.unicodeName.toLowerCase() !== name && <Row label={t('whois.f.unicode')} value={r.unicodeName} />}
        <Row label={t('whois.f.status')} value={<Pills items={r.status} />} />
        <Row label={t('whois.f.created')} value={date(eventDate(r, 'registration'))} />
        <Row label={t('whois.f.expires')} value={date(eventDate(r, 'expiration'), true)} />
        <Row label={t('whois.f.updated')} value={date(eventDate(r, 'last changed'))} />
        <Row label={t('whois.f.ns')} value={<Lines items={ns} />} mono />
        <Row label={t('whois.f.dnssec')} value={signed == null ? undefined : signed ? t('whois.dnssec.signed') : t('whois.dnssec.unsigned')} />
      </Section>
      <div className="grid content-start gap-4">
        {registrar && (
          <Section title={t('whois.sec.registrar')}>
            <Row label={t('whois.f.name')} value={vcard(registrar, 'fn') ?? vcard(registrar, 'org')} />
            <Row label={t('whois.f.ianaId')} value={ianaId} mono />
            <Row label={t('whois.f.url')} value={vcard(registrar, 'url')} mono />
            <Row label={t('whois.f.abuseEmail')} value={vcard(findEntity(registrar.entities, 'abuse'), 'email')} mono copy={vcard(findEntity(registrar.entities, 'abuse'), 'email')} />
            <Row label={t('whois.f.abusePhone')} value={vcard(findEntity(registrar.entities, 'abuse'), 'tel')} mono />
          </Section>
        )}
        <Contact title={t('whois.sec.registrant')} e={findEntity(ents, 'registrant')} />
      </div>
    </>
  )
}

function NetworkRdap({ r, type }: { r: Rdap; type: 'ip' | 'autnum' }) {
  const { t, region } = useI18n()
  const date = useDate()
  const ents = r.entities as RdapEntity[] | undefined
  const owner = findEntity(ents, 'registrant') ?? findEntity(ents, 'administrative')
  const abuse = findEntity(ents, 'abuse')
  const cidrs = (r.cidr0_cidrs as Array<{ v4prefix?: string; v6prefix?: string; length: number }> | undefined)?.map((c) => `${c.v4prefix ?? c.v6prefix}/${c.length}`)
  const range = type === 'ip' ? (r.startAddress && r.endAddress ? `${r.startAddress} - ${r.endAddress}` : undefined) : r.startAutnum != null ? (r.startAutnum === r.endAutnum || r.endAutnum == null ? `AS${r.startAutnum}` : `AS${r.startAutnum} - AS${r.endAutnum}`) : undefined
  const cc = typeof r.country === 'string' ? r.country : undefined
  const descr = remark(r, /^description$/i)
  return (
    <>
      <Section title={t('whois.sec.overview')}>
        <Row label={type === 'ip' ? t('whois.f.range') : t('whois.f.asn')} value={range} mono copy={range} />
        {type === 'ip' && <Row label={t('whois.f.cidr')} value={<Lines items={cidrs} />} mono />}
        <Row label={t('whois.f.netName')} value={r.name} mono />
        <Row label={t('whois.f.handle')} value={r.handle} mono />
        <Row label={t('whois.f.descr')} value={descr} />
        <Row label={t('whois.f.netType')} value={r.type} />
        <Row label={t('whois.f.country')} value={cc ? `${region(cc)} (${cc})` : undefined} />
        <Row label={t('whois.f.parent')} value={r.parentHandle} mono />
        <Row label={t('whois.f.status')} value={<Pills items={r.status} />} />
        <Row label={t('whois.f.created')} value={date(eventDate(r, 'registration'))} />
        <Row label={t('whois.f.updated')} value={date(eventDate(r, 'last changed'))} />
      </Section>
      <div className="grid content-start gap-4">
        <Contact title={t('whois.sec.org')} e={owner} />
        <Contact title={t('whois.sec.abuse')} e={abuse} />
      </div>
    </>
  )
}

function TextResult({ text }: { text: string }) {
  const { t } = useI18n()
  const f = parseText(text)
  const has = Object.keys(f).length > 0
  if (!has) return null
  return (
    <Section title={t('whois.sec.overview')}>
      <Row label={t('whois.f.domain')} value={f.domain?.[0]?.toLowerCase()} mono />
      <Row label={t('whois.f.status')} value={<Pills items={f.status} />} />
      <Row label={t('whois.f.registrar')} value={f.registrar?.[0]} />
      <Row label={t('whois.f.registrant')} value={f.registrant?.[0]} />
      <Row label={t('whois.f.created')} value={f.created?.[0]} mono />
      <Row label={t('whois.f.expires')} value={f.expires?.[0]} mono />
      <Row label={t('whois.f.updated')} value={f.updated?.[0]} mono />
      <Row label={t('whois.f.ns')} value={<Lines items={f.ns?.map((s) => s.toLowerCase())} />} mono />
      <Row label={t('whois.f.dnssec')} value={f.dnssec?.[0]} />
    </Section>
  )
}

function Raw({ data }: { data: WhoisResponse }) {
  const { t } = useI18n()
  const text = data.source === 'rdap' ? JSON.stringify(data.rdap, null, 2) : data.text.trim()
  return (
    <Card className="mt-4 overflow-hidden">
      <details open={data.source === 'whois'}>
        <summary className="flex cursor-pointer items-center justify-between gap-2 px-4 py-3 text-sm font-semibold select-none">
          <span>{data.source === 'rdap' ? t('whois.rawRdap') : t('whois.rawWhois')}</span>
          <CopyButton text={text} />
        </summary>
        <pre className="max-h-[32rem] overflow-auto border-t border-gray-100 bg-gray-50 px-4 py-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all text-gray-700">{text}</pre>
      </details>
    </Card>
  )
}

function Chip({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded-full border border-gray-200 px-2 py-0.5 font-mono text-gray-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700">
      {children}
    </button>
  )
}

export default function Whois() {
  const { t } = useI18n()
  const [params, setParams] = useSearchParams()
  const q = (params.get('q') ?? '').trim()
  const [input, setInput] = useState(q)
  const my4 = useAsync((s) => fromIpSbFamily(4, s), [])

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

  const res = useAsync(q ? (s) => lookup(q, s) : null, [q])
  const data = res.data && !('error' in res.data) ? res.data : undefined
  const fail = res.data && 'error' in res.data ? res.data : res.error ? ({ error: 'network', message: String(res.error) } as Failure) : undefined

  return (
    <>
      <PageHeader title={t('nav.whois.title')}>{t('whois.desc')}</PageHeader>
      <Card className="mb-4 p-4">
        <form onSubmit={onSubmit} className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t('whois.placeholder')}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-sm outline-none focus:border-blue-500"
          />
          <button type="submit" disabled={!input.trim() || res.loading} className="shrink-0 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            {t('whois.submit')}
          </button>
        </form>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
          {my4.data && (
            <>
              <span className="mr-0.5">{t('calc.myIps')}</span>
              <Chip onClick={() => go(my4.data!.ip)}>{my4.data.ip}</Chip>
              {my4.data.asn != null && <Chip onClick={() => go(`AS${my4.data!.asn}`)}>AS{my4.data.asn}</Chip>}
            </>
          )}
          <span className="mr-0.5 ml-1">{t('calc.examples')}</span>
          {EXAMPLES.map((ex) => (
            <Chip key={ex} onClick={() => go(ex)}>
              {ex}
            </Chip>
          ))}
        </div>
      </Card>

      {q && res.loading && (
        <Card className="p-4">
          <div className="grid gap-3">
            <Skeleton w="12rem" />
            <Skeleton w="20rem" />
            <Skeleton w="16rem" />
          </div>
          <p className="mt-3 text-xs text-gray-500">{t('whois.loading')}</p>
        </Card>
      )}

      {q && !res.loading && fail && (
        <Card className="p-4 text-sm">
          <p className="text-red-500">{t(`whois.err.${fail.error}` as Key, { q })}</p>
          {fail.message && <p className="mt-1 font-mono text-xs text-gray-500">{fail.message}</p>}
        </Card>
      )}

      {q && !res.loading && data && (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-500">
            <span className="font-mono text-gray-900">{data.query}</span>
            <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700 ring-1 ring-blue-200 ring-inset">{t(`whois.type.${data.type}` as Key)}</span>
            <span className="text-xs">
              {t('whois.source', { proto: data.source === 'rdap' ? 'RDAP' : 'WHOIS (port 43)', server: data.server })}
              {data.source === 'rdap' && (
                <a href={data.url} target="_blank" rel="noreferrer" className="ml-1.5 text-blue-600 hover:underline">
                  {t('whois.openRaw')}
                </a>
              )}
            </span>
          </div>
          <div className={cx('grid items-start gap-4', data.source === 'rdap' && 'lg:grid-cols-2')}>
            {data.source === 'whois' ? <TextResult text={data.text} /> : data.type === 'domain' ? <DomainRdap r={data.rdap} /> : <NetworkRdap r={data.rdap} type={data.type} />}
          </div>
          <Raw data={data} />
        </>
      )}
    </>
  )
}
