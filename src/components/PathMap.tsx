import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { useI18n } from '../i18n'
import { TILE, mercator } from '../lib/geo'
import { cx } from './ui'

export interface PathStop {
  /** hop number, shown on the marker */
  no: number
  lat: number
  lon: number
  /** tooltip line */
  label: string
  /** hops between the previous stop and this one could not be placed */
  gap: boolean
  /** this hop is the target of the trace */
  target?: boolean
}

/** Must match the h-80 class on the map container */
const HEIGHT = 320
const PAD = 40
const MIN_ZOOM = 1
const MAX_ZOOM = 12
/** Router locations are city-level at best */
const MAX_FIT_ZOOM = 8
/** Markers closer than this many pixels are drawn as one */
const MERGE_PX = 24

const zoomBtn = 'flex size-6 items-center justify-center text-gray-600 hover:bg-gray-50 disabled:text-gray-300 disabled:hover:bg-white'

/** 3,4,5,9 → "3–5 · 9" */
function ranges(nos: number[]): string {
  const out: string[] = []
  for (let i = 0; i < nos.length; i++) {
    let j = i
    while (j + 1 < nos.length && nos[j + 1] === nos[j] + 1) j++
    out.push(j > i ? `${nos[i]}–${nos[j]}` : `${nos[i]}`)
    i = j
  }
  return out.join(' · ')
}

/**
 * A traced route on a map: the probe, then every hop that could be placed, joined in order.
 * Drawn from OpenStreetMap raster tiles like the other maps on this site; drag to pan.
 */
