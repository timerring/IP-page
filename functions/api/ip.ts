/**
 * GET /api/ip —— 以纯文本返回访客 IP（一行），方便在终端里用 curl / wget 查询：
 *   curl https://<host>/api/ip       默认出口
 *   curl -4 https://<host>/api/ip    仅 IPv4
 *   curl -6 https://<host>/api/ip    仅 IPv6
 * 需要地理信息时用 /api/geo（JSON）。
 */
export const onRequestGet: PagesFunction = ({ request }) =>
  new Response(`${request.headers.get('cf-connecting-ip') ?? ''}\n`, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    },
  })
