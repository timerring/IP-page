// Cloud provider ranges (public/cloud, built by scripts/build-cloud.mjs from the lists the providers publish)
import { BITS, networkOf, parseV4Strict, parseV6, type Family } from './ipcalc'

/** [cidr, provider index, region, service, country code]; trailing empty fields are omitted */
type Entry = [string, number, string?, string?, string?]

export interface CloudMeta {
  updated: string
  providers: Array<{ name: string; count: number }>
  /** Shards that exist: first octet (IPv4) or first 16 bits in hex (IPv6) */
  v4: string[]
  v6: string[]
}

export interface CloudMatch {
  provider: string
  prefix: string
  /** Prefix length, to order matches from the most specific to the widest */
  bits: number
  region?: string
  service?: string
  cc?: string
}

function load<T>(path: string): Promise<T> {
  return fetch(path).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return r.json() as Promise<T>
  })
}

let metaP: Promise<CloudMeta> | undefined
export function cloudMeta() {
  if (!metaP) {
    metaP = load<CloudMeta>('/cloud/meta.json')
    metaP.catch(() => (metaP = undefined))
  }
  return metaP
}

const shards = new Map<string, Promise<Entry[]>>()
function loadShard(id: string) {
  let p = shards.get(id)
  if (!p) {
    p = load<Entry[]>(`/cloud/${id}.json`)
    p.catch(() => shards.delete(id))
    shards.set(id, p)
  }
  return p
}

function parse(ip: string): { value: bigint; family: Family } | null {
  const v4 = parseV4Strict(ip)
  if (v4 != null) return { value: v4, family: 4 }
  const v6 = parseV6(ip)
  return v6 ? { value: v6.value, family: 6 } : null
}

/** Every published range that contains the address, most specific first; empty when no provider lists it */
export async function lookupCloud(ip: string): Promise<CloudMatch[]> {
  const addr = parse(ip.trim())
  if (!addr) return []
  const { value, family } = addr
  const meta = await cloudMeta()
  const key = family === 4 ? String(value >> 24n) : (value >> 112n).toString(16)
  // 不存在的分片不去请求：Pages 会对未知路径回退到 index.html
  if (!(family === 4 ? meta.v4 : meta.v6).includes(key)) return []
  const out: CloudMatch[] = []
  for (const [cidr, index, region, service, cc] of await loadShard(`${family}/${key}`)) {
    const [net, len] = cidr.split('/')
    const bits = Number(len)
    const start = parse(net)
    if (!start || bits > BITS[family] || networkOf(value, bits, family) !== start.value) continue
    out.push({ provider: meta.providers[index]?.name ?? '?', prefix: cidr, bits, region: region || undefined, service: service || undefined, cc: cc || undefined })
  }
  return out.sort((a, b) => b.bits - a.bits)
}
