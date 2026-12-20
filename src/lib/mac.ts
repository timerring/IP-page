import { parseV6, v6Details } from './ipcalc'

// ---------- parsing ----------

export type MacKind = 'mac48' | 'eui64' | 'prefix' | 'ipv6'

export interface MacEntry {
  input: string
  /** Uppercase hex digits without separators: 12 (MAC-48), 16 (EUI-64) or 6–11 (a prefix) */
  hex: string
  kind: MacKind
}

export class MacError extends Error {
  code: 'invalid' | 'noEui64'
  constructor(code: 'invalid' | 'noEui64') {
    super(code)
    this.code = code
  }
}

const HEX = /^[0-9a-f]+$/i

/** Parse one MAC / EUI-64 / OUI prefix in any common notation, or an IPv6 address with an EUI-64 interface ID */
export function parseMac(raw: string): MacEntry {
  const input = raw.trim()
  const s = input.replace(/^\[|\]$/g, '')
  const groups = s.split(/[:\-. ]/)
  const sep = groups.length > 1

  if (sep && groups.every((g) => HEX.test(g))) {
    const short = groups.every((g) => g.length <= 2)
    const quad = groups.every((g) => g.length === 4)
    if (short && groups.length === 6) return { input, hex: groups.map((g) => g.padStart(2, '0')).join('').toUpperCase(), kind: 'mac48' }
    if (short && groups.length === 8) return { input, hex: groups.map((g) => g.padStart(2, '0')).join('').toUpperCase(), kind: 'eui64' }
    if (short && (groups.length === 3 || groups.length === 4 || groups.length === 5) && groups.every((g) => g.length === 2))
      return { input, hex: groups.join('').toUpperCase(), kind: 'prefix' }
    if (quad && groups.length === 3) return { input, hex: groups.join('').toUpperCase(), kind: 'mac48' }
    if (quad && groups.length === 4 && !s.includes(':')) return { input, hex: groups.join('').toUpperCase(), kind: 'eui64' }
  }
  if (!sep && HEX.test(s)) {
    if (s.length === 12) return { input, hex: s.toUpperCase(), kind: 'mac48' }
    if (s.length === 16) return { input, hex: s.toUpperCase(), kind: 'eui64' }
    if (s.length >= 6 && s.length <= 11) return { input, hex: s.toUpperCase(), kind: 'prefix' }
  }
  if (s.includes(':')) {
    const v6 = parseV6(s)
    if (v6) {
      const mac = v6Details(v6.value).iid?.mac
      if (!mac) throw new MacError('noEui64')
      return { input, hex: mac.replace(/:/g, '').toUpperCase(), kind: 'ipv6' }
    }
  }
  throw new MacError('invalid')
}

/** MAC-looking substrings inside free text such as `arp -a`, `ip neigh` or DHCP logs */
const EMBEDDED = /(?<![0-9a-f:.-])(?:[0-9a-f]{1,2}([:-])(?:[0-9a-f]{1,2}\1){4}[0-9a-f]{1,2}|[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4})(?![0-9a-f:.-])/gi

export type ParsedLine = MacEntry | { input: string; error: MacError['code'] }

/** One entry per line / comma; lines that are not a MAC themselves are scanned for embedded MACs */
export function parseMacList(text: string, limit = 500): { items: ParsedLine[]; truncated: boolean } {
  const items: ParsedLine[] = []
  const seen = new Set<string>()
  const push = (it: ParsedLine) => {
    const key = 'hex' in it ? it.hex : `!${it.input}`
    if (seen.has(key)) return
    seen.add(key)
    items.push(it)
  }
  for (const line of text.split(/[\r\n,;]+/)) {
    const t = line.trim()
    if (!t) continue
    try {
      push(parseMac(t))
      continue
    } catch (e) {
      const found = [...t.matchAll(EMBEDDED)].map((m) => m[0])
      if (found.length) found.forEach((m) => push(parseMac(m)))
      else push({ input: t, error: e instanceof MacError ? e.code : 'invalid' })
    }
  }
  return { items: items.slice(0, limit), truncated: items.length > limit }
}

// ---------- address anatomy ----------

export type Slap = 'eli' | 'sai' | 'aai' | 'reserved'

export interface Special {
  key: 'broadcast' | 'null' | 'ipv4mc' | 'ipv6mc' | 'ieee8021' | 'vrrp4' | 'vrrp6' | 'cdp' | 'kvm' | 'docker' | 'vbox' | 'xen' | 'hyperv' | 'vmware'
  virtual?: boolean
}

const SPECIALS: Array<[RegExp, Special]> = [
  [/^F{12}$/, { key: 'broadcast' }],
  [/^0{12}$/, { key: 'null' }],
  [/^01005E[0-7]/, { key: 'ipv4mc' }],
  [/^3333/, { key: 'ipv6mc' }],
  [/^0180C200000/, { key: 'ieee8021' }],
  [/^00005E0001/, { key: 'vrrp4' }],
  [/^00005E0002/, { key: 'vrrp6' }],
  [/^01000CCCCCC[CD]$/, { key: 'cdp' }],
  [/^525400/, { key: 'kvm', virtual: true }],
  [/^0242/, { key: 'docker', virtual: true }],
  [/^080027/, { key: 'vbox', virtual: true }],
  [/^00163E/, { key: 'xen', virtual: true }],
  [/^00155D/, { key: 'hyperv', virtual: true }],
  [/^(000C29|005056|000569|001C14)/, { key: 'vmware', virtual: true }],
]

