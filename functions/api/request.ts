/**
 * GET /api/request —— 把这次请求里服务器实际收到的内容原样返回，供「浏览器指纹」页
 * 和脚本读到的值对照。只回显，不保存。
 *
 * 不返回的内容：
 *   - Cloudflare 自己加上去的头（cf-*、x-forwarded-*、connection 等）：它们不是浏览器发的
 *   - Cookie：可能带有同域下其他用途的值，没有必要回显
 *   - 访客 IP：需要时用 /api/ip
 */
const ADDED_BY_EDGE = /^(cf-|x-forwarded-|x-real-ip$|true-client-ip$|cdn-loop$|connection$|keep-alive$)/
const OMITTED = new Set(['cookie'])

export const onRequestGet: PagesFunction = ({ request }) => {
  const cf = (request.cf ?? {}) as IncomingRequestCfProperties & { clientAcceptEncoding?: string }
  // 本地开发（wrangler pages dev）不经过 Cloudflare 边缘，请求头没有被改写过
  const onEdge = request.headers.has('cf-ray')
  const headers: Array<[string, string]> = []
  for (const [name, value] of request.headers) {
    if (ADDED_BY_EDGE.test(name) || OMITTED.has(name)) continue
    if (name === 'accept-encoding' && onEdge) {
      // Cloudflare 会把 Accept-Encoding 改写成自己支持的编码，浏览器发的原值在 cf.clientAcceptEncoding 里；
      // 那里没有值说明客户端根本没发这个头
      if (cf.clientAcceptEncoding) headers.push([name, cf.clientAcceptEncoding])
      continue
    }
    headers.push([name, value])
  }
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
  const body = {
    headers,
    connection: { httpProtocol: str(cf.httpProtocol), tlsVersion: str(cf.tlsVersion), tlsCipher: str(cf.tlsCipher) },
  }
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}
