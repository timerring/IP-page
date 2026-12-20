import { isIP } from './ip'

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
