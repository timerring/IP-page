/**
 * IP calculator core: parsing (including non-standard IPv4 spellings), formatting,
 * prefix math, range → CIDR conversion, aggregation and IPv6 address anatomy.
 * Everything uses BigInt so IPv4 and IPv6 share the same code paths.
 */

export type Family = 4 | 6
export const BITS: Record<Family, number> = { 4: 32, 6: 128 }
export const maxOf = (f: Family) => (1n << BigInt(BITS[f])) - 1n

export type CalcErrorCode =
  | 'empty'
  | 'listNoValid'
  | 'cidrPrefix'
  | 'cidrAddress'
  | 'ipv6Syntax'
  | 'hexTooLarge'
  | 'integerTooLarge'
  | 'badOctal'
  | 'range'
  | 'unrecognized'

export class CalcError extends Error {
  code: CalcErrorCode
  constructor(code: CalcErrorCode) {
    super(code)
    this.code = code
  }
}

// ---------- IPv4 ----------

const OCTET = /^(0|[1-9]\d{0,2})$/

export function parseV4Strict(s: string): bigint | null {
  const p = s.split('.')
  if (p.length !== 4 || !p.every((x) => OCTET.test(x) && Number(x) <= 255)) return null
  return p.reduce((a, x) => (a << 8n) | BigInt(x), 0n)
}

/**
 * The inet_aton / WHATWG URL rules browsers still accept: 1–4 parts, each decimal,
 * 0x-hex or 0-octal, the last part filling the remaining bytes (e.g. "127.1", "0xC0.0250.1.1").
 * Throws badOctal for "08"-style parts; returns null if it is not this kind of input at all.
 */
export function parseV4Lenient(s: string): bigint | null {
  if (!/^[0-9a-fA-FxX.]+$/.test(s)) return null
  const parts = s.split('.')
  if (parts.length > 4 || parts.some((p) => p === '')) return null
  const nums: bigint[] = []
  for (const p of parts) {
    if (/^0x[0-9a-f]*$/i.test(p)) nums.push(p.length === 2 ? 0n : BigInt(p))
    else if (/^0[0-7]+$/.test(p)) nums.push(BigInt(`0o${p.slice(1)}`))
    else if (/^0\d+$/.test(p)) throw new CalcError('badOctal')
    else if (/^\d+$/.test(p)) nums.push(BigInt(p))
    else return null
  }
  const n = nums.length
  if (nums.slice(0, -1).some((x) => x > 255n)) return null
  if (nums[n - 1] > (1n << BigInt(8 * (5 - n))) - 1n) return null
  return nums.slice(0, -1).reduce((a, x, i) => a | (x << BigInt(8 * (3 - i))), 0n) + nums[n - 1]
}

export const octets = (v: bigint) => [24n, 16n, 8n, 0n].map((s) => Number((v >> s) & 0xffn))
export const formatV4 = (v: bigint) => octets(v).join('.')

/** "255.255.255.0" → 24; null if not a contiguous mask */
export function maskToPrefix(s: string): number | null {
  const v = parseV4Strict(s)
  if (v == null) return null
  const inv = maxOf(4) ^ v
  if ((inv & (inv + 1n)) !== 0n) return null
  return 32 - (inv === 0n ? 0 : inv.toString(2).length)
}

// ---------- IPv6 ----------

export function parseV6(input: string): { value: bigint; zone?: string } | null {
  let s = input
  let zone: string | undefined
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1)
  const pct = s.indexOf('%')
  if (pct >= 0) {
    zone = s.slice(pct + 1)
    s = s.slice(0, pct)
    if (!zone) return null
  }
  if (!s.includes(':') || !/^[0-9a-fA-F:.]+$/.test(s)) return null
  let tail: bigint | null = null
  const lc = s.lastIndexOf(':')
  if (s.slice(lc + 1).includes('.')) {
    tail = parseV4Strict(s.slice(lc + 1))
    if (tail == null) return null
    s = `${s.slice(0, lc + 1)}0:0`
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const groups = (x: string) => (x === '' ? [] : x.split(':'))
  const head = groups(halves[0])
  const rest = halves.length === 2 ? groups(halves[1]) : []
  if (![...head, ...rest].every((g) => /^[0-9a-fA-F]{1,4}$/.test(g))) return null
  let all: string[]
  if (halves.length === 2) {
    if (head.length + rest.length > 7) return null
    all = [...head, ...Array<string>(8 - head.length - rest.length).fill('0'), ...rest]
  } else {
    if (head.length !== 8) return null
    all = head
  }
  let value = all.reduce((a, g) => (a << 16n) | BigInt(`0x${g}`), 0n)
  if (tail != null) value = (value & ~0xffffffffn) | tail
  return { value, zone }
}

