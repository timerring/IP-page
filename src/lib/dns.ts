/**
 * Minimal DNS wire-format codec (RFC 1035 / 3596 / 6891 / 7871 / 9460) for DNS-over-HTTPS.
 * Environment neutral: used by the browser and by the /api/doh Pages Function.
 */

export const RR_TYPES = { A: 1, NS: 2, CNAME: 5, SOA: 6, PTR: 12, MX: 15, TXT: 16, AAAA: 28, SRV: 33, DS: 43, RRSIG: 46, DNSKEY: 48, SVCB: 64, HTTPS: 65, CAA: 257 } as const
export type RrTypeName = keyof typeof RR_TYPES
const TYPE_NAMES = Object.fromEntries(Object.entries(RR_TYPES).map(([k, v]) => [v, k])) as Record<number, RrTypeName>
export const typeName = (n: number) => TYPE_NAMES[n] ?? `TYPE${n}`

export const RCODES = ['NOERROR', 'FORMERR', 'SERVFAIL', 'NXDOMAIN', 'NOTIMP', 'REFUSED', 'YXDOMAIN', 'YXRRSET', 'NXRRSET', 'NOTAUTH', 'NOTZONE'] as const
export const rcodeName = (n: number) => RCODES[n] ?? `RCODE${n}`

export interface Ecs {
  family: 4 | 6
  /** address bytes, already truncated to the source prefix */
  address: Uint8Array
  prefix: number
}

export interface DnsRecord {
  name: string
  type: number
  ttl: number
  /** presentation form of the rdata */
  data: string
}

export interface DnsMessage {
  id: number
  rcode: number
  /** authenticated data flag (DNSSEC validated by the resolver) */
  ad: boolean
  tc: boolean
  answers: DnsRecord[]
  authority: DnsRecord[]
  /** client subnet echoed by the resolver, e.g. "1.2.3.0/24 scope /24" */
  ecs?: string
}

// ---------- encoding ----------

function encodeName(name: string): number[] {
  const out: number[] = []
  for (const label of name.replace(/\.$/, '').split('.')) {
    if (!label) continue
    const bytes = new TextEncoder().encode(label)
    if (bytes.length > 63) throw new Error('label too long')
    out.push(bytes.length, ...bytes)
  }
  out.push(0)
  return out
}

/** Build a recursive query (RD + AD bits) with an EDNS0 OPT record, optionally carrying a client-subnet option. */
export function encodeQuery(name: string, type: number, opts: { id?: number; ecs?: Ecs } = {}): Uint8Array {
  const id = opts.id ?? 0
  const head = [id >> 8, id & 255, 0x01, 0x20 /* RD + AD */, 0, 1, 0, 0, 0, 0, 0, 1]
  const q = [...encodeName(name), type >> 8, type & 255, 0, 1]
  const options: number[] = []
  if (opts.ecs) {
    const { family, address, prefix } = opts.ecs
    const body = [0, family === 4 ? 1 : 2, prefix, 0, ...address.slice(0, Math.ceil(prefix / 8))]
    options.push(0, 8, body.length >> 8, body.length & 255, ...body)
  }
  // OPT: root name, type 41, UDP size 1232, ext-rcode 0, version 0, no DO (the AD bit in the header is enough to learn validation status)
  const opt = [0, 0, 41, 0x04, 0xd0, 0, 0, 0, 0, options.length >> 8, options.length & 255, ...options]
  return new Uint8Array([...head, ...q, ...opt])
}

export function base64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

/** Client-subnet option for an address string: IPv4 truncated to /24, IPv6 to /56 (what public resolvers use) */
export function ecsFor(ip: string): Ecs | undefined {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    const b = ip.split('.').map(Number)
    return { family: 4, address: new Uint8Array([b[0], b[1], b[2]]), prefix: 24 }
  }
  if (ip.includes(':')) {
    const [h, t = ''] = ip.split('::')
    const hs = h ? h.split(':') : []
    const ts = t ? t.split(':') : []
    const groups = ip.includes('::') ? [...hs, ...Array(8 - hs.length - ts.length).fill('0'), ...ts] : hs
    if (groups.length !== 8) return
    const bytes = groups.flatMap((g) => {
      const n = parseInt(g, 16)
      return [n >> 8, n & 255]
    })
    return { family: 6, address: new Uint8Array(bytes.slice(0, 7)), prefix: 56 }
  }
}

// ---------- decoding ----------

