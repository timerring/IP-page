/**
 * GET /api/doh?r=<resolver>&name=<domain>&type=<rr type number>
 *
 * Relays a DNS-over-HTTPS query to public resolvers that do not send CORS headers, so the
 * browser cannot ask them directly. The query carries an EDNS Client Subnet option built from
 * the visitor's address (/24 or /56), so geo-aware resolvers answer as if the visitor had asked.
 * The raw DNS wire-format response is returned unchanged.
 */
import { base64url, ecsFor, encodeQuery } from '../../src/lib/dns'

const RESOLVERS: Record<string, string> = {
  adguard: 'https://unfiltered.adguard-dns.com/dns-query',
  nextdns: 'https://dns.nextdns.io/dns-query',
  opendns: 'https://doh.opendns.com/dns-query',
  '360': 'https://doh.360.cn/dns-query',
  twnic: 'https://dns.twnic.tw/dns-query',
}

const err = (message: string, status: number) =>
  new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

export const onRequestGet: PagesFunction = async ({ request }) => {
  const url = new URL(request.url)
  const upstream = RESOLVERS[url.searchParams.get('r') ?? '']
  const name = (url.searchParams.get('name') ?? '').trim().toLowerCase()
  const type = Number(url.searchParams.get('type'))
  if (!upstream) return err('unknown resolver', 400)
  if (!/^[a-z0-9_.-]{1,253}$/.test(name) || !Number.isInteger(type) || type < 1 || type > 65535) return err('invalid query', 400)

  const ip = request.headers.get('cf-connecting-ip') ?? ''
  const query = encodeQuery(name, type, { id: 0, ecs: ecsFor(ip) })
  const t0 = Date.now()
  let res: Response
  try {
    res = await fetch(`${upstream}?dns=${base64url(query)}`, {
      headers: { accept: 'application/dns-message' },
      signal: AbortSignal.timeout(8000),
    })
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e), 504)
  }
  if (!res.ok) return err(`upstream HTTP ${res.status}`, 502)
  return new Response(await res.arrayBuffer(), {
    headers: {
      'content-type': 'application/dns-message',
      'cache-control': 'no-store',
      'x-upstream-ms': String(Date.now() - t0),
    },
  })
}