export default function PathMap({
  origin,
  stops,
  active,
  onActive,
  onTilesFailed,
}: {
  origin?: { lat: number; lon: number; label: string }
  stops: PathStop[]
  active: number[]
  onActive: (nos: number[]) => void
  onTilesFailed: () => void
}) {
  const { t } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  const [zoomBy, setZoomBy] = useState(0)
  /** how far the view was dragged, in fractions of the world so it survives zooming */
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const drag = useRef<{ x: number; y: number } | null>(null)

  // 先同步量一次：ResizeObserver 的回调跟着渲染帧走，标签页在后台时不会触发
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => el.clientWidth && setWidth(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const view = useMemo(() => {
    const pts = [...(origin ? [origin] : []), ...stops]
    // 每个点的经度都取离上一个点最近的那一圈，这样跨太平洋的路径不会绕地球一周画回来
    let prev = pts[0].lon
    const xy = pts.map((p) => {
      const lon = prev + ((((p.lon - prev + 180) % 360) + 360) % 360) - 180
      prev = lon
      return mercator(p.lat, lon)
    })
    const xs = xy.map((p) => p.x)
    const ys = xy.map((p) => p.y)
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    let fit = MAX_FIT_ZOOM
    while (fit > MIN_ZOOM && ((x1 - x0) * TILE * 2 ** fit > width - 2 * PAD || (y1 - y0) * TILE * 2 ** fit > HEIGHT - 2 * PAD)) fit--
    return { xy, fit, mid: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 } }
  }, [origin, stops, width])

  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, view.fit + zoomBy))
  const n = 2 ** zoom
  const world = TILE * n
  const mid = { x: view.mid.x - pan.x, y: view.mid.y - pan.y }
  const px = view.xy.map((p) => ({ x: (p.x - mid.x) * world, y: (p.y - mid.y) * world }))
  const first = origin ? 1 : 0

  const tiles: Array<{ key: string; src: string; left: number; top: number }> = []
  for (let ty = Math.max(0, Math.floor((mid.y * world - HEIGHT / 2) / TILE)); ty <= Math.min(n - 1, Math.floor((mid.y * world + HEIGHT / 2) / TILE)); ty++) {
    for (let tx = Math.floor((mid.x * world - width / 2) / TILE); tx <= Math.floor((mid.x * world + width / 2) / TILE); tx++) {
      // The map wraps around horizontally at the antimeridian
      const wrapped = ((tx % n) + n) % n
      tiles.push({ key: `${zoom}/${tx}/${ty}`, src: `https://tile.openstreetmap.org/${zoom}/${wrapped}/${ty}.png`, left: tx * TILE - mid.x * world, top: ty * TILE - mid.y * world })
    }
  }

  // 屏幕上挤在一起的点合并成一个标记：同一座城市里连续的几跳很常见，探测点和第一跳也经常重合
  const groups: Array<{ members: number[]; x: number; y: number }> = []
  px.forEach((p, i) => {
    const g = groups.find((g) => Math.hypot(g.x - p.x, g.y - p.y) < MERGE_PX)
    if (g) g.members.push(i)
    else groups.push({ members: [i], x: p.x, y: p.y })
  })

  const segments = px.slice(1).map((p, i) => ({ a: px[i], b: p, dashed: i + 1 >= first && stops[i + 1 - first].gap }))

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, a')) return
    drag.current = { x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    drag.current = { x: e.clientX, y: e.clientY }
    setPan((p) => ({ x: p.x + dx / world, y: p.y + dy / world }))
  }
  const onUp = () => {
    drag.current = null
  }
  const moved = zoomBy !== 0 || pan.x !== 0 || pan.y !== 0

  return (
    <div
      ref={box}
      className="relative h-80 cursor-grab touch-pan-y overflow-hidden bg-gray-100 select-none active:cursor-grabbing"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {tiles.map((tile) => (
        <img
          key={tile.key}
          src={tile.src}
          alt=""
          width={TILE}
          height={TILE}
          draggable={false}
          // The tile server rejects requests that carry no referrer
          referrerPolicy="strict-origin-when-cross-origin"
          onError={onTilesFailed}
          className="pointer-events-none absolute max-w-none"
          style={{ left: `calc(50% + ${tile.left}px)`, top: `calc(50% + ${tile.top}px)` }}
        />
      ))}
      <svg className="pointer-events-none absolute top-1/2 left-1/2 overflow-visible" width="1" height="1" aria-hidden>
        {segments.map((s, i) => (
          <line key={`h${i}`} x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} stroke="#fff" strokeOpacity="0.85" strokeWidth="5" strokeLinecap="round" />
        ))}
        {segments.map((s, i) => (
          <line key={i} x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} stroke="#2563eb" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={s.dashed ? '2 7' : undefined} />
        ))}
      </svg>
      {groups.map((g) => {
        const hasOrigin = !!origin && g.members.includes(0)
        const hops = g.members.filter((i) => i >= first).map((i) => stops[i - first])
        const nos = hops.map((h) => h.no)
        const on = nos.some((no) => active.includes(no))
        return (
          <div
            key={g.members.join('-')}
            title={[hasOrigin ? origin!.label : null, ...hops.map((h) => h.label)].filter(Boolean).join('\n')}
            onMouseEnter={() => onActive(nos)}
            onMouseLeave={() => onActive([])}
            className={cx(
              'absolute flex h-6 min-w-6 -translate-x-1/2 -translate-y-1/2 cursor-default items-center justify-center gap-1 rounded-full border-2 border-white px-1.5 text-[11px] leading-none font-semibold whitespace-nowrap text-white shadow tabular-nums',
              hasOrigin ? 'bg-gray-900' : hops.some((h) => h.target) ? 'bg-emerald-600' : 'bg-blue-600',
              on && 'z-10 ring-2 ring-gray-900',
            )}
            style={{ left: `calc(50% + ${g.x}px)`, top: `calc(50% + ${g.y}px)` }}
          >
            {hasOrigin && <i className="size-2 rounded-full bg-white" />}
            {nos.length > 0 && ranges(nos)}
          </div>
        )
      })}
      <div className="absolute top-2 right-2 flex flex-col divide-y divide-gray-200 overflow-hidden rounded-md border border-gray-200 bg-white shadow-sm">
        <button type="button" className={zoomBtn} disabled={zoom >= MAX_ZOOM} onClick={() => setZoomBy(zoom + 1 - view.fit)} title={t('home.zoomIn')} aria-label={t('home.zoomIn')}>
          <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 5v14M5 12h14" /></svg>
        </button>
        <button type="button" className={zoomBtn} disabled={zoom <= MIN_ZOOM} onClick={() => setZoomBy(zoom - 1 - view.fit)} title={t('home.zoomOut')} aria-label={t('home.zoomOut')}>
          <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M5 12h14" /></svg>
        </button>
      </div>
      {moved && (
        <button
          type="button"
          className="absolute top-2 left-2 rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 shadow-sm hover:bg-gray-50"
          onClick={() => {
            setZoomBy(0)
            setPan({ x: 0, y: 0 })
          }}
        >
          {t('geo.fit')}
        </button>
      )}
      <a
        className="absolute right-0 bottom-0 rounded-tl bg-white/80 px-1.5 py-0.5 text-[10px] leading-tight text-gray-600 hover:text-gray-900"
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noreferrer noopener"
      >
        © OpenStreetMap
      </a>
    </div>
  )
}
