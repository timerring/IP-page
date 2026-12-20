// Builds the cloud provider range database from the lists each provider publishes itself into
// public/cloud/4/<first octet>.json and public/cloud/6/<first hextet>.json, so a lookup downloads
// one small file. Usage: node scripts/build-cloud.mjs
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { isIPv4, isIPv6 } from 'node:net'

const OUT = new URL('../public/cloud/', import.meta.url).pathname
// Microsoft and DigitalOcean reject requests without a browser-like user agent
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

async function get(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(120_000) })
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  return res
}
const json = async (url) => (await get(url)).json()
const text = async (url) => (await get(url)).text()

/** RFC 8805 geofeed: prefix,country,region,city,postal. The city (or the region code) is shown as the location. */
function geofeed(csv) {
  return csv
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => {
      const [cidr, cc = '', region = '', city = ''] = l.split(',').map((s) => s.trim())
      return [cidr, city || region, '', cc.toUpperCase()]
    })
}

/**
 * Each source returns rows of [cidr, region, service, country code]. `min` guards against a source
 * that changed its format: the build fails instead of silently shipping an empty provider.
 * The order here is the provider index stored in the shards: only ever append.
 */
const SOURCES = [
  {
    name: 'Amazon Web Services',
    min: 5000,
    async load() {
      const d = await json('https://ip-ranges.amazonaws.com/ip-ranges.json')
      // The same prefix is listed once per service on it: merge them into one row
      const byKey = new Map()
      for (const p of [...d.prefixes, ...d.ipv6_prefixes]) {
        const cidr = p.ip_prefix ?? p.ipv6_prefix
        const key = `${cidr}|${p.region}`
        const row = byKey.get(key) ?? byKey.set(key, { cidr, region: p.region, services: new Set() }).get(key)
        row.services.add(p.service)
      }
      return [...byKey.values()].map(({ cidr, region, services }) => {
        // AMAZON is the catch-all tag every prefix carries; it only says something when it is alone
        if (services.size > 1) services.delete('AMAZON')
        const list = [...services].filter((s) => s !== 'AMAZON').sort()
        return [cidr, region === 'GLOBAL' ? '' : region, list.join(', '), '']
      })
    },
  },
  {
    name: 'Google Cloud',
    min: 500,
    async load() {
      const d = await json('https://www.gstatic.com/ipranges/cloud.json')
      return d.prefixes.map((p) => [p.ipv4Prefix ?? p.ipv6Prefix, p.scope === 'global' ? '' : p.scope, p.service === 'Google Cloud' ? '' : p.service, ''])
    },
  },
  {
    name: 'Microsoft Azure',
    min: 5000,
    async load() {
      // The file name changes with every weekly release; the download page links the current one
      const page = await text('https://www.microsoft.com/en-us/download/details.aspx?id=56519')
      const url = page.match(/https:\/\/download\.microsoft\.com\/[^"]+ServiceTags_Public_\d+\.json/)?.[0]
      if (!url) throw new Error('Azure: download link not found')
      const d = await json(url)
      // AzureCloud.<region> tags cover every Azure address once, by region
      return d.values
        .filter((v) => v.name.startsWith('AzureCloud.') && v.properties.region)
        .flatMap((v) => v.properties.addressPrefixes.map((cidr) => [cidr, v.properties.region, '', '']))
    },
  },
  {
    name: 'Oracle Cloud',
    min: 300,
    async load() {
      const d = await json('https://docs.oracle.com/en-us/iaas/tools/public_ip_ranges.json')
      return d.regions.flatMap((r) => r.cidrs.map((c) => [c.cidr, r.region, (c.tags ?? []).join(', '), '']))
    },
  },
  {
    name: 'Cloudflare',
    min: 15,
    async load() {
      const { result } = await json('https://api.cloudflare.com/client/v4/ips')
      return [...result.ipv4_cidrs, ...result.ipv6_cidrs].map((cidr) => [cidr, '', '', ''])
    },
  },
  {
    name: 'Fastly',
    min: 15,
    async load() {
      const d = await json('https://api.fastly.com/public-ip-list')
      return [...d.addresses, ...d.ipv6_addresses].map((cidr) => [cidr, '', '', ''])
    },
  },
  { name: 'DigitalOcean', min: 500, load: async () => geofeed(await text('https://digitalocean.com/geo/google.csv')) },
  { name: 'Akamai Cloud (Linode)', min: 1000, load: async () => geofeed(await text('https://geoip.linode.com/')) },
  {
    name: 'Vultr',
    min: 200,
    async load() {
      const d = await json('https://geofeed.constant.com/?json')
      return d.subnets.map((s) => [s.ip_prefix, s.city || s.region || '', '', (s.alpha2code ?? '').toUpperCase()])
    },
  },
]

function v4ToBig(s) {
  return s.split('.').reduce((n, o) => (n << 8n) | BigInt(o), 0n)
}
function v6ToBig(s) {
  const [head, tail] = s.split('::')
  const h = head ? head.split(':') : []
  const t = tail ? tail.split(':') : []
  const groups = s.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h
  return groups.reduce((n, g) => (n << 16n) | BigInt(parseInt(g, 16)), 0n)
}
const v4ToText = (n) => [24n, 16n, 8n, 0n].map((s) => Number((n >> s) & 0xffn)).join('.')
function v6ToText(n) {
  const g = Array.from({ length: 8 }, (_, i) => Number((n >> BigInt(16 * (7 - i))) & 0xffffn).toString(16))
  // collapse the trailing run of zeros, which is all a network address needs
  let end = 8
  while (end > 0 && g[end - 1] === '0') end--
  return end === 8 ? g.join(':') : `${g.slice(0, end).join(':')}::`
}

/** Normalises a CIDR to its network address; null when it is not a valid prefix */
function parseCidr(cidr) {
  const [addr, lenText] = String(cidr).trim().split('/')
  const v4 = isIPv4(addr)
  if (!v4 && (!isIPv6(addr) || addr.includes('.'))) return null
  const bits = v4 ? 32 : 128
  const len = lenText === undefined ? bits : Number(lenText)
  if (!Number.isInteger(len) || len < 8 || len > bits) return null
  const value = v4 ? v4ToBig(addr) : v6ToBig(addr)
  const net = (value >> BigInt(bits - len)) << BigInt(bits - len)
  return { family: v4 ? 4 : 6, net, len, text: `${v4 ? v4ToText(net) : v6ToText(net)}/${len}` }
}

/** Shard keys a prefix falls into: the first octet (IPv4) or the first 16 bits in hex (IPv6) */
function shardKeys({ family, net, len }) {
  const [keyBits, total] = family === 4 ? [8, 32] : [16, 128]
  const first = Number(net >> BigInt(total - keyBits))
  const count = len >= keyBits ? 1 : 1 << (keyBits - len)
  return Array.from({ length: count }, (_, i) => (family === 4 ? String(first + i) : (first + i).toString(16)))
}

const shards = { 4: {}, 6: {} }
const providers = []
for (const [index, src] of SOURCES.entries()) {
  const rows = await src.load()
  const seen = new Set()
  let n = 0
  for (const [cidr, region, service, cc] of rows) {
    const p = parseCidr(cidr)
    if (!p) continue
    const key = `${p.text}|${region}|${service}`
    if (seen.has(key)) continue
    seen.add(key)
    // trailing empty fields are dropped to keep the files small
    const entry = [p.text, index, region, service, cc]
    while (entry[entry.length - 1] === '') entry.pop()
    for (const k of shardKeys(p)) (shards[p.family][k] ??= []).push({ ...p, entry })
    n++
  }
  if (n < src.min) throw new Error(`${src.name}: only ${n} prefixes, expected at least ${src.min}`)
  providers.push({ name: src.name, count: n })
  console.log(`${src.name}: ${n}`)
}

await rm(OUT, { recursive: true, force: true })
let bytes = 0
for (const family of [4, 6]) {
  await mkdir(`${OUT}${family}`, { recursive: true })
  for (const [key, list] of Object.entries(shards[family])) {
    list.sort((a, b) => (a.net < b.net ? -1 : a.net > b.net ? 1 : a.len - b.len || a.entry[1] - b.entry[1]))
    const body = JSON.stringify(list.map((e) => e.entry))
    bytes += body.length
    await writeFile(`${OUT}${family}/${key}.json`, body)
  }
}
const keys = (family) => Object.keys(shards[family]).sort((a, b) => parseInt(a, family === 4 ? 10 : 16) - parseInt(b, family === 4 ? 10 : 16))
await writeFile(`${OUT}meta.json`, JSON.stringify({ updated: new Date().toISOString().slice(0, 10), providers, v4: keys(4), v6: keys(6) }))
console.log(`${keys(4).length} IPv4 + ${keys(6).length} IPv6 shards, ${(bytes / 1024).toFixed(0)} KB`)
