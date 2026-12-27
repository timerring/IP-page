import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Card, Flag, PageHeader, Skeleton, Switch, cx } from '../components/ui'
import { useI18n } from '../i18n'
import { useAsync, usePersistentState } from '../lib/hooks'
import type { Span } from '../lib/ipcalc'
import { FORMATS, MAX_TARGETS, build, fetchPrefixes, parseTargets, setName, targetLabel, toSpan, type Target } from '../lib/ranges'

const EXAMPLES = ['AS4134', 'AS13335', 'AS4134, AS4837, AS9808', 'JP', 'CN']

/** The list on screen stops here; copy and download always carry every line */
const PREVIEW_LINES = 300

interface Loaded {
  target: Target
  /** Prefixes as the source returned them, or null when the request failed */
  prefixes: string[] | null
}

function Chip({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded-full border border-gray-200 px-2 py-0.5 font-mono text-xs text-gray-700 hover:bg-gray-50">
      {children}
    </button>
  )
}

function TargetRow({ l }: { l: Loaded }) {
  const { t, locale, region } = useI18n()
  const asn = l.target.kind === 'asn'
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
      <span className="font-medium">
        {asn ? (
          <Link to={`/asn?asn=${l.target.id}`} className="font-mono text-blue-600 hover:underline">
            AS{l.target.id}
          </Link>
        ) : (
          <>
            <Flag cc={l.target.id} />
            {region(l.target.id)}
          </>
        )}
      </span>
      <span className="text-xs text-gray-500">{t(asn ? 'rng.kind.asn' : 'rng.kind.country')}</span>
      <span className={cx('ml-auto text-xs whitespace-nowrap', l.prefixes == null ? 'text-red-500' : l.prefixes.length ? 'text-gray-700' : 'text-amber-600')}>
        {l.prefixes == null ? t('rng.err') : l.prefixes.length ? t('rng.count', { n: l.prefixes.length.toLocaleString(locale) }) : t('rng.empty')}
      </span>
    </li>
  )
}

