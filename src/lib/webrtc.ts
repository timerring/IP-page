import { isIP, isIPv4, isPrivateIP } from './ip'

export interface Gathered {
  /** host candidate addresses as offered: raw IPs or mDNS names like abcd-….local */
  host: string[]
  /** server-reflexive (public, as seen by STUN) addresses */
  srflx: string[]
}

/** Gather every ICE candidate once, with two STUN servers, to see what the browser is willing to reveal. */
export async function gatherAll(timeout = 7000): Promise<Gathered> {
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

/** One public address:port a STUN server saw, and the local socket (base) it was sent from. */
export interface Mapping {
  ip: string
  port: number
  /** `raddr:rport` of the candidate; browsers that hide local addresses report the same placeholder for all */
  base: string
}

export interface MappingProbe {
  /** host candidate addresses (raw IPs or mDNS names) */
  host: string[]
  /** distinct IPv4 server-reflexive mappings */
  mappings: Mapping[]
}

/**
 * Query several STUN servers from one RTCPeerConnection. The browser sends every binding request
 * from the same local UDP socket, so each distinct srflx candidate is a distinct NAT mapping.
 */
export async function probeMappings(hosts: string[], timeout = 7000): Promise<MappingProbe> {
  const pc = new RTCPeerConnection({ iceServers: [{ urls: hosts.map((h) => `stun:${h}`) }], iceCandidatePoolSize: 0 })
  const host = new Set<string>()
  const mappings = new Map<string, Mapping>()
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
        const parts = c.candidate.split(' ')
        const type = c.type ?? c.candidate.match(/ typ (\w+)/)?.[1]
        const addr = c.address ?? parts[4]
        const port = c.port ?? Number(parts[5])
        if (!addr) return
        if (type === 'host') host.add(addr)
        else if (type === 'srflx' && isIPv4(addr) && port) {
          const raddr = c.relatedAddress ?? c.candidate.match(/ raddr (\S+)/)?.[1] ?? ''
          const rport = c.relatedPort ?? c.candidate.match(/ rport (\d+)/)?.[1] ?? ''
          mappings.set(`${addr}:${port}`, { ip: addr, port, base: `${raddr}:${rport}` })
        }
      }
    })
    pc.createDataChannel('probe')
    await pc.setLocalDescription(await pc.createOffer())
    await done
  } finally {
    pc.close()
  }
  return { host: [...host], mappings: [...mappings.values()] }
}

export type NatVerdict =
  /** the device itself holds the public address */
  | { kind: 'open'; ip: string }
  /** endpoint-independent mapping: one public address:port for every destination */
  | { kind: 'cone'; ip: string; port: number }
  /** same public IP, a different port per destination */
  | { kind: 'symmetric'; ip: string; ports: number[] }
  /** a different public IP per destination */
  | { kind: 'multi'; ips: string[] }
  /** no public address obtained over UDP */
  | { kind: 'blocked' }

const uniq = <T,>(xs: T[]) => [...new Set(xs)]

/** Classify NAT mapping behavior from the mappings several STUN servers saw for one local socket. */
export function classifyNat({ host, mappings }: MappingProbe): NatVerdict {
  const publicHosts = host.filter((h) => isIPv4(h) && !isPrivateIP(h))
  // A srflx candidate equal to a host candidate is dropped by the browser, so "no mapping" plus a public host means no NAT
  const direct = mappings.find((m) => publicHosts.includes(m.ip))?.ip ?? (mappings.length ? undefined : publicHosts[0])
  if (direct) return { kind: 'open', ip: direct }
  if (!mappings.length) return { kind: 'blocked' }

  // Compare only mappings that share a local socket: two interfaces behind one NAT also get two ports
  const groups = new Map<string, Mapping[]>()
  for (const m of mappings) groups.set(m.base, [...(groups.get(m.base) ?? []), m])
  const all = [...groups.values()]
  const multi = all.find((g) => uniq(g.map((m) => m.ip)).length > 1)
  if (multi) return { kind: 'multi', ips: uniq(multi.map((m) => m.ip)) }
  const sym = all.find((g) => g.length > 1)
  if (sym) return { kind: 'symmetric', ip: sym[0].ip, ports: sym.map((m) => m.port).sort((a, b) => a - b) }
  return { kind: 'cone', ip: mappings[0].ip, port: mappings[0].port }
}
