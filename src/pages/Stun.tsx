import { useEffect, useState, type ReactNode } from 'react'
import { Card, ErrorText, Flag, PageHeader, Skeleton, Table, Tag, cx, td, type TagKind } from '../components/ui'
import { useI18n, type Label } from '../i18n'
import { useGeo } from '../lib/hooks'
import { isIP, isIPv4, isPrivateIP } from '../lib/ip'
import { cfTrace, pool } from '../lib/net'

interface StunServer {
  host: string
  label: Label
  kind: TagKind
}

const SERVERS: StunServer[] = [
  { host: 'stun.miwifi.com', label: ['brand.xiaomi'], kind: 'domestic' },
  { host: '39.107.142.158', label: 'Bilibili', kind: 'domestic' },
  { host: 'stun.qq.com', label: ['brand.tencent'], kind: 'domestic' },
  { host: 'stun.douyucdn.cn', label: ['brand.douyu'], kind: 'domestic' },
  { host: 'stun1.douyucdn.cn', label: ['brand.douyu'], kind: 'domestic' },
  { host: 'stun.hitv.com', label: ['brand.mgtv'], kind: 'domestic' },
  { host: 'stun.l.google.com:19302', label: 'Google', kind: 'international' },
  { host: 'stun1.l.google.com:19302', label: 'Google', kind: 'international' },
  { host: 'stun2.l.google.com:19302', label: 'Google', kind: 'international' },
  { host: 'stun3.l.google.com:19302', label: 'Google', kind: 'international' },
  { host: 'stun4.l.google.com:19302', label: 'Google', kind: 'international' },
  { host: 'ipv4.am.i.mullvad.net', label: 'Mullvad IPv4', kind: 'international' },
  { host: 'ipv6.am.i.mullvad.net', label: 'Mullvad IPv6', kind: 'international' },
  { host: 'stun.nextcloud.com', label: 'NextCloud', kind: 'international' },
  { host: 'stun.nextcloud.com:443', label: 'NextCloud', kind: 'international' },
  { host: 'stunserver.stunprotocol.org', label: 'STUNTMAN', kind: 'international' },
  { host: 'global.stun.twilio.com', label: 'Twilio (Global)', kind: 'international' },
  { host: 'jp1.stun.twilio.com', label: 'Twilio (JP)', kind: 'international' },
  { host: 'sg1.stun.twilio.com', label: 'Twilio (SG)', kind: 'international' },
  { host: 'us1.stun.twilio.com', label: 'Twilio (US)', kind: 'international' },
  { host: 'us2.stun.twilio.com', label: 'Twilio (US)', kind: 'international' },
  { host: 'stun.cloudflare.com', label: 'Cloudflare', kind: 'international' },
]

/** 用单个 STUN 服务器收集 ICE 候选，返回 server-reflexive（公网映射）地址 */
async function stunLookup(host: string, timeout = 6000): Promise<string[]> {
  const pc = new RTCPeerConnection({ iceServers: [{ urls: `stun:${host}` }], iceCandidatePoolSize: 0 })
  const found = new Set<string>()
  try {
    const done = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeout)
      pc.onicecandidate = (e) => {
        if (!e.candidate) {
          clearTimeout(timer)
          resolve()
          return
        }
        const c = e.candidate
        const type = c.type ?? c.candidate.match(/ typ (\w+)/)?.[1]
        const addr = c.address ?? c.candidate.split(' ')[4]
        if (type === 'srflx' && addr && isIP(addr)) found.add(addr)
      }
    })
    pc.createDataChannel('probe')
    await pc.setLocalDescription(await pc.createOffer())
    await done
  } finally {
    pc.close()
  }
  return [...found]
}

interface Gathered {
  /** host candidate addresses as offered: raw IPs or mDNS names like abcd-….local */
  host: string[]
  /** server-reflexive (public, as seen by STUN) addresses */
  srflx: string[]
}

