import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Card, CopyButton, PageHeader, Skeleton, cx } from '../components/ui'
import { useI18n, type Key } from '../i18n'
import { useAsync } from '../lib/hooks'
import { NoSuchDomainError, checkMail, parseDomain, parseSelector, type Finding, type Status } from '../lib/mail'

const EXAMPLES = ['gmail.com', 'github.com', 'example.com']

const BADGE: Record<Status, { key: Key; cls: string; dot: string }> = {
  pass: { key: 'mail.badge.pass', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200', dot: 'bg-emerald-500' },
  warn: { key: 'mail.badge.warn', cls: 'bg-amber-50 text-amber-700 ring-amber-200', dot: 'bg-amber-500' },
  fail: { key: 'mail.badge.fail', cls: 'bg-rose-50 text-rose-700 ring-rose-200', dot: 'bg-rose-500' },
  info: { key: 'mail.badge.info', cls: 'bg-gray-50 text-gray-600 ring-gray-200', dot: 'bg-gray-400' },
}

function Badge({ status }: { status: Status }) {
  const { t } = useI18n()
  return <span className={cx('shrink-0 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset', BADGE[status].cls)}>{t(BADGE[status].key)}</span>
}

function Findings({ list }: { list: Finding[] }) {
  const { t } = useI18n()
  return (
    <ul className="space-y-1.5 text-sm">
      {list.map((x, i) => (
        <li key={i} className="flex gap-2">
          <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', BADGE[x.status].dot)} aria-hidden />
          <span className="min-w-0 break-words">
            <span className="sr-only">{t(BADGE[x.status].key)}: </span>
            {t(x.label[0], x.label[1])}
          </span>
        </li>
      ))}
    </ul>
  )
}

function RecordBox({ name, value }: { name?: string; value: string }) {
  const { t } = useI18n()
  return (
    <div className="mt-3">
      <div className="text-xs text-gray-500">
        {t('mail.record')}
        {name && <span className="ml-1 font-mono">{name}</span>}
      </div>
      <div className="mt-1 flex items-start gap-1 rounded-lg bg-gray-50 py-1.5 pr-1 pl-3">
        <code className="min-w-0 flex-1 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">{value}</code>
        <CopyButton text={value} className="shrink-0" />
      </div>
    </div>
  )
}

function Section({ title, what, status, children }: { title: string; what: string; status: Status; children: ReactNode }) {
  return (
    <Card className="mt-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          <p className="mt-0.5 text-xs text-gray-500">{what}</p>
        </div>
        <Badge status={status} />
      </div>
      <div className="mt-3">{children}</div>
    </Card>
  )
}

const th = 'px-3 py-2 text-left font-semibold whitespace-nowrap'
const cell = 'px-3 py-2 align-top'

export default function MailCheck() {
  const { t, rich } = useI18n()
  const [params, setParams] = useSearchParams()
  const q = (params.get('domain') ?? '').trim()
  const qs = (params.get('selector') ?? '').trim()
  const [input, setInput] = useState(q)
  const [selInput, setSelInput] = useState(qs)
  useEffect(() => setInput(q), [q])
  useEffect(() => setSelInput(qs), [qs])

  const domain = q ? parseDomain(q) : null
  const selector = qs ? parseSelector(qs) : null
  const valid = !!domain && (!qs || !!selector)
  const res = useAsync(valid ? (signal) => checkMail(domain!, selector, signal) : null, [domain, selector, valid])
  const r = res.data

  const go = (d: string, s = '') => {
    const next: Record<string, string> = {}
    if (d.trim()) next.domain = d.trim()
    if (d.trim() && s.trim()) next.selector = s.trim()
    setParams(next)
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    go(input, selInput)
  }
  const inputCls = 'min-w-0 rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-sm outline-none focus:border-blue-500'

  return (
    <>
      <PageHeader title={t('nav.mail.title')}>{t('mail.desc')}</PageHeader>

      <Card className="mb-4 p-4">
        <form onSubmit={onSubmit} className="flex flex-wrap gap-2">
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={t('mail.placeholder')} aria-label={t('mail.placeholder')} spellCheck={false} autoCapitalize="off" autoCorrect="off" className={cx(inputCls, 'flex-[3_1_14rem]')} />
          <input value={selInput} onChange={(e) => setSelInput(e.target.value)} placeholder={t('mail.selector')} aria-label={t('mail.selector')} spellCheck={false} autoCapitalize="off" autoCorrect="off" className={cx(inputCls, 'flex-[1_1_10rem]')} />
          <button type="submit" disabled={!input.trim() || res.loading} className="shrink-0 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            {t('mail.submit')}
          </button>
        </form>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
          <span className="mr-0.5">{t('calc.examples')}</span>
          {EXAMPLES.map((ex) => (
            <button key={ex} type="button" onClick={() => go(ex)} className="rounded-full border border-gray-200 px-2 py-0.5 font-mono text-xs text-gray-700 hover:bg-gray-50">
              {ex}
            </button>
          ))}
        </div>
        {q && !domain && <p className="mt-2 text-xs text-red-500">{t('mail.invalid', { q })}</p>}
        {qs && !selector && <p className="mt-2 text-xs text-red-500">{t('mail.selectorInvalid', { q: qs })}</p>}
      </Card>

      {valid && res.loading && (
        <Card className="p-5">
          <div className="grid gap-3">
            <Skeleton w="14rem" />
            <Skeleton w="22rem" />
            <Skeleton w="18rem" />
          </div>
          <p className="mt-3 text-xs text-gray-500" aria-live="polite">
            {t('mail.loading')}
          </p>
        </Card>
      )}

      {valid && !res.loading && res.error && (
        <Card className="p-5 text-sm">
          <p className="text-red-500">{res.error instanceof NoSuchDomainError ? t('mail.nxdomain', { domain: domain! }) : t('common.failedWith', { msg: res.error.message })}</p>
          {!(res.error instanceof NoSuchDomainError) && (
            <button type="button" onClick={res.retry} className="mt-2 rounded-md border border-gray-200 px-3 py-1 text-sm font-medium hover:bg-gray-50">
              {t('common.retry')}
            </button>
          )}
        </Card>
      )}

      {valid && !res.loading && r && (
        <>
          <Card className="flex items-center gap-3 p-5">
            <Badge status={r.overall} />
            <p className="text-sm">{t(r.overall === 'fail' ? 'mail.overall.fail' : r.overall === 'warn' ? 'mail.overall.warn' : 'mail.overall.pass', { domain: r.domain })}</p>
          </Card>

          <Section title={t('mail.mx.title')} what={t('mail.mx.what')} status={r.mx.status}>
            <Findings list={r.mx.findings} />
            {r.mx.hosts.length > 0 && (
              <div className="mt-3 overflow-x-auto rounded-lg border border-gray-200">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 bg-gray-50">
                      <th className={th}>{t('mail.mx.col.prio')}</th>
                      <th className={th}>{t('mail.mx.col.host')}</th>
                      <th className={th}>{t('mail.mx.col.addr')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {r.mx.hosts.map((h) => (
                      <tr key={`${h.priority}-${h.host}`}>
                        <td className={cx(cell, 'tabular-nums')}>{h.priority}</td>
                        <td className={cx(cell, 'font-mono break-all')}>{h.host}</td>
                        <td className={cx(cell, 'font-mono text-xs leading-relaxed')}>
                          {[...h.v4, ...h.v6].length
                            ? [...h.v4, ...h.v6].map((ip) => (
                                <Link key={ip} to={`/query?ip=${encodeURIComponent(ip)}`} className="mr-3 inline-block text-blue-600 hover:underline">
                                  {ip}
                                </Link>
                              ))
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section title={t('mail.spf.title')} what={t('mail.spf.what')} status={r.spf.status}>
            <Findings list={r.spf.findings} />
            {r.spf.includes.length > 0 && (
              <p className="mt-3 text-xs text-gray-500">
                {t('mail.spf.includes')}: <span className="font-mono break-all">{r.spf.includes.join(', ')}</span>
              </p>
            )}
            {r.spf.record && <RecordBox name={r.domain} value={r.spf.record} />}
          </Section>

          <Section title={t('mail.dkim.title')} what={t('mail.dkim.what')} status={r.dkim.status}>
            <Findings list={r.dkim.findings} />
            {r.dkim.keys.length > 0 && (
              <div className="mt-3 overflow-x-auto rounded-lg border border-gray-200">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 bg-gray-50">
                      <th className={th}>{t('mail.dkim.col.selector')}</th>
                      <th className={th}>{t('mail.dkim.col.key')}</th>
                      <th className={th}>{t('mail.record')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {r.dkim.keys.map((k) => (
                      <tr key={k.selector}>
                        <td className={cx(cell, 'font-mono whitespace-nowrap')}>{k.selector}</td>
                        <td className={cx(cell, 'whitespace-nowrap')}>{k.revoked ? t('mail.dkim.keyRevoked') : k.bits ? t('mail.dkim.key', { type: k.type.toUpperCase(), bits: k.bits }) : k.type.toUpperCase()}</td>
                        <td className={cx(cell, 'font-mono text-xs break-all text-gray-600')}>{k.record.length > 120 ? `${k.record.slice(0, 120)}…` : k.record}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section title={t('mail.dmarc.title')} what={t('mail.dmarc.what')} status={r.dmarc.status}>
            <Findings list={r.dmarc.findings} />
            {r.dmarc.record && <RecordBox name={`_dmarc.${r.dmarc.domain}`} value={r.dmarc.record} />}
          </Section>

          <Card className="mt-4 p-5">
            <h2 className="text-base font-semibold">{t('mail.extra.title')}</h2>
            <ul className="mt-3 divide-y divide-gray-100 text-sm">
              {r.extra.map((x) => (
                <li key={x.id} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="flex items-start justify-between gap-3">
                    <span>{t(`mail.extra.${x.id}`)}</span>
                    <span className={cx('shrink-0 text-xs whitespace-nowrap', x.record ? 'font-medium text-emerald-700' : 'text-gray-500')}>{t(x.record ? 'mail.extra.yes' : 'mail.extra.no')}</span>
                  </div>
                  {x.record && <div className="mt-1 font-mono text-xs break-all text-gray-600">{x.record}</div>}
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}

      <div className="mt-4 space-y-1 text-xs leading-relaxed text-gray-500">
        <p>{t('mail.note.scope')}</p>
        {r && <p>{t('mail.note.resolver', { resolver: r.resolver })}</p>}
        <p>{rich('mail.toHeaders', { link: <Link key="l" className="underline" to="/mail-headers">{t('nav.mailHdr.title')}</Link> })}</p>
      </div>
    </>
  )
}
