import { useCallback, useEffect, useRef, useState } from 'react'
import { lookupGeo, type GeoSummary } from './ip'

export interface AsyncState<T> {
  data: T | undefined
  error: Error | undefined
  loading: boolean
  retry: () => void
}

/** 运行一个异步任务；deps 变化或调用 retry 时重新执行 */
export function useAsync<T>(fn: ((signal: AbortSignal) => Promise<T>) | null, deps: unknown[]): AsyncState<T> {
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: !!fn })
  const [nonce, setNonce] = useState(0)
  const fnRef = useRef(fn)
  fnRef.current = fn

  useEffect(() => {
    const f = fnRef.current
    if (!f) {
      setState({ loading: false })
      return
    }
    const ctrl = new AbortController()
    setState({ loading: true })
    f(ctrl.signal).then(
      (data) => !ctrl.signal.aborted && setState({ data, loading: false }),
      (error) => !ctrl.signal.aborted && setState({ error: error instanceof Error ? error : new Error(String(error)), loading: false }),
    )
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce])

  const retry = useCallback(() => setNonce((n) => n + 1), [])
  return { ...state, data: state.data, error: state.error, retry }
}

export function useGeo(ip: string | null | undefined) {
  return useAsync<GeoSummary>(ip ? () => lookupGeo(ip) : null, [ip])
}

export function usePersistentState<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw == null ? initial : (JSON.parse(raw) as T)
    } catch {
      return initial
    }
  })
  const set = useCallback(
    (nv: T) => {
      setV(nv)
      try {
        localStorage.setItem(key, JSON.stringify(nv))
      } catch {
        /* ignore */
      }
    },
    [key],
  )
  return [v, set]
}