/** Gather every ICE candidate once, with two STUN servers, to see what the browser is willing to reveal. */
async function gatherAll(timeout = 7000): Promise<Gathered> {
  const pc = new RTCPeerConnection({ iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }] })
  const host = new Set<string>()
  const srflx = new Set<string>()
  try {
    const done = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeout)
      pc.onicecandidate = (e) => {
        if (!e.candidate) {
          clearTimeout(timer)
          resolve()
          return
        }
        const c = e.candidate
        const type = c.type ?? c.candidate.match(/ typ (\w+)/)?.[1]
        const addr = c.address ?? c.candidate.split(' ')[4]
        if (!addr) return
        if (type === 'host') host.add(addr)
        else if (type === 'srflx' && isIP(addr)) srflx.add(addr)
      }
    })
    pc.createDataChannel('probe')
    await pc.setLocalDescription(await pc.createOffer())
    await done
  } finally {
    pc.close()
  }
  return { host: [...host], srflx: [...srflx] }
}

type Level = 'ok' | 'bad' | 'warn' | 'info'

function Badge({ level, children }: { level: Level; children: ReactNode }) {
  const cls = {
    ok: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    bad: 'bg-red-50 text-red-700 ring-red-200',
    warn: 'bg-amber-50 text-amber-700 ring-amber-200',
    info: 'bg-gray-50 text-gray-600 ring-gray-200',
  }[level]
  return <span className={cx('inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', cls)}>{children}</span>
}

function CheckRow({ title, level, badge, children }: { title: string; level?: Level; badge?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:gap-4">
      <div className="w-40 shrink-0 text-sm font-semibold">{title}</div>
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-2 text-sm">
        {level && badge ? <Badge level={level}>{badge}</Badge> : <Skeleton w="4rem" h="1.25rem" />}
        <span className="min-w-0 flex-1 text-gray-600">{children}</span>
      </div>
    </div>
  )
}

const ipList = (ips: string[]) => ips.join(', ')

/** Whether the browser hides local addresses, and whether WebRTC's public IP matches the web exit. */
function PrivacyCard({ supported }: { supported: boolean }) {
  const { t } = useI18n()
  const [res, setRes] = useState<{ g: Gathered | null; web: string | null } | null>(null)

  useEffect(() => {
    let stop = false
    setRes(null)
    ;(async () => {
      const [g, web] = await Promise.all([
        supported ? gatherAll().catch(() => ({ host: [], srflx: [] })) : Promise.resolve(null),
        cfTrace(location.host)
          .catch(() => cfTrace('www.cloudflare.com'))
          .then((x) => x.ip)
          .catch(() => null),
      ])
      if (!stop) setRes({ g, web })
    })()
    return () => {
      stop = true
    }
  }, [supported])

  let local: { level: Level; badge: string; text: ReactNode } | null = null
  let pub: { level: Level; badge: string; text: ReactNode } | null = null
  if (res) {
    const { g, web } = res
    if (!g) {
      local = { level: 'ok', badge: t('stun.privacy.badge.ok'), text: t('stun.privacy.disabled') }
      pub = { level: 'ok', badge: t('stun.privacy.badge.ok'), text: t('stun.privacy.disabled') }
    } else {
      const mdns = g.host.filter((h) => h.endsWith('.local'))
      const raw = g.host.filter((h) => isIP(h))
      const priv = raw.filter(isPrivateIP)
      const rawPublic = raw.filter((ip) => !isPrivateIP(ip) && ip !== web)
      if (!g.host.length && !g.srflx.length) local = { level: 'warn', badge: t('stun.privacy.badge.blocked'), text: t('stun.privacy.none') }
      else if (priv.length || rawPublic.length) local = { level: 'bad', badge: t('stun.privacy.badge.bad'), text: t('stun.privacy.leak', { ips: ipList([...priv, ...rawPublic]) }) }
      else if (mdns.length) local = { level: 'ok', badge: t('stun.privacy.badge.ok'), text: t('stun.privacy.mdns', { n: mdns.length }) }
      else local = { level: 'ok', badge: t('stun.privacy.badge.ok'), text: t('stun.privacy.noHost') }

      if (!g.srflx.length) pub = { level: 'info', badge: t('stun.privacy.badge.na'), text: t('stun.privacy.noSrflx') }
      else if (!web) pub = { level: 'info', badge: t('stun.privacy.badge.na'), text: t('stun.privacy.webUnknown', { ips: ipList(g.srflx) }) }
      else {
        const same = g.srflx.filter((ip) => isIPv4(ip) === isIPv4(web))
        if (same.includes(web)) pub = { level: 'ok', badge: t('stun.privacy.badge.match'), text: t('stun.privacy.match', { ip: web }) }
        else if (same.length) pub = { level: 'bad', badge: t('stun.privacy.badge.mismatch'), text: t('stun.privacy.mismatch', { ips: ipList(same), web }) }
        else pub = { level: 'info', badge: t('stun.privacy.badge.na'), text: t('stun.privacy.otherFamily', { ips: ipList(g.srflx), web }) }
      }
    }
  }

  return (
    <Card className="mb-4 p-5">
      <h2 className="mb-3 text-base font-semibold">{t('stun.privacy.title')}</h2>
      <div className="divide-y divide-gray-100">
        <CheckRow title={t('stun.privacy.local')} level={local?.level} badge={local?.badge}>
          {local ? local.text : <Skeleton w="14rem" />}
        </CheckRow>
        <CheckRow title={t('stun.privacy.public')} level={pub?.level} badge={pub?.badge}>
          {pub ? pub.text : <Skeleton w="14rem" />}
        </CheckRow>
      </div>
      <p className="mt-3 border-t border-gray-100 pt-3 text-xs leading-relaxed text-gray-500">{t('stun.privacy.note')}</p>
    </Card>
  )
}