class Reader {
  pos = 0
  buf: Uint8Array
  constructor(buf: Uint8Array) {
    this.buf = buf
  }
  u8() {
    if (this.pos >= this.buf.length) throw new Error('truncated')
    return this.buf[this.pos++]
  }
  u16() {
    return (this.u8() << 8) | this.u8()
  }
  u32() {
    return ((this.u16() << 16) >>> 0) + this.u16()
  }
  bytes(n: number) {
    if (this.pos + n > this.buf.length) throw new Error('truncated')
    const b = this.buf.subarray(this.pos, this.pos + n)
    this.pos += n
    return b
  }
  name(): string {
    const labels: string[] = []
    let pos = this.pos
    let jumped = false
    for (let guard = 0; guard < 128; guard++) {
      const len = this.buf[pos]
      if (len === undefined) throw new Error('truncated')
      if (len === 0) {
        pos++
        break
      }
      if ((len & 0xc0) === 0xc0) {
        const ptr = ((len & 0x3f) << 8) | this.buf[pos + 1]
        if (!jumped) this.pos = pos + 2
        jumped = true
        pos = ptr
        continue
      }
      labels.push(new TextDecoder().decode(this.buf.subarray(pos + 1, pos + 1 + len)))
      pos += 1 + len
    }
    if (!jumped) this.pos = pos
    return labels.length ? `${labels.join('.')}.` : '.'
  }
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

function ipv6(b: Uint8Array): string {
  const g: number[] = []
  for (let i = 0; i < 16; i += 2) g.push((b[i] << 8) | b[i + 1])
  // RFC 5952: compress the longest run of zero groups (length >= 2)
  let best = -1
  let bestLen = 0
  for (let i = 0; i < 8; ) {
    if (g[i] !== 0) {
      i++
      continue
    }
    let j = i
    while (j < 8 && g[j] === 0) j++
    if (j - i > bestLen && j - i > 1) {
      best = i
      bestLen = j - i
    }
    i = j
  }
  const s = g.map((x) => x.toString(16))
  if (best < 0) return s.join(':')
  return `${s.slice(0, best).join(':')}::${s.slice(best + bestLen).join(':')}`
}

const quote = (s: string) => `"${s.replace(/["\\]/g, '\\$&')}"`

function charStrings(b: Uint8Array): string[] {
  const out: string[] = []
  for (let i = 0; i < b.length; ) {
    const n = b[i]
    out.push(new TextDecoder().decode(b.subarray(i + 1, i + 1 + n)))
    i += 1 + n
  }
  return out
}

const SVC_KEYS = ['mandatory', 'alpn', 'no-default-alpn', 'port', 'ipv4hint', 'ech', 'ipv6hint']

function svcb(r: Reader, end: number): string {
  const prio = r.u16()
  const target = r.name()
  const params: string[] = []
  while (r.pos < end) {
    const key = r.u16()
    const v = r.bytes(r.u16())
    const k = SVC_KEYS[key] ?? `key${key}`
    if (key === 1) params.push(`${k}=${charStrings(v).join(',')}`)
    else if (key === 2) params.push(k)
    else if (key === 3) params.push(`${k}=${(v[0] << 8) | v[1]}`)
    else if (key === 4) params.push(`${k}=${Array.from({ length: v.length / 4 }, (_, i) => v.subarray(i * 4, i * 4 + 4).join('.')).join(',')}`)
    else if (key === 6) params.push(`${k}=${Array.from({ length: v.length / 16 }, (_, i) => ipv6(v.subarray(i * 16, i * 16 + 16))).join(',')}`)
    else if (key === 5) params.push(`${k}=…`)
    else params.push(`${k}=${hex(v)}`)
  }
  return [prio, target, ...params].join(' ')
}

function rdata(r: Reader, type: number, len: number): string {
  const end = r.pos + len
  let s: string
  switch (type) {
    case 1:
      s = r.bytes(4).join('.')
      break
    case 28:
      s = ipv6(r.bytes(16))
      break
    case 2:
    case 5:
    case 12:
      s = r.name()
      break
    case 15:
      s = `${r.u16()} ${r.name()}`
      break
    case 16:
      s = charStrings(r.bytes(len)).map(quote).join(' ')
      break
    case 6: {
      const mname = r.name()
      const rname = r.name()
      s = [mname, rname, r.u32(), r.u32(), r.u32(), r.u32(), r.u32()].join(' ')
      break
    }
    case 33:
      s = `${r.u16()} ${r.u16()} ${r.u16()} ${r.name()}`
      break
    case 257: {
      const flags = r.u8()
      const tag = new TextDecoder().decode(r.bytes(r.u8()))
      s = `${flags} ${tag} ${quote(new TextDecoder().decode(r.bytes(end - r.pos)))}`
      break
    }
    case 64:
    case 65:
      s = svcb(r, end)
      break
    default:
      s = `\\# ${len} ${hex(r.bytes(len))}`
  }
  r.pos = end
  return s
}

function ecsText(v: Uint8Array): string | undefined {
  if (v.length < 4) return
  const family = (v[0] << 8) | v[1]
  const src = v[2]
  const scope = v[3]
  const addr = v.subarray(4)
  let ip: string
  if (family === 1) ip = [0, 1, 2, 3].map((i) => addr[i] ?? 0).join('.')
  else if (family === 2) ip = ipv6(Uint8Array.from({ length: 16 }, (_, i) => addr[i] ?? 0))
  else return
  return `${ip}/${src}${scope ? ` scope /${scope}` : ''}`
}

export function decodeMessage(buf: Uint8Array): DnsMessage {
  const r = new Reader(buf)
  const id = r.u16()
  const flags = r.u16()
  const qd = r.u16()
  const an = r.u16()
  const ns = r.u16()
  const ar = r.u16()
  for (let i = 0; i < qd; i++) {
    r.name()
    r.pos += 4
  }
  const section = (n: number) => {
    const out: DnsRecord[] = []
    for (let i = 0; i < n; i++) {
      const name = r.name()
      const type = r.u16()
      r.u16() // class
      const ttl = r.u32()
      const len = r.u16()
      out.push({ name, type, ttl, data: rdata(r, type, len) })
    }
    return out
  }
  const answers = section(an)
  const authority = section(ns)
  let rcode = flags & 15
  let ecs: string | undefined
  for (let i = 0; i < ar; i++) {
    r.name()
    const type = r.u16()
    const cls = r.u16()
    const ttl = r.u32()
    const len = r.u16()
    const end = r.pos + len
    if (type === 41) {
      rcode |= (ttl >>> 24) << 4
      void cls
      while (r.pos < end) {
        const code = r.u16()
        const v = r.bytes(r.u16())
        if (code === 8) ecs = ecsText(v)
      }
    }
    r.pos = end
  }
  return { id, rcode, ad: !!(flags & 0x20), tc: !!(flags & 0x200), answers, authority, ecs }
}
