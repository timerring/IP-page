import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Card, CopyButton, Flag, PageHeader, Skeleton, cx } from '../components/ui'
import { useI18n, type Key } from '../i18n'
import { usePersistentState } from '../lib/hooks'
import { audit, CORE, detect, formatTarget, MAX_HOPS, parseTarget, trace, type Check, type CheckState, type Step, type Trace } from '../lib/headers'
import { GlobalpingError, HTTP_METHODS, type HttpMethod, type Quota } from '../lib/latency'

const EXAMPLES = ['github.com', 'http://wikipedia.org', 'cloudflare.com', 'www.taobao.com']

/** Where the request is sent from: '' lets Globalping pick any probe */
const FROM = ['', 'US', 'DE', 'GB', 'JP', 'SG', 'HK', 'CN', 'IN', 'BR', 'AU']

const STATE_CLS: Record<CheckState, string> = {
  good: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  warn: 'bg-amber-50 text-amber-700 ring-amber-200',
  missing: 'bg-rose-50 text-rose-700 ring-rose-200',
  optional: 'bg-gray-50 text-gray-600 ring-gray-200',
  na: 'bg-gray-50 text-gray-600 ring-gray-200',
}

const badge = 'inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ring-1 ring-inset'

function codeCls(code: number) {
  if (code < 300) return 'bg-emerald-50 text-emerald-700 ring-emerald-200'
  if (code < 400) return 'bg-sky-50 text-sky-700 ring-sky-200'
  if (code < 500) return 'bg-amber-50 text-amber-700 ring-amber-200'
  return 'bg-rose-50 text-rose-700 ring-rose-200'
}

const minutesUntil = (at: number) => Math.max(1, Math.ceil((at - Date.now()) / 60000))

function Chip({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded-full border border-gray-200 px-2 py-0.5 font-mono text-xs text-gray-700 hover:bg-gray-50">
      {children}
    </button>
  )
}

function StepRow({ step, index, active, onSelect }: { step: Step; index: number; active: boolean; onSelect: () => void }) {
  const { t, locale } = useI18n()
  const h = step.http
  const cert = h?.cert
  const meta: ReactNode[] = []
  if (step.address) meta.push(<span className="font-mono">{step.address}</span>)
  if (step.time != null) meta.push(`${Math.round(step.time)} ms`)
  if (cert?.protocol) meta.push(cert.protocol)
  if (cert) {
    meta.push(
      cert.authorized ? (
        <span>
          {t('hdr.cert.ok')}
          {cert.issuer && ` · ${cert.issuer}`}
          {cert.expiresAt && ` · ${t('hdr.cert.expires', { date: new Date(cert.expiresAt).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' }) })}`}
        </span>
      ) : (
        <span className="text-rose-600">{t('hdr.cert.bad')}</span>
      ),
    )
  }
  return (
    <li>
      <button type="button" onClick={onSelect} aria-pressed={active} className={cx('flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-gray-50', active && 'bg-gray-50')}>
        <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-gray-200 text-[11px] font-semibold text-gray-700">{index + 1}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {step.status === 'pending' ? (
              <Skeleton w="3rem" />
            ) : h ? (
              <span className={cx(badge, codeCls(h.code))}>
                {h.code}
                {h.codeName ? ` ${h.codeName}` : ''}
              </span>
            ) : (
              <span className={cx(badge, STATE_CLS.missing)}>{t('hdr.step.failed')}</span>
            )}
            <span className="font-mono text-sm break-all">{step.url}</span>
          </span>
          {meta.length > 0 && (
            <span className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-gray-500">
              {meta.map((m, i) => (
                <span key={i}>
                  {i > 0 && <span className="mr-2 text-gray-300">·</span>}
                  {m}
                </span>
              ))}
            </span>
          )}
          {step.status === 'failed' && step.error && <span className="mt-1 block text-xs break-all text-rose-600">{step.error === 'timeout' ? t('hdr.step.timeout') : step.error}</span>}
          {step.next && (
            <span className="mt-1 block text-xs text-gray-500">
              {t('hdr.step.redirects')} <span className="font-mono break-all text-gray-700">{step.next}</span>
            </span>
          )}
        </span>
      </button>
    </li>
  )
}

