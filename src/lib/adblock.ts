import { blockedByClient, fetchWithTimeout, fetchJson } from './net'

export type Category = 'ads' | 'analytics' | 'social' | 'errors' | 'telemetry'

export interface Target {
  name: string
  url: string
}

/**
 * Well-known ad / tracking endpoints. Real script paths are used where possible so that
 * path-based filter rules (EasyList, uBlock Origin) match, not just domain rules.
 * Every URL was checked to resolve and answer over HTTPS from an unfiltered network.
 */
export const TARGETS: Record<Category, Target[]> = {
  ads: [
    { name: 'Google AdSense', url: 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js' },
    { name: 'Google Ad Manager', url: 'https://securepubads.g.doubleclick.net/tag/js/gpt.js' },
    { name: 'DoubleClick', url: 'https://static.doubleclick.net/instream/ad_status.js' },
    { name: 'Google Ad Services', url: 'https://adservice.google.com/adsid/integrator.js' },
    { name: 'Amazon Ads', url: 'https://c.amazon-adsystem.com/aax2/apstag.js' },
    { name: 'Criteo', url: 'https://static.criteo.net/js/ld/publishertag.js' },
    { name: 'Taboola', url: 'https://cdn.taboola.com/' },
    { name: 'Outbrain', url: 'https://widgets.outbrain.com/outbrain.js' },
    { name: 'PubMatic', url: 'https://ads.pubmatic.com/' },
    { name: 'Xandr (AppNexus)', url: 'https://ib.adnxs.com/' },
    { name: 'Media.net', url: 'https://contextual.media.net/dmedianet.js' },
    { name: 'Yahoo Ads', url: 'https://ads.yahoo.com/' },
    { name: 'Yandex Ads', url: 'https://an.yandex.ru/' },
    { name: 'Baidu Union', url: 'https://pos.baidu.com/' },
    { name: 'Baidu Union JS', url: 'https://cpro.baidustatic.com/cpro/ui/c.js' },
    { name: 'Tencent Ads', url: 'https://pgdt.gtimg.cn/' },
  ],
  analytics: [
    { name: 'Google Analytics', url: 'https://www.google-analytics.com/analytics.js' },
    { name: 'Google Tag Manager', url: 'https://www.googletagmanager.com/gtm.js' },
    { name: 'Hotjar', url: 'https://static.hotjar.com/' },
    { name: 'Microsoft Clarity', url: 'https://www.clarity.ms/tag/x' },
    { name: 'Mixpanel', url: 'https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js' },
    { name: 'Amplitude', url: 'https://cdn.amplitude.com/libs/analytics-browser-2.0.0-min.js.gz' },
    { name: 'Segment', url: 'https://cdn.segment.com/' },
    { name: 'Heap', url: 'https://cdn.heapanalytics.com/js/heap-1.js' },
    { name: 'Plausible', url: 'https://plausible.io/js/script.js' },
    { name: 'Cloudflare Web Analytics', url: 'https://static.cloudflareinsights.com/beacon.min.js' },
    { name: 'Yandex Metrica', url: 'https://mc.yandex.ru/metrika/tag.js' },
    { name: 'Baidu Tongji', url: 'https://hm.baidu.com/hm.js' },
    { name: 'CNZZ (Umeng)', url: 'https://s4.cnzz.com/' },
    { name: '51.LA', url: 'https://sdk.51.la/js-sdk-pro.min.js' },
  ],
  social: [
    { name: 'Facebook Pixel', url: 'https://connect.facebook.net/en_US/fbevents.js' },
    { name: 'X (Twitter) Pixel', url: 'https://static.ads-twitter.com/uwt.js' },
    { name: 'LinkedIn Insight', url: 'https://snap.licdn.com/li.lms-analytics/insight.min.js' },
    { name: 'LinkedIn Ads', url: 'https://px.ads.linkedin.com/' },
    { name: 'TikTok Pixel', url: 'https://analytics.tiktok.com/i18n/pixel/events.js' },
    { name: 'Pinterest Tag', url: 'https://s.pinimg.com/ct/core.js' },
    { name: 'Snap Pixel', url: 'https://sc-static.net/scevent.min.js' },
    { name: 'Reddit Pixel', url: 'https://www.redditstatic.com/ads/pixel.js' },
  ],
  errors: [
    { name: 'Sentry SDK', url: 'https://browser.sentry-cdn.com/7.0.0/bundle.min.js' },
    { name: 'Sentry Ingest', url: 'https://o0.ingest.sentry.io/' },
    { name: 'Bugsnag', url: 'https://sessions.bugsnag.com/' },
    { name: 'New Relic', url: 'https://js-agent.newrelic.com/' },
    { name: 'Datadog RUM', url: 'https://www.datadoghq-browser-agent.com/us1/v5/datadog-rum.js' },
    { name: 'Datadog Intake', url: 'https://browser-intake-datadoghq.com/' },
    { name: 'LogRocket', url: 'https://cdn.logrocket.io/LogRocket.min.js' },
    { name: 'LogRocket Ingest', url: 'https://cdn.lr-ingest.io/' },
  ],
  telemetry: [
    { name: 'Xiaomi', url: 'https://tracking.miui.com/' },
    { name: 'Xiaomi Stats', url: 'https://data.mistat.xiaomi.com/' },
    { name: 'Xiaomi Ads', url: 'https://api.ad.xiaomi.com/' },
    { name: 'Xiaomi Ads Config', url: 'https://sdkconfig.ad.xiaomi.com/' },
    { name: 'Huawei Metrics', url: 'https://metrics.data.hicloud.com/' },
    { name: 'Huawei Logs', url: 'https://logservice.hicloud.com/' },
    { name: 'OPPO Ads', url: 'https://adsfs.oppomobile.com/' },
    { name: 'realme IoT Logs', url: 'https://iot-logser.realme.com/' },
    { name: 'Samsung Ads', url: 'https://config.samsungads.com/' },
    { name: 'Samsung Analytics', url: 'https://samsung-com.112.2o7.net/' },
    { name: 'Apple Metrics', url: 'https://metrics.icloud.com/' },
    { name: 'Apple Analytics', url: 'https://notes-analytics-events.apple.com/' },
    { name: 'Windows Telemetry', url: 'https://vortex.data.microsoft.com/' },
  ],
}

export const CATEGORIES = Object.keys(TARGETS) as Category[]

/** Neutral endpoints no filter list blocks; if these fail too, the network itself is the problem */
export const CONTROLS = ['https://cdnjs.cloudflare.com/', 'https://www.wikipedia.org/']

export const TIMEOUT = 8000

export type Verdict =
  | { state: 'allowed'; ms: number }
  | { state: 'blocked'; how: 'instant' | 'network'; ms: number }
  | { state: 'uncertain'; why: 'timeout' | 'nxdomain' | 'unknown' }

interface DohAnswer {
  Status: number
}

/** Resolve via public DoH, bypassing the local resolver: 'ok' resolves, 'nx' does not exist, 'fail' unknown */
async function publicDns(host: string): Promise<'ok' | 'nx' | 'fail'> {
  const opts = { timeout: 5000, headers: { accept: 'application/dns-json' } }
  for (const base of ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve']) {
    try {
      const r = await fetchJson<DohAnswer>(`${base}?name=${encodeURIComponent(host)}&type=A`, opts)
      return r.Status === 0 ? 'ok' : 'nx'
    } catch {
      /* try the next resolver */
    }
  }
  return 'fail'
}

/**
 * Probe one endpoint with an opaque (no-cors) request — any HTTP status counts as reachable.
 * A failure is classified as:
 *  - instant rejection on retry → blocked in the browser (extension, tracking protection, or a 0.0.0.0 DNS sinkhole)
 *  - slower failure while public DNS resolves the host → blocked further down (DNS filter, firewall, network)
 *  - timeout, or the host doesn't exist on public DNS either → uncertain
 */
export async function probe(url: string, signal?: AbortSignal): Promise<Verdict> {
  const t0 = performance.now()
  try {
    await fetchWithTimeout(url, { mode: 'no-cors', timeout: TIMEOUT, referrerPolicy: 'no-referrer', credentials: 'omit', signal })
    return { state: 'allowed', ms: Math.round(performance.now() - t0) }
  } catch (e) {
    if (signal?.aborted) throw e
    const ms = Math.round(performance.now() - t0)
    if (!(e instanceof TypeError)) return { state: 'uncertain', why: 'timeout' }
    if (await blockedByClient(url)) return { state: 'blocked', how: 'instant', ms }
    const dns = await publicDns(new URL(url).hostname)
    if (dns === 'ok') return { state: 'blocked', how: 'network', ms }
    return { state: 'uncertain', why: dns === 'nx' ? 'nxdomain' : 'unknown' }
  }
}

/** Plain reachability check for the control endpoints */
export async function reachable(url: string, signal?: AbortSignal): Promise<boolean> {
  try {
    await fetchWithTimeout(url, { mode: 'no-cors', timeout: TIMEOUT, referrerPolicy: 'no-referrer', credentials: 'omit', signal })
    return true
  } catch {
    return false
  }
}
