/**
 * GET /api/whois?q=<domain | IP | CIDR | AS number>
 *
 * 1. Find the authoritative RDAP server from the IANA bootstrap registry and query it.
 * 2. Domains whose TLD has no RDAP service (many ccTLDs: .cn, .de, .io, .jp …) fall back to
 *    classic WHOIS over TCP port 43: whois.iana.org names the TLD's WHOIS server, then we ask it.
 * Results are cached at the edge for an hour.
 */
import { connect } from 'cloudflare:sockets'

type Kind = 'domain' | 'ip' | 'autnum'

interface Bootstrap {
  services: Array<[string[], string[]]>
}

const json = (data: unknown, status = 200, maxAge = 0) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
      'access-control-allow-origin': '*',
    },
  })

// ---------- input classification ----------

function parseV4(s: string): bigint | null {
  const p = s.split('.')
  if (p.length !== 4 || !p.every((x) => /^\d{1,3}$/.test(x) && Number(x) <= 255)) return null
  return p.reduce((a, x) => (a << 8n) | BigInt(x), 0n)
}

function parseV6(s: string): bigint | null {
  if (!s.includes(':')) return null
  let host: string
  try {
    host = new URL(`http://[${s}]/`).hostname.slice(1, -1) // normalized, embedded IPv4 converted to hex
  } catch {
    return null
  }
  const [head, tail = ''] = host.split('::')
  const h = head ? head.split(':') : []
  const t = tail ? tail.split(':') : []
  const groups = host.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h
  if (groups.length !== 8) return null
  return groups.reduce((a, g) => (a << 16n) | BigInt(`0x${g}`), 0n)
}

interface Query {
  kind: Kind
  /** value used in the RDAP path */
  key: string
  /** for IP bootstrap matching */
  ip?: { family: 4 | 6; value: bigint }
  asn?: number
}

function classify(raw: string): Query | null {
  let s = raw.trim()
  if (!s) return null
  const as = s.match(/^(?:as)?(\d{1,10})$/i)
  if (as && (/^as/i.test(s) || !s.includes('.'))) {
    const n = Number(as[1])
    if (n > 4294967295) return null
    return { kind: 'autnum', key: String(n), asn: n }
  }
  const [addr, len] = s.split('/')
  const v4 = parseV4(addr)
  const v6 = v4 == null ? parseV6(addr) : null
  if (v4 != null || v6 != null) {
    const family = v4 != null ? 4 : 6
    if (len != null && !(/^\d{1,3}$/.test(len) && Number(len) <= (family === 4 ? 32 : 128))) return null
    return { kind: 'ip', key: len != null ? `${addr}/${len}` : addr, ip: { family, value: (v4 ?? v6)! } }
  }
  // domain: accept URLs and IDNs, normalize to lowercase punycode
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0]
  try {
    const host = new URL(`http://${s}/`).hostname.replace(/\.$/, '')
    if (!host.includes('.') || !/^[a-z0-9.-]+$/.test(host)) return null
    return { kind: 'domain', key: host }
  } catch {
    return null
  }
}

// ---------- RDAP ----------

async function bootstrap(name: 'dns' | 'ipv4' | 'ipv6' | 'asn'): Promise<Bootstrap> {
  const res = await fetch(`https://data.iana.org/rdap/${name}.json`, { cf: { cacheTtl: 86400, cacheEverything: true } })
  if (!res.ok) throw new Error(`bootstrap HTTP ${res.status}`)
  return res.json()
}

const pickBase = (urls: string[]) => {
  const u = urls.find((x) => x.startsWith('https://')) ?? urls[0]
  return u.endsWith('/') ? u : `${u}/`
}

function cidrContains(cidr: string, family: 4 | 6, v: bigint): boolean {
  const [a, l] = cidr.split('/')
  const net = family === 4 ? parseV4(a) : parseV6(a)
  if (net == null) return false
  const bits = family === 4 ? 32 : 128
  const shift = BigInt(bits - Number(l))
  return net >> shift === v >> shift
}

async function rdapBase(q: Query, domain?: string): Promise<string | null> {
  if (q.kind === 'domain') {
    const labels = domain!.split('.')
    const b = await bootstrap('dns')
    // longest matching suffix ("co.uk"-style entries are rare but allowed)
    for (let i = 0; i < labels.length; i++) {
      const suffix = labels.slice(i).join('.')
      const svc = b.services.find(([tlds]) => tlds.includes(suffix))
      if (svc) return pickBase(svc[1])
    }
    return null
  }
  if (q.kind === 'ip') {
    const b = await bootstrap(q.ip!.family === 4 ? 'ipv4' : 'ipv6')
    const svc = b.services.find(([cidrs]) => cidrs.some((c) => cidrContains(c, q.ip!.family, q.ip!.value)))
    return svc ? pickBase(svc[1]) : null
  }
  const b = await bootstrap('asn')
  const svc = b.services.find(([ranges]) =>
    ranges.some((r) => {
      const [lo, hi = lo] = r.split('-').map(Number)
      return q.asn! >= lo && q.asn! <= hi
    }),
  )
  return svc ? pickBase(svc[1]) : null
}

