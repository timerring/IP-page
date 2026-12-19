export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
export function randomString(len: number): string {
  const buf = new Uint8Array(len)
  crypto.getRandomValues(buf)
  let s = ''
  for (const b of buf) s += ALPHABET[b % ALPHABET.length]
  return s
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit & { timeout?: number } = {},
): Promise<Response> {
  const { timeout = 10000, ...rest } = init
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new DOMException('timeout', 'TimeoutError')), timeout)
  const outer = rest.signal
  if (outer) {
    if (outer.aborted) ctrl.abort(outer.reason)
    else outer.addEventListener('abort', () => ctrl.abort(outer.reason), { once: true })
  }
  try {
    return await fetch(url, { ...rest, signal: ctrl.signal, cache: 'no-store' })
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchJson<T>(url: string, init: RequestInit & { timeout?: number } = {}): Promise<T> {
  const res = await fetchWithTimeout(url, init)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as T
}

export async function fetchText(url: string, init: RequestInit & { timeout?: number } = {}): Promise<string> {
  const res = await fetchWithTimeout(url, init)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}

let jsonpSeq = 0
/** JSONP：buildUrl 收到回调函数名，返回完整 URL */
export function jsonp<T>(buildUrl: (cb: string) => string, timeout = 10000): Promise<T> {
  return new Promise((resolve, reject) => {
    const name = `__ippage_jsonp_${Date.now()}_${jsonpSeq++}`
    const w = window as unknown as Record<string, unknown>
    const script = document.createElement('script')
    const cleanup = () => {
      clearTimeout(timer)
      script.remove()
      delete w[name]
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('timeout'))
    }, timeout)
    w[name] = (data: T) => {
      cleanup()
      resolve(data)
    }
    script.src = buildUrl(name)
    script.async = true
    script.referrerPolicy = 'no-referrer'
    script.onerror = () => {
      cleanup()
      reject(new Error('load error'))
    }
    document.body.appendChild(script)
  })
}

export function parseTrace(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const i = line.indexOf('=')
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  return out
}

export async function cfTrace(host: string, timeout = 8000): Promise<Record<string, string>> {
  const text = await fetchText(`https://${host}/cdn-cgi/trace`, { timeout })
  const t = parseTrace(text)
  if (!t.ip) throw new Error('无效的 trace 响应')
  return t
}

/** 计时一次请求（no-cors，不读响应），返回毫秒 */
export async function timeRequest(url: string, timeout = 5000): Promise<number> {
  const u = url + (url.includes('?') ? '&' : '?') + '_=' + randomString(8)
  const t0 = performance.now()
  await fetchWithTimeout(u, { mode: 'no-cors', timeout, referrerPolicy: 'no-referrer' })
  return Math.round(performance.now() - t0)
}

/** 并发执行，限制同时进行的任务数 */
export async function pool<T>(items: T[], limit: number, fn: (item: T, i: number) => Promise<void>, signal?: AbortSignal) {
  let i = 0
  const worker = async () => {
    while (i < items.length) {
      if (signal?.aborted) return
      const idx = i++
      try {
        await fn(items[idx], idx)
      } catch {
        /* 单个失败不影响整体 */
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}