export default function IpRanges() {
  const { t, locale } = useI18n()
  const [params, setParams] = useSearchParams()
  const q = (params.get('q') ?? '').trim()
  const [input, setInput] = useState(q)
  useEffect(() => setInput(q), [q])

  const [v4, setV4] = usePersistentState('rng-v4', true)
  const [v6, setV6] = usePersistentState('rng-v6', true)
  const [merge, setMerge] = usePersistentState('rng-merge', true)
  const [formatId, setFormatId] = usePersistentState('rng-format', 'cidr')
  const format = FORMATS.find((f) => f.id === formatId) ?? FORMATS[0]
  const [copied, setCopied] = useState(false)

  const parsed = useMemo(() => parseTargets(q), [q])
  const tooMany = parsed.targets.length > MAX_TARGETS
  const valid = q !== '' && parsed.bad.length === 0 && parsed.targets.length > 0 && !tooMany
  const key = parsed.targets.map((x) => `${x.kind}:${x.id}`).join(',')

  const res = useAsync<Loaded[]>(
    valid
      ? (signal) =>
          Promise.all(
            parsed.targets.map((target) =>
              fetchPrefixes(target, signal).then(
                (prefixes) => ({ target, prefixes }),
                (e) => {
                  if (signal.aborted) throw e
                  return { target, prefixes: null }
                },
              ),
            ),
          )
      : null,
    [key, valid],
  )
  const loaded = res.data

  const spans = useMemo(() => (loaded ?? []).flatMap((l) => l.prefixes ?? []).map(toSpan).filter((s): s is Span => s != null), [loaded])
  const built = useMemo(() => build(spans, merge), [spans, merge])
  const name = setName(parsed.targets)

  const out4 = v4 ? built.v4 : []
  const out6 = v6 ? built.v6 : []
  const entries = out4.length + out6.length
  const text = useMemo(() => {
    if (!entries) return ''
    const body = format.render(out4, out6, name)
    if (!format.comment) return body
    const head = `${format.comment} ${parsed.targets.map(targetLabel).join(', ')} · ${entries} entries · RIPEstat · ${new Date().toISOString().slice(0, 10)}`
    return `${head}\n${body}\n`
    // out4 / out6 are derived from built, v4 and v6
  }, [format, built, v4, v6, name, entries]) // eslint-disable-line react-hooks/exhaustive-deps
  const allLines = useMemo(() => text.split('\n'), [text])
  const preview = allLines.length > PREVIEW_LINES ? allLines.slice(0, PREVIEW_LINES).join('\n') : text

  const go = (v: string) => setParams(v.trim() ? { q: v.trim() } : {})
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    go(input)
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard unavailable: the download button still works */
    }
  }
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${name}.${format.ext}`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const rawCount = spans.length
  const anyFailed = loaded?.some((l) => l.prefixes == null)
  const btn = 'rounded-lg border border-gray-200 px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50'

  return (
    <>
      <PageHeader title={t('nav.ranges.title')}>{t('rng.desc')}</PageHeader>

      <Card className="mb-4 p-4">
        <form onSubmit={onSubmit} className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t('rng.placeholder')}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-sm outline-none focus:border-blue-500"
          />
          <button type="submit" disabled={!input.trim() || res.loading} className="shrink-0 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            {t('rng.submit')}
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
        {q && parsed.bad.length > 0 && <p className="mt-2 text-xs text-red-500">{t('rng.invalid', { q: parsed.bad.join(', ') })}</p>}
        {q && tooMany && <p className="mt-2 text-xs text-red-500">{t('rng.tooMany', { n: MAX_TARGETS })}</p>}
      </Card>

      {valid && res.loading && (
        <Card className="p-4">
          <div className="grid gap-3">
            <Skeleton w="12rem" />
            <Skeleton w="20rem" />
          </div>
          <p className="mt-3 text-xs text-gray-500" aria-live="polite">
            {t('rng.loading')}
          </p>
        </Card>
      )}

      {valid && !res.loading && loaded && (
        <>
          <Card className="overflow-hidden">
            <ul className="divide-y divide-gray-100">
              {loaded.map((l) => (
                <TargetRow key={`${l.target.kind}:${l.target.id}`} l={l} />
              ))}
            </ul>
            {anyFailed && (
              <div className="flex justify-end border-t border-gray-100 px-4 py-2">
                <button type="button" onClick={res.retry} className="text-xs text-gray-500 hover:text-gray-900">
                  {t('common.retry')}
                </button>
              </div>
            )}
          </Card>

          {rawCount > 0 && (
            <Card className="mt-4 overflow-hidden">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-gray-200 px-4 py-3">
                <Switch label="IPv4" checked={v4} onChange={setV4} />
                <Switch label="IPv6" checked={v6} onChange={setV6} />
                <Switch label={t('rng.opt.merge')} checked={merge} onChange={setMerge} />
                <label className="ml-auto inline-flex items-center gap-2 text-sm">
                  <span>{t('rng.opt.format')}</span>
                  <select value={format.id} onChange={(e) => setFormatId(e.target.value)} className="rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm outline-none focus:border-blue-500">
                    {FORMATS.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <p className="text-sm text-gray-700">
                  {t('rng.stats', { out: entries.toLocaleString(locale), raw: rawCount.toLocaleString(locale) })}
                  {v4 && built.v4Addresses > 0n && <span className="text-gray-500"> · {t('rng.stats.v4', { n: built.v4Addresses.toLocaleString(locale) })}</span>}
                </p>
                <div className="ml-auto flex gap-2">
                  <button type="button" onClick={copy} disabled={!entries} className={btn}>
                    {copied ? t('rng.copied') : t('rng.copy')}
                  </button>
                  <button type="button" onClick={download} disabled={!entries} className={btn}>
                    {t('rng.download')}
                  </button>
                </div>
              </div>

              {entries > 0 ? (
                <>
                  <pre className="max-h-96 overflow-auto border-t border-gray-100 bg-gray-50 px-4 py-3 font-mono text-xs leading-relaxed">{preview}</pre>
                  {allLines.length > PREVIEW_LINES && (
                    <p className="border-t border-gray-100 px-4 py-2 text-xs text-gray-500">
                      {t('rng.preview', { shown: PREVIEW_LINES.toLocaleString(locale), total: allLines.length.toLocaleString(locale) })}
                    </p>
                  )}
                </>
              ) : (
                <p className="border-t border-gray-100 px-4 py-3 text-sm text-gray-500">{t('rng.noFamily')}</p>
              )}
            </Card>
          )}
        </>
      )}

      <div className="mt-4 space-y-1 text-xs leading-relaxed text-gray-500">
        <p>{t('rng.note.asn')}</p>
        <p>{t('rng.note.country')}</p>
        <p>{t('rng.note.merge')}</p>
        <p>{t('asn.source')}</p>
      </div>
    </>
  )
}
