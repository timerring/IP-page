import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Card, ErrorText, Flag, PageHeader, Skeleton, cx } from '../components/ui'
import { useI18n, type Key } from '../i18n'
import { parseAsn, peeringDb, portSpeed, radarProfile, type PeeringNet, type RadarProfile, type Rpki } from '../lib/asn'
import { useAsync, type AsyncState } from '../lib/hooks'
import { announcedPrefixes, asNeighbours, asOverview, shortHolder, type AsNeighbour } from '../lib/ripe'
import { fromIpSbFamily } from '../lib/sources'

const EXAMPLES = ['AS13335', 'AS15169', 'AS4134', 'AS9808', 'AS45102', 'AS3356']
const PREFIX_PAGE = 30
const NEIGHBOUR_PAGE = 12

// ---------- small building blocks ----------

function Section({ title, desc, children, className }: { title: ReactNode; desc?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card className={cx('p-4', className)}>
      <h2 className="text-sm font-semibold">{title}</h2>
      {desc && <p className="mt-1 text-xs leading-relaxed text-gray-500">{desc}</p>}
      <div className="mt-3">{children}</div>
    </Card>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  if (children == null || children === '' || children === false) return null
  return (
    <div className="grid grid-cols-1 gap-0.5 border-t border-gray-100 py-2 first:border-0 first:pt-0 sm:grid-cols-[10rem_1fr] sm:gap-3">
      <dt className="text-xs text-gray-500 sm:pt-0.5">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  )
}

function Loading({ lines = 3 }: { lines?: number }) {
  return (
    <div className="grid gap-2.5">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} w={`${14 + ((i * 5) % 9)}rem`} />
      ))}
    </div>
  )
}

function Failed({ state }: { state: AsyncState<unknown> }) {
  const { t } = useI18n()
  return (
    <p className="text-sm">
      <ErrorText>{t('common.failedWith', { msg: state.error?.message ?? '' })}</ErrorText>
      <button type="button" onClick={state.retry} className="ml-2 text-blue-600 hover:underline">
        {t('common.retry')}
      </button>
    </p>
  )
}

function Chip({ children, onClick, active }: { children: ReactNode; onClick: () => void; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'rounded-full border px-2 py-0.5',
        active ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-gray-200 text-gray-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700',
      )}
    >
      {children}
    </button>
  )
}

function AsLink({ asn, name }: { asn: string | number; name?: string | null }) {
  return (
    <Link to={`/asn?asn=${asn}`} className="group inline-flex max-w-full items-baseline gap-1.5">
      <span className="shrink-0 font-mono text-blue-600 group-hover:underline">AS{asn}</span>
      {name && <span className="truncate text-gray-500">{name}</span>}
    </Link>
  )
}

const External = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer noopener" className="break-all text-blue-600 hover:underline">
    {children}
  </a>
)

const httpUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : `https://${u}`)

/** "HOSTING_CLOUD_CONTENT" → "Hosting cloud content" */
const humanize = (code: string) => code.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

function useNumbers() {
  const { locale } = useI18n()
  return useMemo(() => {
    const plain = new Intl.NumberFormat(locale)
    const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 })
    return { n: (v: number) => plain.format(v), compact: (v: number) => compact.format(v) }
  }, [locale])
}

/** Lazily resolves AS holder names through RIPEstat */
function useAsNames(asns: string[]): Record<string, string | undefined> {
  const [names, setNames] = useState<Record<string, string | undefined>>({})
  const key = asns.join(',')
  useEffect(() => {
    let live = true
    for (const a of key ? key.split(',') : [])
      asOverview(a).then(
        (o) => live && setNames((n) => ({ ...n, [a]: shortHolder(o.holder) })),
        () => {},
      )
    return () => {
      live = false
    }
  }, [key])
  return names
}

// ---------- overview ----------

