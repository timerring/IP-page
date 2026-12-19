/**
 * GET /api/geo —— 返回访客 IP 及 Cloudflare 边缘识别出的地理/网络信息。
 * Cloudflare 会把这些信息附在每个请求的 request.cf 上，无需任何第三方接口。
 */
export const onRequestGet: PagesFunction = ({ request }) => {
  const cf = (request.cf ?? {}) as IncomingRequestCfProperties
  const body = {
    ip: request.headers.get('cf-connecting-ip') ?? '',
    colo: cf.colo,
    country: cf.country,
    region: cf.region,
    city: cf.city,
    asn: cf.asn,
    asOrganization: cf.asOrganization,
    timezone: cf.timezone,
    httpProtocol: cf.httpProtocol,
    tlsVersion: cf.tlsVersion,
  }
  return new Response(JSON.stringify(body), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    },
  })
}
