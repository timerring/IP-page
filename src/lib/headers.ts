import { runGlobalping, type HttpInfo, type HttpMethod, type Location, type Quota, type Row } from './latency'

/**
 * Response header check. The request is made by a Globalping probe, not by this site and not by
 * the visitor's browser (which may not read another site's headers), and redirects are followed
 * one measurement at a time from that same probe.
 */

export const MAX_HOPS = 8

export type Header = [name: string, value: string]

export function parseHeaders(raw: string | undefined): Header[] {
  if (!raw) return []
  const out: Header[] = []
  for (const line of raw.split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i <= 0) continue
    out.push([line.slice(0, i).trim(), line.slice(i + 1).trim()])
  }
  return out
}

/** Every value of a header, names compared case-insensitively */
export function valuesOf(headers: Header[], name: string): string[] {
  const n = name.toLowerCase()
  return headers.filter(([k]) => k.toLowerCase() === n).map(([, v]) => v)
}
const first = (headers: Header[], name: string) => valuesOf(headers, name)[0]

// ---------- the request chain ----------

export interface Target {
  scheme: 'http' | 'https'
  host: string
  port?: number
  path: string
  query: string
}

/** A URL as typed: the scheme defaults to https */
export function parseTarget(input: string): Target | null {
  const s = input.trim()
  if (!s || /\s/.test(s)) return null
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
    if (!host || !/[.:]/.test(host)) return null
    return { scheme: u.protocol === 'http:' ? 'http' : 'https', host, port: u.port ? Number(u.port) : undefined, path: u.pathname || '/', query: u.search.slice(1) }
  } catch {
    return null
  }
}

export function formatTarget(t: Target): string {
  const host = t.host.includes(':') ? `[${t.host}]` : t.host
  return `${t.scheme}://${host}${t.port ? `:${t.port}` : ''}${t.path}${t.query ? `?${t.query}` : ''}`
}

export interface Step {
  url: string
  status: 'pending' | 'ok' | 'failed'
  error?: string
  address?: string
  /** total request time, ms */
  time?: number
  http?: HttpInfo
  headers: Header[]
  /** where a 3xx response points, resolved against this step's URL */
  next?: string
}

/** Why the chain ended where it did; undefined while running or when it ended on a final response */
export type Stop = 'loop' | 'tooMany' | 'badLocation'

export interface Trace {
  steps: Step[]
  probe?: Pick<Row, 'cc' | 'city' | 'asn' | 'network'>
  stop?: Stop
  done: boolean
}

export interface TraceOptions {
  target: Target
  method: HttpMethod
  location: Location
  token?: string
  signal: AbortSignal
  onUpdate: (t: Trace) => void
  onQuota: (q: Quota) => void
}

const isRedirect = (code: number | undefined) => code != null && code >= 300 && code < 400

export async function trace(o: TraceOptions): Promise<void> {
  const steps: Step[] = []
  let probe: Trace['probe']
  let stop: Stop | undefined
  const emit = (done: boolean) => o.onUpdate({ steps: steps.map((s) => ({ ...s })), probe, stop, done })

  let target: Target | null = o.target
  let reuse: string | undefined
  const seen = new Set<string>()

  while (target) {
    const url = formatTarget(target)
    if (seen.has(url)) {
      stop = 'loop'
      break
    }
    if (steps.length >= MAX_HOPS) {
      stop = 'tooMany'
      break
    }
    seen.add(url)
    const step: Step = { url, status: 'pending', headers: [] }
    steps.push(step)
    emit(false)

    const id = await runGlobalping({
      mode: 'http',
      target: target.host,
      proto: 'icmp',
      port: 0,
      http: { method: o.method, protocol: target.scheme === 'http' ? 'HTTP' : 'HTTPS', port: target.port, path: target.path, query: target.query },
      // every hop after the first goes out from the probe that made the first request
      locations: reuse ?? [{ ...o.location, limit: 1 }],
      token: o.token,
      signal: o.signal,
      onQuota: o.onQuota,
      onRows: (rows) => {
        const r = rows[0]
        if (!r) return
        probe ??= { cc: r.cc, city: r.city, asn: r.asn, network: r.network }
        step.status = r.status
        step.error = r.error
        step.address = r.address
        step.time = r.avg
        step.http = r.http
        step.headers = parseHeaders(r.http?.headers)
        emit(false)
      },
    })
    reuse ??= id
    if (step.status === 'pending') {
      step.status = 'failed'
      step.error = 'timeout'
    }

    target = null
    if (step.status === 'ok' && isRedirect(step.http?.code)) {
      const loc = first(step.headers, 'location')
      if (loc) {
        try {
          const abs = new URL(loc, url)
          abs.hash = ''
          step.next = abs.href
          target = parseTarget(abs.href)
          if (!target) stop = 'badLocation'
        } catch {
          stop = 'badLocation'
        }
      }
    }
  }
  emit(true)
}

// ---------- security headers ----------

export type CheckId = 'hsts' | 'csp' | 'frame' | 'nosniff' | 'referrer' | 'permissions' | 'cookies' | 'leaks'
/** `optional`: absent, but only a recommendation; `na`: does not apply to this response */
export type CheckState = 'good' | 'warn' | 'missing' | 'optional' | 'na'

