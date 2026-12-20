import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { TILE, distanceKm, mercator } from '../lib/geo'
import { Flag, cx, td } from './ui'

export interface GeoPoint {
  /** Fixed number of the provider, shown on its marker and in its table row */
  no: number
  name: string
  lat: number
  lon: number
  cc?: string
  place?: string
}

/** Must match the h-72 class on the map container */
const HEIGHT = 288
/** Free space kept between the outermost markers and the map edge when fitting all of them */
const PAD = 44
const MIN_ZOOM = 1
const MAX_ZOOM = 13
/** IP geolocation is city-level at best, so never start closer than a metropolitan view */
const MAX_FIT_ZOOM = 10
/** Markers closer than this many pixels are drawn as one */
const MERGE_PX = 22
/** A provider farther than this from the consensus point is called out as disagreeing */
const OFF_KM = 100

const zoomBtn = 'flex size-6 items-center justify-center text-gray-600 hover:bg-gray-50 disabled:text-gray-300 disabled:hover:bg-white'

/**
 * Which provider the others agree with, and how far each one is from it. The consensus point is
 * the medoid: the reported location with the smallest total distance to all the others. Unlike an
 * average it is always a place some provider actually named, and one far-off answer cannot drag it away.
 * With fewer than three answers there is no majority, so nothing is called the consensus.
 */
function analyse(points: GeoPoint[]) {
  let spread = 0
  const total = points.map(() => 0)
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const d = distanceKm(points[i], points[j])
      spread = Math.max(spread, d)
      total[i] += d
      total[j] += d
    }
  }
  const center = points.length >= 3 ? total.indexOf(Math.min(...total)) : -1
  const dist = points.map((p) => (center < 0 ? undefined : distanceKm(p, points[center])))
  return { spread, center, dist, off: dist.map((d) => d != null && d > OFF_KM) }
}

/**
 * Every provider's reported location on one map, with a table of how far each is from the
 * consensus. Drawn directly from OpenStreetMap raster tiles like LocationMap; when the tiles
 * cannot be loaded the map is replaced by a note and the table still works.
 */
