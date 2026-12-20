import { useState } from 'react'
import { useI18n } from '../i18n'

const TILE = 256
/** Must match the h-44 class on the container */
const HEIGHT = 176
/** Half of the widest container the map is laid out in; tiles beyond it are never visible */
const MAX_HALF_WIDTH = 400
const MIN_ZOOM = 2
const MAX_ZOOM = 13
/** IP geolocation is city-level at best, so start at a regional view */
const DEFAULT_ZOOM = 8
/** Web Mercator cannot represent the poles */
const MAX_LAT = 85.0511

/** Fractional tile coordinates of a point in the standard XYZ (slippy map) scheme. */
function tileCoords(lat: number, lon: number, zoom: number) {
  const n = 2 ** zoom
  const rad = (Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180
  return {
    n,
    x: ((((lon + 180) / 360) % 1 + 1) % 1) * n,
    y: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n,
  }
}

const zoomBtn = 'flex size-6 items-center justify-center text-gray-600 hover:bg-gray-50 disabled:text-gray-300 disabled:hover:bg-white'

/**
 * A small static map centred on a coordinate, drawn directly from OpenStreetMap raster tiles
 * (no map library). Renders nothing when the tiles cannot be loaded, e.g. on networks where
 * the tile server is unreachable.
 */
export default function LocationMap({ lat, lon }: { lat: number; lon: number }) {
  const { t } = useI18n()
  const [zoom, setZoom] = useState(DEFAULT_ZOOM)
  const [failed, setFailed] = useState(false)
  if (failed) return null

  const { n, x, y } = tileCoords(lat, lon, zoom)
  const tiles: Array<{ key: string; src: string; left: number; top: number }> = []
  for (let ty = Math.floor(y - HEIGHT / 2 / TILE); ty <= Math.floor(y + HEIGHT / 2 / TILE); ty++) {
    if (ty < 0 || ty >= n) continue
    for (let tx = Math.floor(x - MAX_HALF_WIDTH / TILE); tx <= Math.floor(x + MAX_HALF_WIDTH / TILE); tx++) {
      // The map wraps around horizontally at the antimeridian
      const wrapped = ((tx % n) + n) % n
      tiles.push({
        key: `${zoom}/${tx}/${ty}`,
        src: `https://tile.openstreetmap.org/${zoom}/${wrapped}/${ty}.png`,
        left: (tx - x) * TILE,
        top: (ty - y) * TILE,
      })
    }
  }

  return (
    <div className="relative h-44 overflow-hidden rounded-lg border border-gray-200 bg-gray-100">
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
      <svg viewBox="0 0 24 24" className="absolute top-1/2 left-1/2 size-7 -translate-x-1/2 -translate-y-full drop-shadow" aria-hidden>
        <path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7Z" fill="#ef4444" stroke="#fff" strokeWidth="1.5" />
        <circle cx="12" cy="9" r="2.5" fill="#fff" />
      </svg>
      <div className="absolute top-2 right-2 flex flex-col divide-y divide-gray-200 overflow-hidden rounded-md border border-gray-200 bg-white shadow-sm">
        <button type="button" className={zoomBtn} disabled={zoom >= MAX_ZOOM} onClick={() => setZoom((z) => z + 1)} title={t('home.zoomIn')} aria-label={t('home.zoomIn')}>
          <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 5v14M5 12h14" /></svg>
        </button>
        <button type="button" className={zoomBtn} disabled={zoom <= MIN_ZOOM} onClick={() => setZoom((z) => z - 1)} title={t('home.zoomOut')} aria-label={t('home.zoomOut')}>
          <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M5 12h14" /></svg>
        </button>
      </div>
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