export interface Check {
  id: CheckId
  /** the header(s) the check is about, as shown in the table */
  header: string
  state: CheckState
  /** the value found, if any */
  value?: string
  /** a more specific remark than the state alone */
  note?: 'hstsShort' | 'hstsHttp' | 'cspReportOnly' | 'cspUnsafe' | 'frameCsp' | 'referrerUnsafe' | 'cookieFlags' | 'leakFound'
  /** names for `cookieFlags`, header names for `leakFound` */
  items?: string[]
}

/** Checks that count toward the score: the ones every HTML page is expected to send */
export const CORE: CheckId[] = ['hsts', 'csp', 'frame', 'nosniff', 'referrer']

const HSTS_MIN_AGE = 180 * 86400

function directive(csp: string, name: string): string | undefined {
  for (const part of csp.split(';')) {
    const p = part.trim()
    if (p.toLowerCase() === name || p.toLowerCase().startsWith(`${name} `)) return p.slice(name.length).trim()
  }
  return undefined
}

export function audit(headers: Header[], scheme: 'http' | 'https'): Check[] {
  const out: Check[] = []

  const hsts = first(headers, 'strict-transport-security')
  if (scheme === 'http') out.push({ id: 'hsts', header: 'Strict-Transport-Security', state: 'na', note: 'hstsHttp' })
  else if (!hsts) out.push({ id: 'hsts', header: 'Strict-Transport-Security', state: 'missing' })
  else {
    const age = Number(/max-age\s*=\s*"?(\d+)/i.exec(hsts)?.[1] ?? 0)
    out.push({ id: 'hsts', header: 'Strict-Transport-Security', value: hsts, ...(age >= HSTS_MIN_AGE ? { state: 'good' } : { state: 'warn', note: 'hstsShort' }) })
  }

  const csp = valuesOf(headers, 'content-security-policy').join('; ')
  const cspRo = first(headers, 'content-security-policy-report-only')
  if (csp) {
    const script = directive(csp, 'script-src') ?? directive(csp, 'default-src')
    // 'unsafe-inline' is ignored by browsers once a nonce or hash is present
    const unsafe = !!script && /'unsafe-inline'|'unsafe-eval'/i.test(script) && !/'nonce-|'sha(256|384|512)-|'strict-dynamic'/i.test(script)
    out.push({ id: 'csp', header: 'Content-Security-Policy', value: csp, ...(unsafe ? { state: 'warn', note: 'cspUnsafe' } : { state: 'good' }) })
  } else if (cspRo) out.push({ id: 'csp', header: 'Content-Security-Policy', value: cspRo, state: 'warn', note: 'cspReportOnly' })
  else out.push({ id: 'csp', header: 'Content-Security-Policy', state: 'missing' })

  const xfo = first(headers, 'x-frame-options')
  const ancestors = csp ? directive(csp, 'frame-ancestors') : undefined
  if (xfo && /^(deny|sameorigin)/i.test(xfo)) out.push({ id: 'frame', header: 'X-Frame-Options', value: xfo, state: 'good' })
  else if (ancestors != null) out.push({ id: 'frame', header: 'X-Frame-Options', value: `frame-ancestors ${ancestors}`, state: 'good', note: 'frameCsp' })
  else out.push({ id: 'frame', header: 'X-Frame-Options', state: 'missing', value: xfo })

  const xcto = first(headers, 'x-content-type-options')
  out.push({ id: 'nosniff', header: 'X-Content-Type-Options', value: xcto, state: xcto && /nosniff/i.test(xcto) ? 'good' : 'missing' })

  const ref = valuesOf(headers, 'referrer-policy').join(', ')
  if (!ref) out.push({ id: 'referrer', header: 'Referrer-Policy', state: 'missing' })
  else {
    // browsers use the last policy in the list that they understand
    const last = ref.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).pop()
    out.push({ id: 'referrer', header: 'Referrer-Policy', value: ref, ...(last === 'unsafe-url' ? { state: 'warn', note: 'referrerUnsafe' } : { state: 'good' }) })
  }

  const perm = first(headers, 'permissions-policy')
  out.push({ id: 'permissions', header: 'Permissions-Policy', value: perm, state: perm ? 'good' : 'optional' })

  const cookies = valuesOf(headers, 'set-cookie')
  if (cookies.length) {
    const weak = cookies
      .filter((c) => {
        const attrs = c.split(';').slice(1).map((a) => a.trim().toLowerCase())
        const has = (n: string) => attrs.some((a) => a === n || a.startsWith(`${n}=`))
        return !(has('httponly') && has('samesite') && (scheme === 'http' || has('secure')))
      })
      .map((c) => c.split('=')[0].trim())
    out.push({ id: 'cookies', header: 'Set-Cookie', ...(weak.length ? { state: 'warn', note: 'cookieFlags', items: [...new Set(weak)] } : { state: 'good' }) })
  }

  const leaks: string[] = []
  const server = first(headers, 'server')
  if (server && /\d+\.\d+/.test(server)) leaks.push(`Server: ${server}`)
  for (const h of ['x-powered-by', 'x-aspnet-version', 'x-aspnetmvc-version', 'x-generator']) {
    const v = first(headers, h)
    if (v) leaks.push(`${headers.find(([k]) => k.toLowerCase() === h)![0]}: ${v}`)
  }
  if (leaks.length) out.push({ id: 'leaks', header: 'Server / X-Powered-By', state: 'warn', note: 'leakFound', items: leaks })

  return out
}

