/**
 * Where a website is blocked, from OONI's open measurement data (via this site's /api/censorship).
 *
 * OONI stores measurements per exact hostname, so `example.com` and `www.example.com` are
 * queried one after the other and merged. Its database gives up after about 10 seconds, which
 * popular sites hit on a 30-day window, so the window shrinks (30 → 14 → 7 days) until the
 * queries go through. Queries run one at a time: parallel ones slow each other into timeouts.
 */

export type Tier = 'confirmed' | 'likely' | 'signs' | 'ok'
export const METHODS = ['dns', 'tcp_ip', 'http-failure', 'http-diff'] as const
export type Method = (typeof METHODS)[number]

export interface Row {
  cc: string
  type: string
  measurements: number
  ok: number
  anomaly: number
  confirmed: number
  failure: number
}

export interface Country {
  cc: string
  measurements: number
  ok: number
  anomaly: number
  confirmed: number
  failure: number
  /** Anomalous + confirmed measurements per blocking method */
  methods: Partial<Record<Method, number>>
  /** (anomaly + confirmed) / measurements, 0..1 */
  share: number
  tier: Tier
}

export interface Result {
  domain: string
  /** Hostnames whose data made it into the result */
  hosts: string[]
  days: number
  since: string
  until: string
  /** One of the hostnames could not be queried even on the smallest window */
  partial: boolean
  countries: Country[]
}

export interface Progress {
  host: string
  days: number
}

export const WINDOWS = [30, 14, 7] as const

/**
 * Tiers, calibrated by MyIP against sites with well-known blocks:
 *   confirmed  OONI recognised a block page. Only exists where censors serve identifiable ones.
 *   likely     Most measurements are anomalous. Countries that block by DNS poisoning or
 *              connection resets never produce "confirmed", so this is the main signal there.
 *   signs      A moderate share is anomalous: intermittent interference, or noise. Needs a
 *              larger sample, because a few odd probes easily reach 20%.
 *   ok         Everything else, including countries with too few measurements to judge.
 */
const MIN_SAMPLES = 5
const SIGNS_MIN_SAMPLES = 30
const CONFIRMED_RATIO = 0.05
const LIKELY_RATIO = 0.5
const SIGNS_RATIO = 0.2
const TIER_ORDER: Record<Tier, number> = { confirmed: 0, likely: 1, signs: 2, ok: 3 }

function tierOf(c: Pick<Country, 'measurements' | 'confirmed' | 'share'>): Tier {
  if (c.measurements < MIN_SAMPLES) return 'ok'
  if (c.confirmed / c.measurements >= CONFIRMED_RATIO) return 'confirmed'
  if (c.share >= LIKELY_RATIO) return 'likely'
  if (c.measurements >= SIGNS_MIN_SAMPLES && c.share >= SIGNS_RATIO) return 'signs'
  return 'ok'
}

/** Merge raw rows (any number of hostnames) into one entry per country, worst first. */
export function classify(rows: Row[]): Country[] {
  const by = new Map<string, Country>()
  for (const r of rows) {
    let c = by.get(r.cc)
    if (!c) {
      c = { cc: r.cc, measurements: 0, ok: 0, anomaly: 0, confirmed: 0, failure: 0, methods: {}, share: 0, tier: 'ok' }
      by.set(r.cc, c)
    }
    c.measurements += r.measurements
    c.ok += r.ok
    c.anomaly += r.anomaly
    c.confirmed += r.confirmed
    c.failure += r.failure
    if ((METHODS as readonly string[]).includes(r.type)) {
      const hits = r.anomaly + r.confirmed
      if (hits > 0) c.methods[r.type as Method] = (c.methods[r.type as Method] ?? 0) + hits
    }
  }
  const list = [...by.values()].filter((c) => c.measurements > 0)
  for (const c of list) {
    c.share = (c.anomaly + c.confirmed) / c.measurements
    c.tier = tierOf(c)
  }
  return list.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || b.share - a.share || b.measurements - a.measurements)
}

const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/

/** Accepts a URL or a bare domain; returns the lowercase (punycode) hostname, or null. */
export function parseHost(input: string): string | null {
  const s = input.trim()
  if (!s) return null
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `http://${s}`).hostname.toLowerCase().replace(/\.$/, '')
    return HOST_RE.test(host) ? host : null
  } catch {
    return null
  }
}

/**
 * Hostnames to query for one input. Most sites are measured under their `www.` name, so it goes
 * first; it is left out for deeper subdomains (`a.b.example.com`), where it would never exist.
 */
export function variants(host: string): { domain: string; hosts: string[] } {
  const typedWww = host.startsWith('www.')
  const domain = typedWww ? host.slice(4) : host
  return { domain, hosts: typedWww || domain.split('.').length <= 3 ? [`www.${domain}`, domain] : [domain] }
}

class UpstreamError extends Error {}

interface Answer {
  since: string
  until: string
  rows: Row[]
}

async function fetchHost(host: string, days: number, signal: AbortSignal): Promise<Answer> {
  const res = await fetch(`/api/censorship?host=${encodeURIComponent(host)}&days=${days}`, { signal })
  if (res.status === 502) throw new UpstreamError(`OONI did not answer for ${host}`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const body = (await res.json()) as Answer
  if (!Array.isArray(body?.rows)) throw new Error('Unexpected response')
  return body
}

export async function lookup(host: string, signal: AbortSignal, onProgress?: (p: Progress) => void): Promise<Result> {
  const { domain, hosts } = variants(host)
  let lastError: Error = new UpstreamError('OONI did not answer')

  for (const days of WINDOWS) {
    const smallest = days === WINDOWS[WINDOWS.length - 1]
    const answers: Array<Answer & { host: string }> = []
    let failed = false
    for (const h of hosts) {
      onProgress?.({ host: h, days })
      try {
        answers.push({ host: h, ...(await fetchHost(h, days, signal)) })
      } catch (e) {
        if (!(e instanceof UpstreamError)) throw e
        lastError = e
        failed = true
        // A smaller window is still to come: move on to it rather than spend time on the other hostname.
        if (!smallest) break
      }
    }
    if (failed && !smallest) continue
    if (answers.length === 0) break
    return {
      domain,
      hosts: answers.map((a) => a.host),
      days,
      since: answers[0].since,
      until: answers[0].until,
      partial: failed,
      countries: classify(answers.flatMap((a) => a.rows)),
    }
  }
  throw lastError
}