type State = { status: 'pending' } | { status: 'ok'; ips: string[] } | { status: 'error' }

function GeoCell({ ip }: { ip: string }) {
  const { data, loading, error } = useGeo(ip)
  if (loading) return <Skeleton w="10rem" />
  if (error || !data) return <ErrorText />
  return <span><Flag cc={data.countryCode} />{data.geoString}</span>
}

export default function Stun() {
  const { t, label } = useI18n()
  const [states, setStates] = useState<State[]>(() => SERVERS.map(() => ({ status: 'pending' })))
  const supported = typeof RTCPeerConnection !== 'undefined'

  useEffect(() => {
    if (!supported) return
    const ctrl = new AbortController()
    pool(
      SERVERS,
      4,
      async (s, i) => {
        let st: State
        try {
          const ips = await stunLookup(s.host)
          st = ips.length ? { status: 'ok', ips } : { status: 'error' }
        } catch {
          st = { status: 'error' }
        }
        if (!ctrl.signal.aborted) setStates((prev) => prev.map((x, j) => (j === i ? st : x)))
      },
      ctrl.signal,
    )
    return () => ctrl.abort()
  }, [supported])

  return (
    <>
      <PageHeader title={t('nav.stun.title')}>{t('stun.desc')}</PageHeader>
      {!supported && <p className="mb-3 text-sm text-red-500">{t('stun.unsupported')}</p>}
      <PrivacyCard supported={supported} />
      <Table head={[{ label: t('col.stunServer'), minW: 240 }, { label: '', minW: 140 }, { label: t('col.ip'), minW: 160 }, { label: t('col.geo'), minW: 280 }]}>
        {SERVERS.map((s, i) => {
          const st = states[i]
          return (
            <tr key={s.host} className="hover:bg-gray-50">
              <td className={`${td} font-mono text-xs`}>{s.host}</td>
              <td className={td}>
                <span className="inline-flex items-center gap-2"><Tag kind={s.kind} /><span>{label(s.label)}</span></span>
              </td>
              <td className={`${td} font-mono`}>
                {st.status === 'pending' ? <Skeleton w="8rem" /> : st.status === 'error' ? <span className="text-gray-400">{t('stun.none')}</span> : st.ips.map((ip) => <div key={ip}>{ip}</div>)}
              </td>
              <td className={td}>
                {st.status === 'ok' ? st.ips.map((ip) => <div key={ip}><GeoCell ip={ip} /></div>) : st.status === 'pending' ? <Skeleton w="10rem" /> : null}
              </td>
            </tr>
          )
        })}
      </Table>
    </>
  )
}