// ---------- what served it ----------

export interface Tech {
  cdn: Array<{ name: string; evidence: string }>
  server?: string
  poweredBy?: string
  /** cache verdict as the CDN reports it, with the header it came from */
  cache?: { value: string; header: string }
  cacheControl?: string
  age?: string
  encoding?: string
  /** an Alt-Svc header that advertises HTTP/3 */
  h3?: string
}

type Rule = [name: string, test: (h: (n: string) => string | undefined) => string | undefined]
const has = (n: string) => (h: (n: string) => string | undefined) => (h(n) != null ? n : undefined)
const serverIs = (re: RegExp) => (h: (n: string) => string | undefined) => (re.test(h('server') ?? '') ? `server: ${h('server')}` : undefined)
const anyOf =
  (...tests: Array<Rule[1]>): Rule[1] =>
  (h) => {
    for (const t of tests) {
      const e = t(h)
      if (e) return e
    }
    return undefined
  }

/** CDNs and hosting platforms that mark their responses with a header of their own */
const CDN_RULES: Rule[] = [
  ['Cloudflare', anyOf(has('cf-ray'), serverIs(/^cloudflare/i))],
  ['Amazon CloudFront', anyOf(has('x-amz-cf-id'), (h) => (/cloudfront/i.test(h('via') ?? '') ? `via: ${h('via')}` : undefined))],
  ['Fastly', anyOf(has('x-fastly-request-id'), (h) => (/^cache-/i.test(h('x-served-by') ?? '') ? `x-served-by: ${h('x-served-by')}` : undefined))],
  ['Akamai', anyOf(serverIs(/akamai/i), has('x-akamai-transformed'), has('akamai-grn'), has('x-akamai-request-id'))],
  ['Vercel', anyOf(has('x-vercel-id'), serverIs(/^vercel/i))],
  ['Netlify', anyOf(has('x-nf-request-id'), serverIs(/^netlify/i))],
  ['GitHub Pages', anyOf(has('x-github-request-id'), serverIs(/^github\.com/i))],
  ['Azure Front Door', anyOf(has('x-azure-ref'), has('x-fd-int-roxy-purgeid'))],
  ['Google', anyOf(serverIs(/^(gws|gse|esf|google frontend|gfe)/i), (h) => (/google/i.test(h('via') ?? '') ? `via: ${h('via')}` : undefined))],
  ['Alibaba Cloud CDN', anyOf(has('eagleid'), has('x-swift-savetime'), has('ali-swift-global-savetime'))],
  ['Tencent EdgeOne', anyOf(has('eo-log-uuid'), has('eo-cache-status'), serverIs(/tencent-eo|edgeone/i))],
  ['Tencent Cloud CDN', anyOf(has('x-nws-log-uuid'), has('x-cache-lookup'))],
  ['Baidu Cloud CDN', anyOf(has('x-bce-request-id'), serverIs(/^yunjiasu/i))],
  ['Baidu', serverIs(/^bfe/i)],
  ['BunnyCDN', anyOf(has('cdn-pullzone'), serverIs(/^bunnycdn/i))],
  ['KeyCDN', serverIs(/^keycdn/i)],
  ['Fly.io', anyOf(has('fly-request-id'), serverIs(/^fly\//i))],
  ['Render', has('rndr-id')],
  ['Sucuri', anyOf(has('x-sucuri-id'), serverIs(/^sucuri/i))],
  ['Imperva', anyOf(has('x-iinfo'), (h) => (/incapsula/i.test(h('x-cdn') ?? '') ? `x-cdn: ${h('x-cdn')}` : undefined))],
]

const CACHE_HEADERS = ['cf-cache-status', 'x-vercel-cache', 'eo-cache-status', 'x-cache', 'cache-status', 'x-cache-status', 'cdn-cache', 'x-cache-lookup']

export function detect(headers: Header[]): Tech {
  const h = (n: string) => first(headers, n)
  const cdn: Tech['cdn'] = []
  for (const [name, test] of CDN_RULES) {
    const evidence = test(h)
    if (evidence) cdn.push({ name, evidence })
  }
  const cacheHeader = CACHE_HEADERS.find((n) => h(n))
  const alt = h('alt-svc')
  return {
    cdn,
    server: h('server'),
    poweredBy: h('x-powered-by'),
    cache: cacheHeader ? { value: h(cacheHeader)!, header: cacheHeader } : undefined,
    cacheControl: h('cache-control'),
    age: h('age'),
    encoding: h('content-encoding'),
    h3: alt && /\bh3(-\d+)?=/i.test(alt) ? alt : undefined,
  }
}
