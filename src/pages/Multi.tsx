import { useEffect, useMemo, useRef, useState } from 'react'
import { Card, ErrorText, Flag, PageHeader, Skeleton, cx } from '../components/ui'
import { useI18n } from '../i18n'
import { useGeo } from '../lib/hooks'
import { isIP, isPrivateIP } from '../lib/ip'
import { fetchJson, pool } from '../lib/net'

/** [host:port, 城市, 国家代码, 运营商] —— 来自 Ookla Speedtest 公开服务器列表 */
type Server = [string, string, string, string]

/** Ookla 服务器支持 WebSocket 命令 GETIP，返回 "YOURIP x.x.x.x" */
function getIpViaOokla(host: string, signal: AbortSignal, timeout = 10000): Promise<string> {
  return new Promise((resolve, reject) => {
    let ws: WebSocket
    try {
      ws = new WebSocket(`wss://${host}/ws`)
    } catch (e) {
      reject(e)
      return
    }
    const done = (fn: () => void) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      try {
        ws.close()
      } catch {
        /* ignore */
      }
      fn()
    }
    const onAbort = () => done(() => reject(new Error('aborted')))
    const timer = setTimeout(() => done(() => reject(new Error('timeout'))), timeout)
    signal.addEventListener('abort', onAbort)
    ws.onopen = () => ws.send('GETIP')
    ws.onmessage = (e) => {
      if (typeof e.data === 'string' && e.data.startsWith('YOURIP ')) {
        const ip = e.data.slice(7).trim()
        done(() => (isIP(ip) && !isPrivateIP(ip) ? resolve(ip) : reject(new Error('invalid ip'))))
      }
    }
    ws.onerror = () => done(() => reject(new Error('ws error')))
  })
}

interface Found {
  ip: string
  byCountry: Map<string, string[]>
  count: number
}

