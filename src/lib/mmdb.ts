import { Buffer } from 'buffer'
import { registerCityDb } from './mmdb-loaded'

// mmdb-lib 依赖 Node 的 Buffer，浏览器里需要先挂上 polyfill
;(globalThis as unknown as { Buffer: typeof Buffer }).Buffer ??= Buffer

/** 公开的 mmdb 镜像仓库（github.com/ip-database/mmdb），经 jsDelivr 分发 */
const BASE = 'https://cdn.jsdelivr.net/gh/ip-database/mmdb@master/'

export type MmdbName = 'dbip' | 'geolite2'
type Kind = 'city' | 'asn'

/** 每个文件的分片数（jsDelivr 对 GitHub 单文件有大小限制，大库被拆成多段） */
const PARTS: Record<MmdbName, Record<Kind, number>> = {
  dbip: { city: 2, asn: 1 },
  geolite2: { city: 1, asn: 1 },
}

/** 该镜像使用的是扁平结构，而不是 MaxMind 官方的嵌套结构 */
export interface FlatCity {
  city?: string
  country_code?: string
  state1?: string
  state2?: string
  latitude?: number
  longitude?: number
}
export interface AsnRecord {
  autonomous_system_number?: number
  autonomous_system_organization?: string
}

type Reader<T> = { get: (ip: string) => T | null }
const readers = new Map<string, Promise<Reader<unknown>>>()

async function download(url: string[], onProgress?: (bytes: number) => void): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  for (const u of url) {
    const res = await fetch(u)
    if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`)
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      onProgress?.(value.length)
    }
  }
  const stream = new Blob(chunks as BlobPart[]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

function load<T>(name: MmdbName, kind: Kind, family: 4 | 6, onProgress?: (bytes: number) => void): Promise<Reader<T>> {
  const key = `${name}-${kind}-${family}`
  let p = readers.get(key)
  if (!p) {
    const file = `${BASE}${name}-${kind}-ipv${family}.mmdb.gz`
    const n = PARTS[name][kind]
    const urls = n === 1 ? [file] : Array.from({ length: n }, (_, i) => `${file}.part-${String(i).padStart(3, '0')}`)
    p = (async () => {
      const [{ Reader }, bytes] = await Promise.all([import('mmdb-lib'), download(urls, onProgress)])
      const reader = new Reader(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)) as unknown as Reader<unknown>
      // lets the MTR route map reuse the database instead of asking an online provider
      if (kind === 'city') registerCityDb(name, family, reader as Reader<FlatCity>)
      return reader
    })()
    p.catch(() => readers.delete(key))
    readers.set(key, p)
  }
  return p as Promise<Reader<T>>
}

export async function lookupMmdb(name: MmdbName, ip: string, family: 4 | 6, onProgress?: (bytes: number) => void) {
  const [city, asn] = await Promise.all([load<FlatCity>(name, 'city', family, onProgress), load<AsnRecord>(name, 'asn', family, onProgress)])
  return { city: city.get(ip), asn: asn.get(ip) }
}