async function rdapGet(url: string): Promise<{ status: number; data?: unknown; url?: string }> {
  // RIRs answer with a redirect when a block was transferred to another registry; fetch follows it.
  const res = await fetch(url, { headers: { accept: 'application/rdap+json, application/json' }, signal: AbortSignal.timeout(12000) })
  if (res.status === 404) return { status: 404 }
  if (!res.ok) throw new Error(`RDAP HTTP ${res.status}`)
  return { status: 200, data: await res.json(), url: res.url || url }
}

// ---------- WHOIS (port 43) ----------

async function whois43(server: string, query: string, timeoutMs = 10000): Promise<string> {
  const socket = connect({ hostname: server, port: 43 })
  const timer = setTimeout(() => socket.close().catch(() => {}), timeoutMs)
  try {
    const w = socket.writable.getWriter()
    await w.write(new TextEncoder().encode(`${query}\r\n`))
    w.releaseLock()
    const reader = socket.readable.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.length
      if (size > 256 * 1024) break
    }
    const buf = new Uint8Array(size)
    let off = 0
    for (const c of chunks) {
      buf.set(c.subarray(0, Math.min(c.length, size - off)), off)
      off += c.length
    }
    return new TextDecoder('utf-8').decode(buf)
  } finally {
    clearTimeout(timer)
    socket.close().catch(() => {})
  }
}

const NOT_FOUND =
  /^\s*[%#]?\s*(no match|not found|no entries found|no data found|no object found|nothing found|domain not found|no matching record|the queried object does not exist|invalid parameter|invalid query)|^\s*status:\s*(free|available)/im

async function whoisServerFor(tld: string): Promise<string | null> {
  const cache = caches.default
  const key = new Request(`https://whois-server.cache/${tld}`)
  const hit = await cache.match(key)
  if (hit) return (await hit.text()) || null
  const text = await whois43('whois.iana.org', tld)
  const server = text.match(/^\s*whois:\s*(\S+)/im)?.[1] ?? ''
  await cache.put(key, new Response(server, { headers: { 'cache-control': 'max-age=86400' } }))
  return server || null
}

// ---------- handler ----------

export const onRequestGet: PagesFunction = async ({ request, waitUntil }) => {
  const url = new URL(request.url)
  const q = classify(url.searchParams.get('q') ?? '')
  if (!q) return json({ error: 'invalid' }, 400)

  const cacheKey = new Request(`${url.origin}/api/whois?q=${encodeURIComponent(`${q.kind}:${q.key}`)}`)
  const cached = await caches.default.match(cacheKey)
  if (cached) return cached

  const done = (body: Record<string, unknown>) => {
    const res = json({ query: q.key, type: q.kind, ...body }, 200, 3600)
    waitUntil(caches.default.put(cacheKey, res.clone()))
    return res
  }

  try {
    // Users often type a subdomain (www.example.com); walk up until the registry knows the name.
    const candidates =
      q.kind === 'domain'
        ? q.key
            .split('.')
            .map((_, i, a) => a.slice(i).join('.'))
            .filter((d) => d.includes('.'))
        : [q.key]

    const base = await rdapBase(q, candidates[candidates.length - 1])
    if (base) {
      const path = q.kind === 'domain' ? 'domain' : q.kind === 'ip' ? 'ip' : 'autnum'
      for (const c of candidates) {
        const r = await rdapGet(`${base}${path}/${c}`)
        if (r.status === 200) return done({ query: c, source: 'rdap', server: new URL(r.url!).host, url: r.url, rdap: r.data })
      }
      return json({ error: 'notFound', query: q.key, type: q.kind }, 404)
    }

    if (q.kind !== 'domain') return json({ error: 'unsupported', query: q.key, type: q.kind }, 404)

    const tld = q.key.split('.').pop()!
    const server = await whoisServerFor(tld)
    if (!server) return json({ error: 'unsupported', query: q.key, type: q.kind }, 404)
    for (const c of candidates) {
      const text = await whois43(server, c)
      if (text.trim() && !NOT_FOUND.test(text)) return done({ query: c, source: 'whois', server, text })
    }
    return json({ error: 'notFound', query: q.key, type: q.kind }, 404)
  } catch (e) {
    return json({ error: 'upstream', message: e instanceof Error ? e.message : String(e) }, 502)
  }
}