export const hextets = (v: bigint) => Array.from({ length: 8 }, (_, i) => Number((v >> BigInt(16 * (7 - i))) & 0xffffn))

const inNet = (v: bigint, net: bigint, len: number, bits: number) => v >> BigInt(bits - len) === net >> BigInt(bits - len)

/** RFC 5952 text form (IPv4-mapped addresses keep the dotted tail) */
export function formatV6(v: bigint, expanded = false): string {
  const h = hextets(v)
  if (expanded) return h.map((x) => x.toString(16).padStart(4, '0')).join(':')
  if (v >> 32n === 0xffffn) return `::ffff:${formatV4(v & 0xffffffffn)}`
  let best = -1
  let bestLen = 1
  for (let i = 0; i < 8; ) {
    if (h[i] !== 0) {
      i++
      continue
    }
    let j = i
    while (j < 8 && h[j] === 0) j++
    if (j - i > bestLen) {
      best = i
      bestLen = j - i
    }
    i = j
  }
  const hex = h.map((x) => x.toString(16))
  if (best < 0) return hex.join(':')
  return `${hex.slice(0, best).join(':')}::${hex.slice(best + bestLen).join(':')}`
}

export const formatIp = (v: bigint, f: Family) => (f === 4 ? formatV4(v) : formatV6(v))

// ---------- prefix math ----------

export const prefixMask = (p: number, f: Family) => (p === 0 ? 0n : (maxOf(f) >> BigInt(BITS[f] - p)) << BigInt(BITS[f] - p))
export const networkOf = (v: bigint, p: number, f: Family) => v & prefixMask(p, f)
export const lastOf = (v: bigint, p: number, f: Family) => networkOf(v, p, f) | (maxOf(f) ^ prefixMask(p, f))
export const sizeOf = (p: number, f: Family) => 1n << BigInt(BITS[f] - p)

/** Fewest CIDR blocks exactly covering [start, end] */
export function rangeToCidrs(start: bigint, end: bigint, f: Family): Array<{ network: bigint; prefix: number }> {
  const out: Array<{ network: bigint; prefix: number }> = []
  const bits = BITS[f]
  let cur = start
  while (cur <= end) {
    let size = cur === 0n ? 1n << BigInt(bits) : cur & -cur
    while (size > end - cur + 1n) size >>= 1n
    out.push({ network: cur, prefix: bits - (size.toString(2).length - 1) })
    cur += size
  }
  return out
}

export interface Span {
  family: Family
  start: bigint
  end: bigint
}

/** Merge overlapping / adjacent spans of one family and express them as the fewest CIDR blocks */
export function aggregate(spans: Span[], f: Family) {
  const list = spans.filter((s) => s.family === f).sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
  const merged: Span[] = []
  for (const s of list) {
    const last = merged[merged.length - 1]
    if (last && s.start <= last.end + 1n) {
      if (s.end > last.end) last.end = s.end
    } else merged.push({ ...s })
  }
  const blocks = merged.flatMap((m) => rangeToCidrs(m.start, m.end, f))
  const addresses = merged.reduce((a, m) => a + (m.end - m.start + 1n), 0n)
  return { blocks, addresses }
}

// ---------- classification ----------

export type Scope = 'global' | 'private' | 'shared' | 'loopback' | 'linkLocal' | 'multicast' | 'documentation' | 'reserved' | 'unspecified' | 'broadcast'

