import { parseAsn } from './asn'
import { BITS, aggregate, formatIp, lastOf, networkOf, parseV4Strict, parseV6, type Family, type Span } from './ipcalc'
import { announcedPrefixes, countryPrefixes } from './ripe'

export type Target = { kind: 'asn'; id: string } | { kind: 'country'; id: string }

export const MAX_TARGETS = 10

export const targetLabel = (t: Target) => (t.kind === 'asn' ? `AS${t.id}` : t.id)

/**
 * "AS4134, as 4837 jp" → targets. A two-letter token is a country code, anything else must be an
 * AS number. `bad` lists the tokens that are neither.
 */
export function parseTargets(raw: string): { targets: Target[]; bad: string[] } {
  const targets: Target[] = []
  const bad: string[] = []
  const seen = new Set<string>()
  // "AS 4134" is one token, not the country AS followed by a number
  const tokens = raw
    .replace(/\bASN?\s+(?=\d)/gi, 'AS')
    .split(/[\s,;，；、]+/)
    .filter(Boolean)
  for (const tok of tokens) {
    let t: Target | null = null
    if (/^[A-Za-z]{2}$/.test(tok)) t = { kind: 'country', id: tok.toUpperCase() }
    else {
      const asn = parseAsn(tok)
      if (asn) t = { kind: 'asn', id: asn }
    }
    if (!t) {
      bad.push(tok)
      continue
    }
    const key = `${t.kind}:${t.id}`
    if (!seen.has(key)) {
      seen.add(key)
      targets.push(t)
    }
  }
  return { targets, bad }
}

export const fetchPrefixes = (t: Target, signal?: AbortSignal) => (t.kind === 'asn' ? announcedPrefixes(t.id, signal) : countryPrefixes(t.id, signal))

function parseAddr(s: string): { family: Family; value: bigint } | null {
  if (s.includes(':')) {
    const v = parseV6(s)
    return v ? { family: 6, value: v.value } : null
  }
  const v = parseV4Strict(s)
  return v == null ? null : { family: 4, value: v }
}

/** "1.0.1.0/24", "2001:db8::/32" or "1.0.2.0-1.0.3.255" → the addresses it covers; null when unparsable */
export function toSpan(prefix: string): Span | null {
  const range = prefix.split('-')
  if (range.length === 2) {
    const a = parseAddr(range[0].trim())
    const b = parseAddr(range[1].trim())
    return a && b && a.family === b.family && a.value <= b.value ? { family: a.family, start: a.value, end: b.value } : null
  }
  const [addr, len] = prefix.split('/')
  const a = parseAddr(addr.trim())
  if (!a) return null
  const p = len === undefined ? BITS[a.family] : Number(len)
  if (!Number.isInteger(p) || p < 0 || p > BITS[a.family]) return null
  return { family: a.family, start: networkOf(a.value, p, a.family), end: lastOf(a.value, p, a.family) }
}

export interface Built {
  v4: string[]
  v6: string[]
  /** Distinct IPv4 addresses covered, whether or not the list is merged */
  v4Addresses: bigint
}

/**
 * CIDR lists for both families, in address order. Merged: the fewest blocks covering exactly the
 * same addresses. Not merged: the prefixes as given, without exact duplicates (a more specific
 * prefix inside a larger one is kept).
 */
export function build(spans: Span[], merge: boolean): Built {
  const cidr = (b: { network: bigint; prefix: number }, f: Family) => `${formatIp(b.network, f)}/${b.prefix}`
  const merged4 = aggregate(spans, 4)
  if (merge) {
    return { v4: merged4.blocks.map((b) => cidr(b, 4)), v6: aggregate(spans, 6).blocks.map((b) => cidr(b, 6)), v4Addresses: merged4.addresses }
  }
  const plain = (f: Family) => {
    const list = spans.filter((s) => s.family === f).sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end > b.end ? -1 : a.end < b.end ? 1 : 0))
    const out: string[] = []
    let prev: Span | undefined
    for (const s of list) {
      if (prev && prev.start === s.start && prev.end === s.end) continue
      prev = s
      // A span that is not one CIDR block (a registry range) is written as the blocks covering it
      for (const b of aggregate([s], f).blocks) out.push(cidr(b, f))
    }
    return out
  }
  return { v4: plain(4), v6: plain(6), v4Addresses: merged4.addresses }
}

