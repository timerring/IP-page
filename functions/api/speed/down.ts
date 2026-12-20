/**
 * GET /api/speed/down?bytes=N —— 返回 N 个字节的测速负载。
 * 仅在访客连不上 speed.cloudflare.com 时由测速页回退使用，接口约定与其 /__down 一致。
 */
const MAX_BYTES = 1e8
const CHUNK = new Uint8Array(256 * 1024)

export const onRequestGet: PagesFunction = ({ request }) => {
  const raw = Number(new URL(request.url).searchParams.get('bytes') ?? 0)
  const bytes = Number.isFinite(raw) ? Math.min(MAX_BYTES, Math.max(0, Math.floor(raw))) : 0
  const headers = {
    'content-type': 'application/octet-stream',
    // no-transform：负载不能被压缩，否则测到的不是真实传输量
    'cache-control': 'no-store, no-transform',
  }
  if (bytes === 0) return new Response(null, { headers })

  // FixedLengthStream 让响应带上 Content-Length，并按需流式生成，不占用内存
  const { readable, writable } = new FixedLengthStream(bytes)
  let left = bytes
  void new ReadableStream<Uint8Array>({
    pull(controller) {
      const n = Math.min(left, CHUNK.byteLength)
      controller.enqueue(n === CHUNK.byteLength ? CHUNK : CHUNK.subarray(0, n))
      left -= n
      if (left === 0) controller.close()
    },
  })
    .pipeTo(writable)
    .catch(() => {
      /* 访客中途取消 */
    })
  return new Response(readable, { headers })
}