function IpGroup({ f, open, onToggle }: { f: Found; open: boolean; onToggle: () => void }) {
  const { t, region } = useI18n()
  const { data, loading, error } = useGeo(f.ip)
  const countries = [...f.byCountry.keys()]
  const preview = countries.slice(0, 6).map(region).join(t('common.listSep')) + (countries.length > 6 ? t('multi.andMore', { n: countries.length }) : '')
  return (
    <Card>
      <button type="button" onClick={onToggle} className="flex w-full items-start gap-3 p-4 text-left">
        <div className="min-w-0 flex-1">
          <div className="font-mono text-sm font-semibold break-all">{f.ip}</div>
          <div className="mt-1 text-sm text-gray-600">
            {loading ? <Skeleton w="10rem" /> : error || !data ? <ErrorText /> : <><Flag cc={data.countryCode} />{data.geoString}</>}
          </div>
          <div className="mt-1 text-xs text-gray-500">
            {t('multi.probes', { n: f.count })} · {preview}
          </div>
          {f.count === 1 && (
            <div className="mt-1 text-xs text-amber-600">{t('multi.singleWarn')}</div>
          )}
        </div>
        <svg viewBox="0 0 24 24" className={cx('mt-1 size-4 shrink-0 text-gray-400 transition-transform', open && 'rotate-180')} fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m19.5 8.25-7.5 7.5-7.5-7.5" /></svg>
      </button>
      {open && (
        <div className="grid gap-x-6 gap-y-3 border-t border-gray-100 p-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {[...f.byCountry.entries()].map(([cc, names]) => (
            <div key={cc}>
              <div className="font-medium"><Flag cc={cc} />{region(cc)}</div>
              <ul className="mt-1 space-y-0.5 text-xs text-gray-500">
                {names.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

export default function Multi() {
  const { t } = useI18n()
  const [servers, setServers] = useState<Server[] | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [progress, setProgress] = useState({ ok: 0, fail: 0 })
  const [found, setFound] = useState<Record<string, Found>>({})
  const [running, setRunning] = useState(false)
  const [openIp, setOpenIp] = useState<string | null>(null)
  const [concurrency, setConcurrency] = useState(12)
  const ctrlRef = useRef<AbortController | null>(null)

  useEffect(() => {
    fetchJson<Server[]>('/servers.json', { timeout: 20000 }).then(setServers, (e) => setLoadErr(String(e)))
  }, [])

  const start = (list: Server[]) => {
    ctrlRef.current?.abort()
    const ctrl = new AbortController()
    ctrlRef.current = ctrl
    setProgress({ ok: 0, fail: 0 })
    setFound({})
    setRunning(true)
    // 打乱顺序，让各国探针交替进行
    const shuffled = [...list].sort(() => Math.random() - 0.5)
    pool(
      shuffled,
      concurrency,
      async ([host, name, cc, sponsor]) => {
        try {
          const ip = await getIpViaOokla(host, ctrl.signal)
          if (ctrl.signal.aborted) return
          setProgress((p) => ({ ...p, ok: p.ok + 1 }))
          setFound((prev) => {
            const cur = prev[ip] ?? { ip, byCountry: new Map(), count: 0 }
            const byCountry = new Map(cur.byCountry)
            byCountry.set(cc, [...(byCountry.get(cc) ?? []), sponsor ? `${name} (${sponsor})` : name])
            return { ...prev, [ip]: { ip, byCountry, count: cur.count + 1 } }
          })
        } catch {
          if (!ctrl.signal.aborted) setProgress((p) => ({ ...p, fail: p.fail + 1 }))
        }
      },
      ctrl.signal,
    ).finally(() => {
      if (ctrlRef.current === ctrl) setRunning(false)
    })
  }

  useEffect(() => {
    if (servers) start(servers)
    return () => ctrlRef.current?.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [servers])

  const groups = useMemo(() => Object.values(found).sort((a, b) => b.count - a.count), [found])
  const total = servers?.length ?? 0
  const doneCount = progress.ok + progress.fail

  return (
    <>
      <PageHeader title={t('nav.multi.title')}>
        {t('multi.desc', { count: total ? t('multi.countN', { n: total }) : t('multi.countMany') })}
      </PageHeader>

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <div>
            <span className="font-semibold">{t('multi.progress')}</span>
            <span className="ml-2 font-mono">
              {doneCount} / {total}
            </span>
            <span className="ml-2 text-xs text-gray-500">{t('multi.okFail', { ok: progress.ok, fail: progress.fail })}</span>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs text-gray-500">
              {t('multi.concurrency')}
              <select value={concurrency} onChange={(e) => setConcurrency(Number(e.target.value))} disabled={running} className="ml-1 rounded border border-gray-200 bg-white px-1 py-0.5">
                {[4, 8, 12, 24, 48].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            {running ? (
              <button type="button" className="rounded-md border border-gray-200 px-3 py-1 text-xs hover:bg-gray-50" onClick={() => { ctrlRef.current?.abort(); setRunning(false) }}>
                {t('common.stop')}
              </button>
            ) : (
              <button type="button" disabled={!servers} className="rounded-md bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50" onClick={() => servers && start(servers)}>
                {t('common.rerun')}
              </button>
            )}
          </div>
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-gray-100">
          <div className="h-full bg-blue-600 transition-[width]" style={{ width: total ? `${(doneCount / total) * 100}%` : 0 }} />
        </div>
        {running && <p className="mt-2 text-xs text-gray-500">{t('multi.running')}</p>}
        {loadErr && <p className="mt-2 text-xs text-red-500">{t('multi.loadErr', { err: loadErr })}</p>}
      </Card>

      <div className="mb-2 text-sm font-semibold">{t('multi.found', { n: groups.length })}</div>
      <div className="space-y-3">
        {groups.map((g) => (
          <IpGroup key={g.ip} f={g} open={openIp === g.ip} onToggle={() => setOpenIp((o) => (o === g.ip ? null : g.ip))} />
        ))}
        {groups.length === 0 && running && (
          <Card className="p-4">
            <Skeleton w="12rem" />
          </Card>
        )}
      </div>
    </>
  )
}