const V4_TABLE: Array<[string, number, Scope]> = [
  ['0.0.0.0', 32, 'unspecified'],
  ['255.255.255.255', 32, 'broadcast'],
  ['0.0.0.0', 8, 'reserved'],
  ['10.0.0.0', 8, 'private'],
  ['100.64.0.0', 10, 'shared'],
  ['127.0.0.0', 8, 'loopback'],
  ['169.254.0.0', 16, 'linkLocal'],
  ['172.16.0.0', 12, 'private'],
  ['192.0.0.0', 24, 'reserved'],
  ['192.0.2.0', 24, 'documentation'],
  ['192.168.0.0', 16, 'private'],
  ['198.18.0.0', 15, 'reserved'],
  ['198.51.100.0', 24, 'documentation'],
  ['203.0.113.0', 24, 'documentation'],
  ['224.0.0.0', 4, 'multicast'],
  ['240.0.0.0', 4, 'reserved'],
]

export function scopeV4(v: bigint): Scope {
  for (const [net, len, sc] of V4_TABLE) if (inNet(v, parseV4Strict(net)!, len, 32)) return sc
  return 'global'
}

/** Special-purpose IPv6 blocks that carry extra meaning */
export type V6Kind = 'mapped' | 'nat64' | 'sixToFour' | 'teredo' | 'ula' | null

const v6 = (s: string) => parseV6(s)!.value

export function scopeV6(v: bigint): { scope: Scope; kind: V6Kind } {
  if (v === 0n) return { scope: 'unspecified', kind: null }
  if (v === 1n) return { scope: 'loopback', kind: null }
  if (inNet(v, v6('::ffff:0:0'), 96, 128)) return { scope: scopeV4(v & 0xffffffffn), kind: 'mapped' }
  if (inNet(v, v6('64:ff9b::'), 96, 128)) return { scope: 'global', kind: 'nat64' }
  if (inNet(v, v6('2001:db8::'), 32, 128) || inNet(v, v6('3fff::'), 20, 128)) return { scope: 'documentation', kind: null }
  if (inNet(v, v6('2001::'), 32, 128)) return { scope: 'global', kind: 'teredo' }
  if (inNet(v, v6('2002::'), 16, 128)) return { scope: 'global', kind: 'sixToFour' }
  if (inNet(v, v6('fc00::'), 7, 128)) return { scope: 'private', kind: 'ula' }
  if (inNet(v, v6('fe80::'), 10, 128)) return { scope: 'linkLocal', kind: null }
  if (inNet(v, v6('ff00::'), 8, 128)) return { scope: 'multicast', kind: null }
  if (inNet(v, v6('100::'), 64, 128)) return { scope: 'reserved', kind: null }
  if (inNet(v, v6('2000::'), 3, 128)) return { scope: 'global', kind: null }
  return { scope: 'reserved', kind: null }
}

export const classV4 = (v: bigint) => {
  const a = octets(v)[0]
  return a < 128 ? 'A' : a < 192 ? 'B' : a < 224 ? 'C' : a < 240 ? 'D' : 'E'
}

// ---------- representations ----------

export const ptrV4 = (v: bigint) => `${octets(v).reverse().join('.')}.in-addr.arpa`
export const ptrV6 = (v: bigint) => `${formatV6(v, true).replace(/:/g, '').split('').reverse().join('.')}.ip6.arpa`

/** Reverse DNS zone for a prefix, rounded down to an octet (IPv4) or nibble (IPv6) boundary */
export function ptrZone(v: bigint, p: number, f: Family): string {
  if (f === 4) {
    const n = Math.floor(p / 8)
    return n === 0 ? 'in-addr.arpa' : `${octets(v).slice(0, n).reverse().join('.')}.in-addr.arpa`
  }
  const n = Math.floor(p / 4)
  const nib = formatV6(v, true).replace(/:/g, '').slice(0, n)
  return n === 0 ? 'ip6.arpa' : `${nib.split('').reverse().join('.')}.ip6.arpa`
}