function CheckRow({ c }: { c: Check }) {
  const { t } = useI18n()
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-mono text-sm font-medium">{c.header}</span>
        <span className={cx(badge, STATE_CLS[c.state])}>{t(`hdr.state.${c.state}`)}</span>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-gray-500">{t(`hdr.what.${c.id}`)}</p>
      {c.note && (
        <p className={cx('mt-1 text-xs leading-relaxed', c.state === 'warn' ? 'text-amber-700' : 'text-gray-600')}>
          {t(`hdr.note.${c.note}`)}
          {c.note === 'cookieFlags' && c.items && <span className="font-mono"> {c.items.join(', ')}</span>}
        </p>
      )}
      {c.note === 'leakFound' && c.items && (
        <ul className="mt-1 space-y-0.5">
          {c.items.map((s) => (
            <li key={s} className="font-mono text-xs break-all text-gray-700">{s}</li>
          ))}
        </ul>
      )}
      {c.value && <p className="mt-1.5 line-clamp-3 rounded-md bg-gray-50 px-2 py-1 font-mono text-xs break-all text-gray-700" title={c.value}>{c.value}</p>}
    </li>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className="mt-0.5 text-sm break-all">{children}</dd>
    </div>
  )
}

export default function Headers() {
  const { t, region } = useI18n()
  const [params, setParams] = useSearchParams()
  const q = (params.get('url') ?? '').trim()
  const from = FROM.includes(params.get('from') ?? '') ? (params.get('from') as string) : ''
  const method: HttpMethod = params.get('method') === 'GET' ? 'GET' : 'HEAD'
  const target = q ? parseTarget(q) : null
  const targetUrl = target ? formatTarget(target) : ''

  const [input, setInput] = useState(q)
  const [fromSel, setFromSel] = useState(from)
  const [methodSel, setMethodSel] = useState<HttpMethod>(method)
  const [token] = usePersistentState('globalping-token', '')
  const [result, setResult] = useState<Trace | null>(null)
  const [error, setError] = useState<string>('')
  const [quota, setQuota] = useState<Quota | undefined>()
  const [sel, setSel] = useState<number | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => setInput(q), [q])
  useEffect(() => setFromSel(from), [from])
  useEffect(() => setMethodSel(method), [method])

  const tRef = useRef(t)
  tRef.current = t

  useEffect(() => {
    setResult(null)
    setError('')
    setSel(null)
    const tg = targetUrl ? parseTarget(targetUrl) : null
    if (!tg) return
    const ctrl = new AbortController()
    trace({
      target: tg,
      method,
      location: from ? { country: from } : { magic: 'world' },
      token: token || undefined,
      signal: ctrl.signal,
      onUpdate: (r) => !ctrl.signal.aborted && setResult(r),
      onQuota: (qt) => !ctrl.signal.aborted && setQuota(qt),
    }).catch((e) => {
      if (ctrl.signal.aborted) return
      const tt = tRef.current
      if (!(e instanceof GlobalpingError)) return setError(tt('lat.err.generic', { msg: e instanceof Error ? e.message : String(e) }))
      if (e.status === 429) return setError(tt('lat.err.rateLimited', { min: minutesUntil(e.resetAt ?? Date.now() + 3600000) }))
      if (e.type === 'no_probes_found') return setError(tt('lat.err.noProbes'))
      if (e.status === 400) return setError(tt('lat.err.invalid', { msg: e.message }))
      setError(tt('lat.err.generic', { msg: e.message }))
    })
    return () => ctrl.abort()
  }, [targetUrl, from, method, token, nonce])

  const go = (v: string, f = fromSel, m = methodSel) => {
    const s = v.trim()
    setInput(s)
    const next: Record<string, string> = {}
    if (s) next.url = s
    if (f) next.from = f
    if (m !== 'HEAD') next.method = m
    // the same query again is a rerun, not a no-op
    if (s === q && f === from && m === method) setNonce((n) => n + 1)
    else setParams(next)
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    go(input)
  }

  const steps = result?.steps ?? []
  const lastIdx = steps.length - 1
  const shown = sel != null && sel <= lastIdx ? sel : lastIdx
  const step = steps[shown]
  const final = result?.done ? steps[lastIdx] : undefined
  // a chain cut short ends on a redirect, which has nothing worth auditing
  const finalOk = final?.status === 'ok' && !!final.http && !final.next
  const finalScheme = final?.url.startsWith('http://') ? 'http' : 'https'
  const checks = finalOk ? audit(final!.headers, finalScheme) : []
  const core = checks.filter((c) => CORE.includes(c.id) && c.state !== 'na')
  const passed = core.filter((c) => c.state === 'good').length
  const tech = finalOk ? detect(final!.headers) : null
  const probe = result?.probe
  const select = 'rounded-lg border border-gray-200 bg-white px-2 py-2 text-sm outline-none focus:border-blue-500'

  const stopKey: Key | null = result?.stop ? `hdr.stop.${result.stop}` : null
  const scoreCls = !core.length ? '' : passed === core.length ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : passed >= core.length / 2 ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-rose-200 bg-rose-50 text-rose-800'

  return (
    <>
      <PageHeader title={t('nav.hdr.title')}>{t('hdr.desc')}</PageHeader>

      <Card className="mb-4 p-4">
        <form onSubmit={onSubmit} className="flex flex-wrap gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t('hdr.placeholder')}
            aria-label={t('hdr.placeholder')}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="min-w-0 flex-1 basis-64 rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-sm outline-none focus:border-blue-500"
          />
          <select value={fromSel} onChange={(e) => setFromSel(e.target.value)} aria-label={t('hdr.from')} title={t('hdr.from')} className={select}>
            {FROM.map((cc) => (
              <option key={cc} value={cc}>
                {cc ? region(cc) : t('hdr.fromAny')}
              </option>
            ))}
          </select>
          <select value={methodSel} onChange={(e) => setMethodSel(e.target.value as HttpMethod)} aria-label={t('hdr.method')} title={t('hdr.method')} className={select}>
            {HTTP_METHODS.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          <button type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500">{t('hdr.submit')}</button>
        </form>
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
          <span>{t('hdr.examples')}</span>
          {EXAMPLES.map((e) => (
            <Chip key={e} onClick={() => go(e)}>{e}</Chip>
          ))}
        </div>
        {q && !target && <p className="mt-2 text-xs text-red-500">{t('hdr.invalid', { url: q })}</p>}
      </Card>

      {error && <Card className="mb-4 border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</Card>}

      {!q && !error && <Card className="p-5 text-sm leading-relaxed text-gray-500">{t('hdr.how')}</Card>}

      {result && steps.length > 0 && (
        <>
          <Card className="overflow-hidden">
            <div className="border-b border-gray-200 px-4 py-3">
              <h2 className="text-base font-semibold">{t('hdr.chain.title')}</h2>
              <p className="mt-1 text-xs text-gray-500">
                {probe ? (
                  <>
                    {t('hdr.chain.from')} <Flag cc={probe.cc} />
                    {[probe.city, region(probe.cc)].filter(Boolean).join(', ')}
                    {probe.network && ` · ${probe.network}`}
                    {probe.asn ? ` (AS${probe.asn})` : ''}
                  </>
                ) : (
                  t('hdr.chain.waiting')
                )}
              </p>
            </div>
            <ol className="divide-y divide-gray-100">
              {steps.map((s, i) => (
                <StepRow key={i} step={s} index={i} active={i === shown && steps.length > 1} onSelect={() => setSel(i)} />
              ))}
            </ol>
            {stopKey && <p className="border-t border-gray-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">{t(stopKey, { n: MAX_HOPS })}</p>}
          </Card>

          {finalOk && (
            <Card className="mt-4 overflow-hidden">
              <div className="border-b border-gray-200 px-4 py-3">
                <h2 className="text-base font-semibold">{t('hdr.sec.title')}</h2>
                <p className="mt-1 text-xs leading-relaxed text-gray-500">{t('hdr.sec.desc')}</p>
              </div>
              {core.length > 0 && <p className={cx('border-b px-4 py-2.5 text-sm font-medium', scoreCls)}>{t('hdr.sec.score', { n: passed, total: core.length })}</p>}
              <ul className="divide-y divide-gray-100">
                {checks.map((c) => (
                  <CheckRow key={c.id} c={c} />
                ))}
              </ul>
            </Card>
          )}

          {tech && (
            <Card className="mt-4 px-4 py-3.5">
              <h2 className="text-base font-semibold">{t('hdr.tech.title')}</h2>
              <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                <Field label={t('hdr.tech.cdn')}>
                  {tech.cdn.length ? (
                    tech.cdn.map((c) => (
                      <span key={c.name} className="mr-3 inline-block">
                        {c.name} <span className="font-mono text-xs text-gray-500">({c.evidence})</span>
                      </span>
                    ))
                  ) : (
                    <span className="text-gray-500">{t('hdr.tech.none')}</span>
                  )}
                </Field>
                <Field label={t('hdr.tech.server')}>{tech.server ? <span className="font-mono">{tech.server}</span> : '—'}</Field>
                {tech.poweredBy && <Field label="X-Powered-By"><span className="font-mono">{tech.poweredBy}</span></Field>}
                <Field label={t('hdr.tech.cache')}>
                  {tech.cache ? (
                    <>
                      <span className="font-mono">{tech.cache.value}</span> <span className="font-mono text-xs text-gray-500">({tech.cache.header})</span>
                    </>
                  ) : (
                    '—'
                  )}
                  {tech.age && <span className="ml-2 text-xs text-gray-500">{t('hdr.tech.age', { s: tech.age })}</span>}
                </Field>
                <Field label="Cache-Control">{tech.cacheControl ? <span className="font-mono">{tech.cacheControl}</span> : '—'}</Field>
                <Field label={t('hdr.tech.encoding')}>{tech.encoding ? <span className="font-mono">{tech.encoding}</span> : <span className="text-gray-500">{t('hdr.tech.noEncoding')}</span>}</Field>
                <Field label="HTTP/3">{tech.h3 ? <span title={tech.h3}>{t('hdr.tech.h3yes')}</span> : <span className="text-gray-500">{t('hdr.tech.h3no')}</span>}</Field>
              </dl>
            </Card>
          )}

          {step && step.headers.length > 0 && (
            <Card className="mt-4 overflow-hidden">
              <div className="flex items-start justify-between gap-3 border-b border-gray-200 px-4 py-3">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold">{t('hdr.all.title', { n: step.headers.length })}</h2>
                  <p className="mt-1 font-mono text-xs break-all text-gray-500">
                    {steps.length > 1 && `${shown + 1}. `}
                    {step.url}
                  </p>
                </div>
                <CopyButton text={step.http?.headers ?? ''} className="shrink-0" />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-gray-100">
                    {step.headers.map(([k, v], i) => (
                      <tr key={i} className="align-top hover:bg-gray-50">
                        <td className="px-4 py-2 font-mono text-xs font-medium whitespace-nowrap text-gray-700">{k}</td>
                        <td className="px-4 py-2 font-mono text-xs break-all text-gray-600">{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {steps.length > 1 && <p className="border-t border-gray-200 px-4 py-2.5 text-xs text-gray-500">{t('hdr.all.pick')}</p>}
            </Card>
          )}

          <div className="mt-4 space-y-1 text-xs leading-relaxed text-gray-500">
            <p>{t('hdr.note.probe')}</p>
            {method === 'HEAD' && <p>{t('hdr.note.head')}</p>}
            {quota && <p>{t('lat.quota', { remaining: quota.remaining, limit: quota.limit, min: minutesUntil(quota.resetAt) })}</p>}
          </div>
        </>
      )}
    </>
  )
}
