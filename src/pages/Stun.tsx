import { useEffect, useState } from 'react'
import { ErrorText, Flag, PageHeader, Skeleton, Table, Tag, td, type TagKind } from '../components/ui'
import { useI18n, type Label } from '../i18n'
import { useGeo } from '../lib/hooks'
import { isIP } from '../lib/ip'
import { pool } from '../lib/net'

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