function Overview({ asn, radar, holder }: { asn: string; radar: AsyncState<RadarProfile | null>; holder?: string }) {
  const { t, region } = useI18n()
  const { n, compact } = useNumbers()
  const info = radar.data?.info
  const r = radar.data?.rank
  const country = info?.country ?? r?.country
  const registry = info?.registry ?? r?.registry
  const name = info?.aka || shortHolder(holder) || r?.name
  const handle = info?.name ?? r?.name
  const loading = radar.loading

  return (
    <Section
      title={
        <span className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <span className="font-mono text-lg">AS{asn}</span>
          {name ? <span className="text-lg">{name}</span> : loading ? <Skeleton w="10rem" /> : null}
        </span>
      }
    >
      <dl>
        <Row label={t('asnp.f.handle')}>{handle && handle !== name ? <span className="font-mono">{handle}</span> : null}</Row>
        <Row label={t('asnp.f.country')}>
          {country && (
            <>
              <Flag cc={country} />
              {region(country)}
            </>
          )}
        </Row>
        <Row label={t('asnp.f.registry')}>{registry}</Row>
        <Row label={t('asnp.f.category')}>{info?.category && humanize(info.category)}</Row>
        <Row label={t('asnp.f.website')}>{info?.website && <External href={httpUrl(info.website)}>{info.website.replace(/^https?:\/\//i, '').replace(/\/$/, '')}</External>}</Row>
        <Row label={t('asnp.f.users')}>
          {info?.users != null && (
            <>
              <span title={n(info.users)}>{compact(info.users)}</span>
              {info.userLocations.length > 1 && (
                <span className="ml-2 text-xs text-gray-500">
                  {info.userLocations.map((l, i) => (
                    <span key={l.cc} title={n(l.users)}>
                      {i > 0 && ' · '}
                      <Flag cc={l.cc} className="mr-1" />
                      {region(l.cc)} {compact(l.users)}
                    </span>
                  ))}
                </span>
              )}
            </>
          )}
        </Row>
        <Row label={t('asnp.f.rank')}>
          {radar.loading ? <Skeleton w="4rem" /> : r?.rank != null ? <span className="font-mono">#{n(r.rank)}</span> : null}
        </Row>
        <Row label={t('asnp.f.cone')}>
          {r?.cone.asns != null &&
            t('asnp.coneValue', {
              asns: n(r.cone.asns),
              prefixes: n(r.cone.prefixes ?? 0),
              addresses: compact(r.cone.addresses ?? 0),
            })}
        </Row>
        <Row label={t('asnp.f.degree')}>
          {r?.degree.providers != null &&
            t('asnp.degreeValue', {
              providers: n(r.degree.providers),
              peers: n(r.degree.peers ?? 0),
              customers: n(r.degree.customers ?? 0),
            })}
        </Row>
        <Row label={t('asnp.f.record')}>
          <Link to={`/whois?q=AS${asn}`} className="text-blue-600 hover:underline">
            {t('asnp.whois')}
          </Link>
        </Row>
      </dl>
    </Section>
  )
}

// ---------- traffic & quality ----------

const COLORS = ['bg-blue-500', 'bg-emerald-500', 'bg-amber-400', 'bg-gray-300']

function ShareBar({ title, parts }: { title: string; parts: Array<{ label: string; value: number }> }) {
  const shown = parts.filter((p) => p.value >= 0.05)
  if (!shown.length) return null
  return (
    <div>
      <div className="mb-1 text-xs text-gray-500">{title}</div>
      <div className="flex h-2 overflow-hidden rounded-full bg-gray-100">
        {shown.map((p, i) => (
          <span key={p.label} className={COLORS[i % COLORS.length]} style={{ width: `${p.value}%` }} />
        ))}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
        {shown.map((p, i) => (
          <span key={p.label} className="inline-flex items-center gap-1">
            <span className={cx('size-2 rounded-full', COLORS[i % COLORS.length])} />
            {p.label} <span className="font-mono text-gray-500">{p.value.toFixed(1)}%</span>
          </span>
        ))}
      </div>
    </div>
  )
}

function Metric({ label, value, unit }: { label: string; value: number | null; unit: string }) {
  if (value == null) return null
  return (
    <div className="rounded-lg bg-gray-50 px-3 py-2">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-0.5 font-mono text-sm">
        {value >= 100 ? Math.round(value) : value.toFixed(1)} <span className="text-xs text-gray-500">{unit}</span>
      </div>
    </div>
  )
}

function Traffic({ radar }: { radar: AsyncState<RadarProfile | null> }) {
  const { t } = useI18n()
  const d = radar.data
  const tr = d?.traffic
  const bars = tr
    ? [
        { title: t('asnp.t.ipVersion'), src: tr.ipVersion, order: ['IPv4', 'IPv6'], labels: {} as Record<string, string> },
        { title: t('asnp.t.encryption'), src: tr.httpProtocol, order: ['https', 'http'], labels: { https: 'HTTPS', http: 'HTTP' } },
        { title: t('asnp.t.device'), src: tr.deviceType, order: ['desktop', 'mobile', 'other'], labels: { desktop: t('asnp.l.desktop'), mobile: t('asnp.l.mobile'), other: t('asnp.l.other') } },
        { title: t('asnp.t.bot'), src: tr.botClass, order: ['human', 'bot'], labels: { human: t('asnp.l.human'), bot: t('asnp.l.bot') } },
      ].filter((b) => b.src)
    : []
  const q = d?.quality
  return (
    <Section title={t('asnp.sec.traffic')} desc={t('asnp.trafficDesc')}>
      {radar.loading ? (
        <Loading lines={4} />
      ) : radar.error ? (
        <Failed state={radar} />
      ) : !d?.radar ? (
        <p className="text-sm text-gray-500">{t('asnp.radarOff')}</p>
      ) : !bars.length && !q ? (
        <p className="text-sm text-gray-500">{t('asnp.noTraffic')}</p>
      ) : (
        <div className="grid gap-4">
          {bars.length > 0 && (
            <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {bars.map((b) => (
                <ShareBar key={b.title} title={b.title} parts={b.order.map((k) => ({ label: b.labels[k] ?? k, value: b.src![k] ?? 0 }))} />
              ))}
            </div>
          )}
          {q && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <Metric label={t('asnp.q.download')} value={q.download} unit="Mbps" />
              <Metric label={t('asnp.q.upload')} value={q.upload} unit="Mbps" />
              <Metric label={t('asnp.q.latency')} value={q.latencyIdle} unit="ms" />
              <Metric label={t('asnp.q.latencyLoaded')} value={q.latencyLoaded} unit="ms" />
              <Metric label={t('asnp.q.jitter')} value={q.jitterIdle} unit="ms" />
              <Metric label={t('asnp.q.loss')} value={q.packetLoss} unit="%" />
            </div>
          )}
        </div>
      )}
    </Section>
  )
}

// ---------- prefixes ----------

type PrefixRow = { prefix: string; rpki?: Rpki; peers?: number }
type PrefixFilter = 'all' | 'v4' | 'v6' | Rpki

const RPKI_STYLE: Record<Rpki, { key: Key; cls: string }> = {
  V: { key: 'asnp.rpki.valid', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  I: { key: 'asnp.rpki.invalid', cls: 'bg-red-50 text-red-700 ring-red-200' },
  U: { key: 'asnp.rpki.unknown', cls: 'bg-gray-50 text-gray-600 ring-gray-200' },
}

/** IPv4 before IPv6, each in address order, shorter prefixes first */
function prefixKey(p: string): string {
  const [addr, len] = p.split('/')
  const l = len.padStart(3, '0')
  if (!addr.includes(':')) return `4${addr.split('.').map((o) => o.padStart(3, '0')).join('.')}/${l}`
  const [head, tail = ''] = addr.split('::')
  const h = head ? head.split(':') : []
  const tl = tail ? tail.split(':') : []
  const groups = [...h, ...Array(Math.max(0, 8 - h.length - tl.length)).fill('0'), ...tl]
  return `6${groups.map((g) => g.padStart(4, '0')).join(':')}/${l}`
}

function Prefixes({ asn, radar }: { asn: string; radar: AsyncState<RadarProfile | null> }) {
  const { t } = useI18n()
  const { n } = useNumbers()
  const fromRadar = radar.data?.prefixes
  // Without Radar (no token, or its BGP section failed) the list still comes from RIPEstat, just without RPKI
  const needFallback = !radar.loading && !fromRadar
  const fallback = useAsync(needFallback ? (s) => announcedPrefixes(asn, s) : null, [asn, needFallback])
  const [filter, setFilter] = useState<PrefixFilter>('all')
  const [all, setAll] = useState(false)
  useEffect(() => {
    setFilter('all')
    setAll(false)
  }, [asn])

  const rows = useMemo<PrefixRow[]>(() => {
    const list: PrefixRow[] = fromRadar ? fromRadar.list.map(([prefix, rpki, peers]) => ({ prefix, rpki, peers })) : (fallback.data ?? []).map((prefix) => ({ prefix }))
    return list.map((r) => ({ r, k: prefixKey(r.prefix) })).sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0)).map((x) => x.r)
  }, [fromRadar, fallback.data])

  const count = (f: PrefixFilter) => rows.filter((r) => match(r, f)).length
  const shown = rows.filter((r) => match(r, filter))
  const visible = all ? shown : shown.slice(0, PREFIX_PAGE)
  const loading = radar.loading || (needFallback && fallback.loading)
  const filters: Array<{ id: PrefixFilter; label: string }> = [
    { id: 'all', label: t('asnp.filter.all') },
    { id: 'v4', label: 'IPv4' },
    { id: 'v6', label: 'IPv6' },
    ...(fromRadar ? (['V', 'I', 'U'] as const).map((id) => ({ id: id as PrefixFilter, label: t(RPKI_STYLE[id].key) })) : []),
  ]

  return (
    <Section title={t('asnp.sec.prefixes')} desc={fromRadar ? t('asnp.rpkiDesc') : needFallback && !loading && rows.length ? t('asnp.prefixFallback') : undefined}>
      {loading ? (
        <Loading lines={4} />
      ) : needFallback && fallback.error ? (
        <Failed state={fallback} />
      ) : !rows.length ? (
        <p className="text-sm text-gray-500">{t('asnp.noPrefixes')}</p>
      ) : (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
            {filters
              .filter((f) => f.id === 'all' || count(f.id) > 0)
              .map((f) => (
                <Chip
                  key={f.id}
                  active={filter === f.id}
                  onClick={() => {
                    setFilter(f.id)
                    setAll(false)
                  }}
                >
                  {f.label} <span className="font-mono opacity-70">{n(count(f.id))}</span>
                </Chip>
              ))}
            <Link to={`/ip-ranges?q=AS${asn}`} className="ml-auto text-blue-600 hover:underline">
              {t('asnp.export')}
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-xs text-gray-500">
                  <th className="py-1.5 pr-4 font-medium">{t('asnp.col.prefix')}</th>
                  {fromRadar && <th className="py-1.5 pr-4 font-medium">RPKI</th>}
                  {fromRadar && <th className="py-1.5 font-medium whitespace-nowrap">{t('asnp.col.seen')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {visible.map((r) => (
                  <tr key={r.prefix}>
                    <td className="py-1.5 pr-4 font-mono whitespace-nowrap">
                      <Link to={`/whois?q=${encodeURIComponent(r.prefix)}`} className="hover:text-blue-600 hover:underline">
                        {r.prefix}
                      </Link>
                    </td>
                    {r.rpki && (
                      <td className="py-1.5 pr-4">
                        <span className={cx('rounded-full px-2 py-0.5 text-xs whitespace-nowrap ring-1 ring-inset', RPKI_STYLE[r.rpki].cls)}>{t(RPKI_STYLE[r.rpki].key)}</span>
                      </td>
                    )}
                    {r.peers != null && (
                      <td className="py-1.5 font-mono text-xs whitespace-nowrap text-gray-500">
                        {fromRadar?.peers ? t('asnp.seenValue', { n: r.peers, total: fromRadar.peers }) : r.peers}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shown.length > PREFIX_PAGE && (
            <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-xs text-blue-600 hover:underline">
              {all ? t('asn.showLess') : t('asn.showAll', { n: n(shown.length) })}
            </button>
          )}
        </>
      )}
    </Section>
  )
}

function match(r: PrefixRow, f: PrefixFilter): boolean {
  if (f === 'all') return true
  if (f === 'v4') return !r.prefix.includes(':')
  if (f === 'v6') return r.prefix.includes(':')
  return r.rpki === f
}

// ---------- neighbours ----------

function NeighbourList({ title, list }: { title: string; list: AsNeighbour[] }) {
  const { t } = useI18n()
  const { n } = useNumbers()
  const [all, setAll] = useState(false)
  const visible = all ? list : list.slice(0, NEIGHBOUR_PAGE)
  const names = useAsNames(visible.map((x) => x.asn))
  if (!list.length) return null
  return (
    <div className="min-w-0">
      <h3 className="mb-1.5 text-xs font-medium text-gray-500">{title}</h3>
      <ul className="grid gap-1 text-sm">
        {visible.map((x) => (
          <li key={x.asn} className="min-w-0">
            <AsLink asn={x.asn} name={names[x.asn]} />
          </li>
        ))}
      </ul>
      {list.length > NEIGHBOUR_PAGE && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-xs text-blue-600 hover:underline">
          {all ? t('asn.showLess') : t('asn.showAll', { n: n(list.length) })}
        </button>
      )}
    </div>
  )
}

function Neighbours({ asn }: { asn: string }) {
  const { t } = useI18n()
  const { n } = useNumbers()
  const state = useAsync((s) => asNeighbours(asn, s), [asn])
  const d = state.data
  const up = d?.list.filter((x) => x.type === 'left') ?? []
  const down = d?.list.filter((x) => x.type === 'right') ?? []
  return (
    <Section title={t('asnp.sec.neighbours')} desc={t('asnp.nbDesc')}>
      {state.loading ? (
        <Loading lines={4} />
      ) : state.error ? (
        <Failed state={state} />
      ) : !up.length && !down.length ? (
        <p className="text-sm text-gray-500">{t('asnp.noNeighbours')}</p>
      ) : (
        <>
          <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <NeighbourList key={`u${asn}`} title={t('asnp.nb.up', { n: n(up.length) })} list={up} />
            <NeighbourList key={`d${asn}`} title={t('asnp.nb.down', { n: n(down.length) })} list={down} />
          </div>
          {d!.counts.uncertain > 0 && <p className="mt-3 text-xs text-gray-500">{t('asnp.nb.uncertain', { n: n(d!.counts.uncertain) })}</p>}
        </>
      )}
    </Section>
  )
}

// ---------- PeeringDB ----------

function Peering({ state }: { state: AsyncState<PeeringNet | null> }) {
  const { t, region } = useI18n()
  const [allIx, setAllIx] = useState(false)
  const [allFac, setAllFac] = useState(false)
  const p = state.data
  const ix = p ? (allIx ? p.exchanges : p.exchanges.slice(0, NEIGHBOUR_PAGE)) : []
  const fac = p ? (allFac ? p.facilities : p.facilities.slice(0, NEIGHBOUR_PAGE)) : []
  return (
    <Section title={t('asnp.sec.peering')} desc={t('asnp.peeringDesc')}>
      {state.loading ? (
        <Loading lines={4} />
      ) : state.error ? (
        <Failed state={state} />
      ) : !p ? (
        <p className="text-sm text-gray-500">{t('asnp.noPeeringDb')}</p>
      ) : (
        <>
          <dl>
            <Row label={t('asnp.p.policy')}>{p.policy}</Row>
            <Row label={t('asnp.p.type')}>{p.type}</Row>
            <Row label={t('asnp.p.traffic')}>{[p.traffic, p.ratio].filter(Boolean).join(' · ')}</Row>
            <Row label={t('asnp.p.scope')}>{p.scope}</Row>
            <Row label={t('asnp.p.irr')}>{p.irrAsSet && <span className="font-mono">{p.irrAsSet}</span>}</Row>
            <Row label={t('asnp.p.lg')}>{p.lookingGlass && <External href={httpUrl(p.lookingGlass)}>{p.lookingGlass}</External>}</Row>
            <Row label="PeeringDB">
              <External href={`https://www.peeringdb.com/net/${p.id}`}>peeringdb.com/net/{p.id}</External>
            </Row>
          </dl>
          <div className="mt-4 grid items-start gap-x-6 gap-y-4 lg:grid-cols-2">
            {p.exchanges.length > 0 && (
              <div className="min-w-0">
                <h3 className="mb-1.5 text-xs font-medium text-gray-500">{t('asnp.p.ix', { n: p.exchanges.length })}</h3>
                <ul className="divide-y divide-gray-100 text-sm">
                  {ix.map((x) => (
                    <li key={x.id} className="flex items-baseline justify-between gap-3 py-1.5">
                      <a href={`https://www.peeringdb.com/ix/${x.id}`} target="_blank" rel="noreferrer noopener" className="min-w-0 truncate hover:text-blue-600 hover:underline">
                        {x.name}
                      </a>
                      <span className="shrink-0 font-mono text-xs text-gray-500">
                        {x.routeServer && <span className="mr-2 font-sans" title={t('asnp.p.rs')}>RS</span>}
                        {portSpeed(x.speed)}
                      </span>
                    </li>
                  ))}
                </ul>
                {p.exchanges.length > NEIGHBOUR_PAGE && (
                  <button type="button" onClick={() => setAllIx((v) => !v)} className="mt-2 text-xs text-blue-600 hover:underline">
                    {allIx ? t('asn.showLess') : t('asn.showAll', { n: p.exchanges.length })}
                  </button>
                )}
              </div>
            )}
            {p.facilities.length > 0 && (
              <div className="min-w-0">
                <h3 className="mb-1.5 text-xs font-medium text-gray-500">{t('asnp.p.fac', { n: p.facilities.length })}</h3>
                <ul className="divide-y divide-gray-100 text-sm">
                  {fac.map((f) => (
                    <li key={f.id} className="flex items-baseline justify-between gap-3 py-1.5">
                      <a href={`https://www.peeringdb.com/fac/${f.id}`} target="_blank" rel="noreferrer noopener" className="min-w-0 truncate hover:text-blue-600 hover:underline">
                        {f.name}
                      </a>
                      <span className="shrink-0 text-xs whitespace-nowrap text-gray-500">
                        {f.country && <Flag cc={f.country} className="mr-1" />}
                        {f.city ?? (f.country ? region(f.country) : '')}
                      </span>
                    </li>
                  ))}
                </ul>
                {p.facilities.length > NEIGHBOUR_PAGE && (
                  <button type="button" onClick={() => setAllFac((v) => !v)} className="mt-2 text-xs text-blue-600 hover:underline">
                    {allFac ? t('asn.showLess') : t('asn.showAll', { n: p.facilities.length })}
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </Section>
  )
}

// ---------- page ----------

function Profile({ asn }: { asn: string }) {
  const { t } = useI18n()
  const { compact } = useNumbers()
  const radar = useAsync((s) => radarProfile(asn, s), [asn])
  const overview = useAsync(() => asOverview(asn), [asn])
  const pdb = useAsync((s) => peeringDb(asn, s), [asn])
  const related = radar.data?.info?.related ?? []

  return (
    <div className="grid gap-4">
      <Overview asn={asn} radar={radar} holder={overview.data?.holder} />
      <Traffic radar={radar} />
      <Prefixes asn={asn} radar={radar} />
      <Neighbours asn={asn} />
      <Peering key={asn} state={pdb} />
      {related.length > 0 && (
        <Section title={t('asnp.sec.related')} desc={t('asnp.relatedDesc')}>
          <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            {related.map((r) => (
              <li key={r.asn} className="flex min-w-0 items-baseline justify-between gap-3">
                <AsLink asn={r.asn} name={r.name} />
                {r.users != null && <span className="shrink-0 font-mono text-xs text-gray-500">{t('asnp.usersValue', { n: compact(r.users) })}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}
      <p className="text-xs text-gray-500">{t('asnp.source')}</p>
    </div>
  )
}

export default function AsnProfile() {
  const { t } = useI18n()
  const [params, setParams] = useSearchParams()
  const q = (params.get('asn') ?? '').trim()
  const asn = q ? parseAsn(q) : null
  const [input, setInput] = useState(q)
  const mine = useAsync((s) => fromIpSbFamily(4, s), [])

  useEffect(() => setInput(q), [q])

  const go = (v: string) => {
    const s = v.trim()
    setInput(s)
    setParams(s ? { asn: parseAsn(s) ?? s } : {})
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    go(input)
  }

  return (
    <>
      <PageHeader title={t('nav.asn.title')}>{t('asnp.desc')}</PageHeader>
      <Card className="mb-4 p-4">
        <form onSubmit={onSubmit} className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t('asnp.placeholder')}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-sm outline-none focus:border-blue-500"
          />
          <button type="submit" disabled={!input.trim()} className="shrink-0 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            {t('asnp.submit')}
          </button>
        </form>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-xs text-gray-500">
          {mine.data?.asn != null && (
            <>
              <span className="mr-0.5 font-sans">{t('asnp.mine')}</span>
              <Chip onClick={() => go(`AS${mine.data!.asn}`)}>AS{mine.data.asn}</Chip>
            </>
          )}
          <span className="mr-0.5 ml-1 font-sans">{t('calc.examples')}</span>
          {EXAMPLES.map((ex) => (
            <Chip key={ex} onClick={() => go(ex)}>
              {ex}
            </Chip>
          ))}
        </div>
      </Card>

      {q && !asn && (
        <Card className="p-4 text-sm">
          <p className="text-red-500">{t('asnp.invalid', { q })}</p>
        </Card>
      )}
      {asn && <Profile asn={asn} />}
    </>
  )
}