export interface Anatomy {
  firstOctet: number
  multicast: boolean
  local: boolean
  slap?: Slap
  special?: Special
}

export function anatomy(hex: string): Anatomy {
  const b0 = parseInt(hex.slice(0, 2), 16)
  const local = (b0 & 2) !== 0
  const slap: Record<number, Slap> = { 0xa: 'eli', 0xe: 'sai', 0x2: 'aai', 0x6: 'reserved' }
  return {
    firstOctet: b0,
    multicast: (b0 & 1) !== 0,
    local,
    slap: local ? slap[b0 & 0x0e] : undefined,
    special: SPECIALS.find(([re]) => re.test(hex))?.[1],
  }
}

// ---------- notations ----------

const pairs = (hex: string) => hex.match(/../g) ?? []

export function notations(hex: string, kind: MacKind) {
  const lower = hex.toLowerCase()
  if (kind === 'prefix') return { colon: pairs(hex).join(':') + (hex.length % 2 ? hex.slice(-1) : ''), bare: hex }
  const out: Record<string, string> = {
    colon: pairs(lower).join(':'),
    upperHyphen: pairs(hex).join('-'),
    cisco: lower.match(/.{4}/g)!.join('.'),
    bare: hex,
  }
  // EUI-64 / modified EUI-64 interface identifier (RFC 4291 App. A): insert FFFE, flip the U/L bit
  const eui = hex.length === 12 ? hex.slice(0, 6) + 'FFFE' + hex.slice(6) : hex
  const mod = (parseInt(eui.slice(0, 2), 16) ^ 2).toString(16).padStart(2, '0') + eui.slice(2).toLowerCase()
  if (hex.length === 12) out.eui64 = pairs(eui).join(':')
  const iid = mod.match(/.{4}/g)!.map((g) => g.replace(/^0+(?=.)/, ''))
  out.linkLocal = `fe80::${iid.join(':')}`
  return out
}

/** Bit-reversed (canonical vs. Token Ring / IEEE 802.5 order) form, still seen in some router and Bluetooth tools */
export function bitReversed(hex: string): string {
  return pairs(hex)
    .map((p) => parseInt(p, 16).toString(2).padStart(8, '0').split('').reverse().join(''))
    .map((b) => parseInt(b, 2).toString(16).padStart(2, '0'))
    .join(':')
}

// ---------- vendor database (public/oui, built by scripts/build-oui.mjs) ----------

export type Registry = 'MA-L' | 'MA-M' | 'MA-S' | 'CID'
type Row = [Registry, string, string, string]

export interface Vendor {
  registry: Registry
  prefix: string
  name: string
  address: string
  cc: string
  bits: number
}

/** Must match shardOf() in scripts/build-oui.mjs */
function shardOf(key: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193)
  return ((h >>> 0) & 0xff).toString(16).padStart(2, '0')
}

const shards = new Map<string, Promise<Record<string, Row>>>()
function loadShard(id: string) {
  let p = shards.get(id)
  if (!p) {
    p = fetch(`/oui/${id}.json`).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return r.json() as Promise<Record<string, Row>>
    })
    p.catch(() => shards.delete(id))
    shards.set(id, p)
  }
  return p
}

/** Longest-prefix match over MA-S (36 bits), MA-M (28 bits), then MA-L / CID (24 bits) */
export async function lookupVendor(hex: string): Promise<Vendor | null> {
  // a group address carries the OUI with the I/G bit set; clear it for the lookup
  const h = (parseInt(hex.slice(0, 2), 16) & 0xfe).toString(16).padStart(2, '0').toUpperCase() + hex.slice(2)
  const keys = [9, 7, 6].filter((n) => h.length >= n).map((n) => h.slice(0, n))
  const tables = await Promise.all(keys.map((k) => loadShard(shardOf(k))))
  for (let i = 0; i < keys.length; i++) {
    const row = tables[i][keys[i]]
    if (row) return { registry: row[0], name: row[1], address: row[2], cc: row[3], prefix: keys[i], bits: keys[i].length * 4 }
  }
  return null
}

export interface OuiMeta {
  updated: string
  counts: Record<Registry, number>
}
let metaP: Promise<OuiMeta> | undefined
export function ouiMeta() {
  return (metaP ??= fetch('/oui/meta.json').then((r) => r.json() as Promise<OuiMeta>))
}

/** First and last MAC-48 of an assignment block */
export function blockRange(prefix: string) {
  const fmt = (h: string) => pairs(h).join(':')
  return [fmt(prefix.padEnd(12, '0')), fmt(prefix.padEnd(12, 'F'))] as const
}