export interface Format {
  id: string
  label: string
  ext: string
  /** Line-comment prefix, or null when the format has no comments */
  comment: string | null
  render: (v4: string[], v6: string[], name: string) => string
}

const lines = (...parts: string[][]) => parts.flat().join('\n')

export const FORMATS: Format[] = [
  { id: 'cidr', label: 'CIDR', ext: 'txt', comment: '#', render: (v4, v6) => lines(v4, v6) },
  {
    id: 'clash',
    label: 'Clash',
    ext: 'yaml',
    comment: '#',
    // A rule provider with `behavior: ipcidr`
    render: (v4, v6) => lines(['payload:'], [...v4, ...v6].map((c) => `  - '${c}'`)),
  },
  {
    id: 'surge',
    label: 'Surge / Loon',
    ext: 'list',
    comment: '#',
    render: (v4, v6) => lines(v4.map((c) => `IP-CIDR,${c},no-resolve`), v6.map((c) => `IP-CIDR6,${c},no-resolve`)),
  },
  {
    id: 'singbox',
    label: 'sing-box',
    ext: 'json',
    comment: null,
    // A source rule-set; compile it with `sing-box rule-set compile` for the binary form
    render: (v4, v6) => JSON.stringify({ version: 1, rules: [{ ip_cidr: [...v4, ...v6] }] }, null, 2),
  },
  {
    id: 'ipset',
    label: 'ipset',
    ext: 'ipset',
    comment: '#',
    // Input for `ipset restore`
    render: (v4, v6, name) =>
      lines(
        v4.length ? [`create ${name} hash:net family inet -exist`, ...v4.map((c) => `add ${name} ${c} -exist`)] : [],
        v6.length ? [`create ${name}6 hash:net family inet6 -exist`, ...v6.map((c) => `add ${name}6 ${c} -exist`)] : [],
      ),
  },
  {
    id: 'nft',
    label: 'nftables',
    ext: 'nft',
    comment: '#',
    // Set definitions to include inside a table; auto-merge accepts overlapping prefixes
    render: (v4, v6, name) => {
      const set = (n: string, type: string, list: string[]) => [`set ${n} {`, `  type ${type}`, '  flags interval', '  auto-merge', '  elements = {', ...list.map((c, i) => `    ${c}${i < list.length - 1 ? ',' : ''}`), '  }', '}']
      return lines(v4.length ? set(name, 'ipv4_addr', v4) : [], v6.length ? set(`${name}6`, 'ipv6_addr', v6) : [])
    },
  },
  {
    id: 'nginx',
    label: 'nginx geo',
    ext: 'conf',
    comment: '#',
    render: (v4, v6, name) => lines([`geo $${name.toLowerCase()} {`, '    default 0;'], [...v4, ...v6].map((c) => `    ${c} 1;`), ['}']),
  },
  {
    id: 'mikrotik',
    label: 'MikroTik',
    ext: 'rsc',
    comment: '#',
    render: (v4, v6, name) =>
      lines(
        v4.length ? ['/ip firewall address-list', ...v4.map((c) => `add list=${name} address=${c}`)] : [],
        v6.length ? ['/ipv6 firewall address-list', ...v6.map((c) => `add list=${name} address=${c}`)] : [],
      ),
  },
]

/** A name usable as an ipset / nftables set name and a file name: letters, digits and underscores, at most 24 characters */
export function setName(targets: Target[]): string {
  const name = targets.map(targetLabel).join('_').replace(/[^A-Za-z0-9_]/g, '')
  return name.length <= 24 ? name || 'ranges' : `${name.slice(0, 18)}_etc`
}
