/**
 * POST /api/speed/up —— 读完并丢弃上传的测速负载。
 * 仅在访客连不上 speed.cloudflare.com 时由测速页回退使用，接口约定与其 /__up 一致。
 */
export const onRequestPost: PagesFunction = async ({ request }) => {
  const reader = request.body?.getReader()
  if (reader) {
    for (;;) {
      const { done } = await reader.read()
      if (done) break
    }
  }
  return new Response(null, { status: 200, headers: { 'cache-control': 'no-store' } })
}