export default function GeoSpreadMap({ points }: { points: GeoPoint[] }) {
  const { t } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  const [zoomBy, setZoomBy] = useState(0)
  const [focus, setFocus] = useState<number | null>(null)
  const [active, setActive] = useState<number[]>([])
  const [failed, setFailed] = useState(false)

  // 先同步量一次：ResizeObserver 的回调跟着渲染帧走，标签页在后台时不会触发
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => el.clientWidth && setWidth(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [failed])

  const { spread, center, dist, off } = useMemo(() => analyse(points), [points])

  const view = useMemo(() => {
    // 以共识点为基准把经度展开到 ±180 以内，这样跨日期变更线的一组点不会被拆到地图两端
    const ref = points[Math.max(center, 0)].lon
    const xy = points.map((p) => mercator(p.lat, ref + ((((p.lon - ref + 180) % 360) + 360) % 360) - 180))
    const xs = xy.map((p) => p.x)
    const ys = xy.map((p) => p.y)
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    let fit = MAX_FIT_ZOOM
    while (fit > MIN_ZOOM && ((x1 - x0) * TILE * 2 ** fit > width - 2 * PAD || (y1 - y0) * TILE * 2 ** fit > HEIGHT - 2 * PAD)) fit--
    return { xy, fit, mid: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 } }
  }, [points, center, width])

  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, view.fit + zoomBy))
  const n = 2 ** zoom
  const world = TILE * n
  const focused = focus == null ? -1 : points.findIndex((p) => p.no === focus)
  const mid = focused < 0 ? view.mid : view.xy[focused]
  const px = view.xy.map((p) => ({ x: (p.x - mid.x) * world, y: (p.y - mid.y) * world }))

  const tiles: Array<{ key: string; src: string; left: number; top: number }> = []
  for (let ty = Math.max(0, Math.floor((mid.y * world - HEIGHT / 2) / TILE)); ty <= Math.min(n - 1, Math.floor((mid.y * world + HEIGHT / 2) / TILE)); ty++) {
    for (let tx = Math.floor((mid.x * world - width / 2) / TILE); tx <= Math.floor((mid.x * world + width / 2) / TILE); tx++) {
      // The map wraps around horizontally at the antimeridian
      const wrapped = ((tx % n) + n) % n
      tiles.push({ key: `${zoom}/${tx}/${ty}`, src: `https://tile.openstreetmap.org/${zoom}/${wrapped}/${ty}.png`, left: tx * TILE - mid.x * world, top: ty * TILE - mid.y * world })
    }
  }

  // 屏幕上挤在一起的点合并成一个标记；一致和偏离的点不合并，否则颜色就说不清了
  const groups: Array<{ members: number[]; off: boolean; x: number; y: number }> = []
  px.forEach((p, i) => {
    const g = groups.find((g) => g.off === off[i] && Math.hypot(px[g.members[0]].x - p.x, px[g.members[0]].y - p.y) < MERGE_PX)
    if (g) g.members.push(i)
    else groups.push({ members: [i], off: off[i], x: p.x, y: p.y })
  })

  const km = (d: number) => t('geo.km', { n: d < 1 ? '< 1' : d < 10 ? d.toFixed(1) : Math.round(d).toLocaleString('en-US') })
  const moved = zoomBy !== 0 || focus != null
  const offNames = points.filter((_, i) => off[i]).map((p) => p.name)

  return (
    <>
      <div className="px-5 pb-4 text-sm leading-relaxed text-gray-600">
        {points.length === 1 ? t('geo.summaryOne') : t('geo.summary', { n: points.length, km: km(spread) })}
        {center >= 0 && (
          <>
            {' '}
            {offNames.length ? (
              <span className="font-medium text-red-600">{t('geo.off', { km: OFF_KM, names: offNames.join(', ') })}</span>
            ) : (
              <span className="font-medium text-green-700">{t('geo.agree', { km: OFF_KM })}</span>
            )}
          </>
        )}
      </div>

      {failed ? (
        <p className="border-t border-gray-200 px-5 py-3 text-xs text-gray-500">{t('geo.mapFailed')}</p>
      ) : (
        <div ref={box} className="relative h-72 overflow-hidden border-t border-gray-200 bg-gray-100">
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
              onError={() => setFailed(true)}
              className="absolute max-w-none select-none"
              style={{ left: `calc(50% + ${tile.left}px)`, top: `calc(50% + ${tile.top}px)` }}
            />
          ))}
          {groups.map((g) => {
            const nos = g.members.map((i) => points[i].no)
            const on = nos.some((no) => active.includes(no))
            return (
              <div
                key={nos.join('-')}
                title={g.members.map((i) => points[i].name).join(', ')}
                onMouseEnter={() => setActive(nos)}
                onMouseLeave={() => setActive([])}
                className={cx(
                  'absolute flex h-6 min-w-6 -translate-x-1/2 -translate-y-1/2 cursor-default items-center justify-center rounded-full border-2 border-white px-1.5 text-[11px] leading-none font-semibold whitespace-nowrap text-white shadow tabular-nums',
                  g.off ? 'bg-red-600' : 'bg-blue-600',
                  on && 'z-10 ring-2 ring-gray-900',
                )}
                style={{ left: `calc(50% + ${g.x}px)`, top: `calc(50% + ${g.y}px)` }}
              >
                {nos.length > 4 ? `${nos.slice(0, 3).join(' · ')} +${nos.length - 3}` : nos.join(' · ')}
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
                setFocus(null)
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
      )}

      <div className="overflow-x-auto border-t border-gray-200">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left">
              <th className="w-10 px-4 py-2.5 font-semibold">#</th>
              <th className="px-4 py-2.5 font-semibold" style={{ minWidth: 150 }}>{t('col.provider')}</th>
              <th className="px-4 py-2.5 font-semibold whitespace-nowrap">{t('col.geo')}</th>
              <th className="px-4 py-2.5 font-semibold whitespace-nowrap">{t('home.coords')}</th>
              {center >= 0 && <th className="px-4 py-2.5 font-semibold whitespace-nowrap">{t('geo.col.dist')}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {points.map((p, i) => (
              <tr
                key={p.no}
                title={failed ? undefined : t('geo.rowHint')}
                onMouseEnter={() => setActive([p.no])}
                onMouseLeave={() => setActive([])}
                onClick={() => !failed && setFocus(focus === p.no ? null : p.no)}
                className={cx(!failed && 'cursor-pointer', active.includes(p.no) || focus === p.no ? 'bg-blue-50' : 'hover:bg-gray-50')}
              >
                <td className={td}>
                  <span className={cx('inline-flex size-5 items-center justify-center rounded-full text-[11px] font-semibold text-white tabular-nums', off[i] ? 'bg-red-600' : 'bg-blue-600')}>{p.no}</span>
                </td>
                <td className={`${td} font-medium`}>{p.name}</td>
                <td className={td}>
                  <Flag cc={p.cc} />
                  {p.place || <span className="text-gray-300">—</span>}
                </td>
                <td className={`${td} font-mono text-xs tabular-nums`}>{p.lat.toFixed(4)}, {p.lon.toFixed(4)}</td>
                {center >= 0 && (
                  <td className={`${td} tabular-nums`}>
                    {i === center ? (
                      <span className="inline-flex rounded-full bg-blue-50 px-2 py-0.5 text-xs leading-4 font-medium text-blue-700 ring-1 ring-blue-200 ring-inset">{t('geo.consensus')}</span>
                    ) : (
                      <span className={cx(off[i] && 'font-semibold text-red-600')}>{km(dist[i]!)}</span>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