export function v4Representations(v: bigint) {
  const o = octets(v)
  return {
    decimal: v.toString(),
    hex: `0x${v.toString(16).toUpperCase().padStart(8, '0')}`,
    octal: `0${v.toString(8)}`,
    binary: o.map((x) => x.toString(2).padStart(8, '0')).join('.'),
    dottedHex: o.map((x) => `0x${x.toString(16).toUpperCase().padStart(2, '0')}`).join('.'),
    dottedOctal: o.map((x) => `0${x.toString(8).padStart(3, '0')}`).join('.'),
    short3: `${o[0]}.${o[1]}.${o[2] * 256 + o[3]}`,
    short2: `${o[0]}.${(o[1] << 16) + (o[2] << 8) + o[3]}`,
    mapped: `::ffff:${formatV4(v)}`,
    mappedHex: `::ffff:${(v >> 16n).toString(16)}:${(v & 0xffffn).toString(16)}`,
    nat64: `64:ff9b::${formatV4(v)}`,
    sixToFour: `${formatV6((0x2002n << 112n) | (v << 80n))}/48`,
  }
}

/** Anatomy of an IPv6 address: embedded IPv4, Teredo/ULA/multicast fields, interface identifier */
export function v6Details(v: bigint) {
  const { scope, kind } = scopeV6(v)
  const d: {
    scope: Scope
    kind: V6Kind
    embeddedV4?: string
    teredo?: { server: string; client: string; port: number; cone: boolean }
    ula?: { globalId: string; subnetId: string }
    multicast?: { scope: number; flags: { t: boolean; p: boolean; r: boolean } }
    iid?: { value: string; type: 'eui64' | 'anycast' | 'other'; mac?: string; universal?: boolean }
    solicitedNode?: string
  } = { scope, kind }
  const low32 = v & 0xffffffffn
  if (kind === 'mapped' || kind === 'nat64') d.embeddedV4 = formatV4(low32)
  if (kind === 'sixToFour') d.embeddedV4 = formatV4((v >> 80n) & 0xffffffffn)
  if (kind === 'teredo') {
    const flags = Number((v >> 48n) & 0xffffn)
    d.teredo = {
      server: formatV4((v >> 64n) & 0xffffffffn),
      client: formatV4(low32 ^ 0xffffffffn),
      port: Number(((v >> 32n) & 0xffffn) ^ 0xffffn),
      cone: (flags & 0x8000) !== 0,
    }
  }
  if (kind === 'ula') {
    d.ula = {
      globalId: ((v >> 80n) & 0xffffffffffn).toString(16).padStart(10, '0'),
      subnetId: ((v >> 64n) & 0xffffn).toString(16).padStart(4, '0'),
    }
  }
  if (scope === 'multicast') {
    const fl = Number((v >> 116n) & 0xfn)
    d.multicast = { scope: Number((v >> 112n) & 0xfn), flags: { r: (fl & 4) !== 0, p: (fl & 2) !== 0, t: (fl & 1) !== 0 } }
  } else if (scope !== 'unspecified' && scope !== 'loopback' && kind !== 'mapped') {
    const iid = v & 0xffffffffffffffffn
    const h = hextets(iid).slice(4).map((x) => x.toString(16).padStart(4, '0')).join(':')
    if (iid === 0n) d.iid = { value: h, type: 'anycast' }
    else if (((iid >> 24n) & 0xffffn) === 0xfffen) {
      const b = [56n, 48n, 40n, 16n, 8n, 0n].map((s) => Number((iid >> s) & 0xffn))
      b[0] ^= 0x02
      d.iid = {
        value: h,
        type: 'eui64',
        mac: b.map((x) => x.toString(16).padStart(2, '0')).join(':'),
        universal: (b[0] & 0x02) === 0,
      }
    } else d.iid = { value: h, type: 'other' }
    d.solicitedNode = formatV6(v6('ff02::1:ff00:0') | (v & 0xffffffn))
  }
  return d
}

// ---------- input recognition ----------

export type Parsed =
  | { kind: 'ipv4' | 'ipv6' | 'integer' | 'hex'; family: Family; value: bigint; zone?: string; obfuscated?: boolean }
  | { kind: 'ipv4Cidr' | 'ipv6Cidr'; family: Family; value: bigint; prefix: number }
  | { kind: 'range'; family: Family; start: bigint; end: bigint }
  | { kind: 'cidrList'; spans: Span[]; inputCount: number; invalid: string[] }

function parseAddress(t: string): { family: Family; value: bigint; obfuscated?: boolean; zone?: string } | null {
  if (t.includes(':')) {
    const r = parseV6(t)
    return r ? { family: 6, value: r.value, zone: r.zone } : null
  }
  const strict = parseV4Strict(t)
  if (strict != null) return { family: 4, value: strict }
  const lenient = parseV4Lenient(t)
  return lenient != null ? { family: 4, value: lenient, obfuscated: true } : null
}

function parseCidr(t: string): { family: Family; value: bigint; prefix: number } {
  const i = t.indexOf('/')
  const a = parseAddress(t.slice(0, i))
  if (!a) throw new CalcError('cidrAddress')
  const ps = t.slice(i + 1)
  let prefix: number | null = null
  if (/^\d{1,3}$/.test(ps)) prefix = Number(ps)
  else if (a.family === 4) prefix = maskToPrefix(ps)
  if (prefix == null || prefix > BITS[a.family]) throw new CalcError('cidrPrefix')
  return { family: a.family, value: a.value, prefix }
}

export function parseInput(raw: string): Parsed {
  const s = raw.trim()
  if (!s) throw new CalcError('empty')

  const range = s.match(/^(\S+)\s*-\s*(\S+)$/)
  if (range) {
    const a = parseAddress(range[1])
    const b = parseAddress(range[2])
    if (!a || !b || a.family !== b.family) throw new CalcError('range')
    const [start, end] = a.value <= b.value ? [a.value, b.value] : [b.value, a.value]
    return { kind: 'range', family: a.family, start, end }
  }

  const tokens = s.split(/[\s,;]+/).filter(Boolean)
  if (tokens.length === 2 && parseV4Strict(tokens[0]) != null && maskToPrefix(tokens[1]) != null) {
    return { kind: 'ipv4Cidr', family: 4, value: parseV4Strict(tokens[0])!, prefix: maskToPrefix(tokens[1])! }
  }

  if (tokens.length > 1) {
    const spans: Span[] = []
    const invalid: string[] = []
    for (const tk of tokens) {
      try {
        if (tk.includes('/')) {
          const c = parseCidr(tk)
          spans.push({ family: c.family, start: networkOf(c.value, c.prefix, c.family), end: lastOf(c.value, c.prefix, c.family) })
        } else {
          const a = parseAddress(tk)
          if (a) spans.push({ family: a.family, start: a.value, end: a.value })
          else invalid.push(tk)
        }
      } catch {
        invalid.push(tk)
      }
    }
    if (!spans.length) throw new CalcError('listNoValid')
    return { kind: 'cidrList', spans, inputCount: spans.length, invalid }
  }

  const t = tokens[0]
  if (t.includes('/')) {
    const c = parseCidr(t)
    return { kind: c.family === 4 ? 'ipv4Cidr' : 'ipv6Cidr', ...c }
  }
  if (/^[1-9]\d*$|^0$/.test(t)) {
    const v = BigInt(t)
    if (v > maxOf(6)) throw new CalcError('integerTooLarge')
    return { kind: 'integer', family: v <= maxOf(4) ? 4 : 6, value: v }
  }
  if (/^0x[0-9a-f]+$/i.test(t)) {
    const v = BigInt(t)
    if (v > maxOf(6)) throw new CalcError('hexTooLarge')
    return { kind: 'hex', family: v <= maxOf(4) ? 4 : 6, value: v }
  }
  if (t.includes(':')) {
    const r = parseV6(t)
    if (!r) throw new CalcError('ipv6Syntax')
    return { kind: 'ipv6', family: 6, value: r.value, zone: r.zone }
  }
  const a = parseAddress(t)
  if (a) return { kind: 'ipv4', family: 4, value: a.value, obfuscated: a.obfuscated }
  throw new CalcError('unrecognized')
}
