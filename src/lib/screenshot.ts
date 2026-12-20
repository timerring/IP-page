/**
 * Save a DOM element as a PNG image.
 *
 * The element is rendered with html-to-image (loaded on demand so it stays out of the
 * initial bundle), then redrawn on a canvas with a caption strip (site + time) underneath.
 * Anything marked `data-screenshot-exclude` is left out of the picture.
 */

const SCALE = 2
const BG = '#ffffff'
const CAPTION_H = 36

/** Local time as `2026-01-31 09:05` plus the UTC offset, so a shared picture can be dated. */
function timestamp(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0')
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const abs = Math.abs(off)
  const tz = `UTC${sign}${Math.floor(abs / 60)}${abs % 60 ? ':' + p(abs % 60) : ''}`
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} ${tz}`
}

function fileStamp(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('image decode failed'))
    img.src = src
  })
}

async function render(el: HTMLElement, caption: string): Promise<Blob> {
  const { toPng } = await import('html-to-image')
  const width = el.offsetWidth
  const height = el.offsetHeight
  if (!width || !height) throw new Error('nothing to capture')

  // WebKit rasterises the snapshot at 1x and then upscales it when only `pixelRatio` is set,
  // which blurs text. Scaling the clone inside a canvas that is already SCALE times larger
  // makes every engine draw at full resolution.
  const dataUrl = await toPng(el, {
    width: width * SCALE,
    height: height * SCALE,
    pixelRatio: 1,
    backgroundColor: BG,
    // Images that cannot be fetched (e.g. map tiles on a blocked network) are skipped, not fatal
    imagePlaceholder: 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==',
    filter: (node) => !(node instanceof Element && node.hasAttribute('data-screenshot-exclude')),
    style: {
      transform: `scale(${SCALE})`,
      transformOrigin: 'top left',
      width: `${width}px`,
      height: `${height}px`,
      margin: '0',
    },
  })

  const shot = await loadImage(dataUrl)
  const canvas = document.createElement('canvas')
  canvas.width = width * SCALE
  canvas.height = (height + CAPTION_H) * SCALE
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas unavailable')
  ctx.fillStyle = BG
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(shot, 0, 0)

  ctx.scale(SCALE, SCALE)
  ctx.fillStyle = '#e5e7eb'
  ctx.fillRect(0, height, width, 1)
  ctx.fillStyle = '#6b7280'
  ctx.font = '12px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif'
  ctx.textBaseline = 'middle'
  const pad = Math.min(16, Math.max(8, parseFloat(getComputedStyle(el).paddingLeft) || 16))
  const y = height + CAPTION_H / 2
  ctx.textAlign = 'left'
  ctx.fillText(location.host + (location.pathname === '/' ? '' : location.pathname), pad, y, width / 2 - pad)
  ctx.textAlign = 'right'
  ctx.fillText(caption, width - pad, y, width / 2 - pad)

  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas export failed'))), 'image/png'),
  )
}

/**
 * Hand the picture to the user. Touch devices get the system share sheet (on iOS that is the
 * only way to save straight to Photos); everything else gets a regular download.
 */
async function deliver(blob: Blob, filename: string) {
  if (window.matchMedia?.('(pointer: coarse)').matches && typeof navigator.canShare === 'function') {
    try {
      const file = new File([blob], filename, { type: 'image/png' })
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file] })
        return
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return // share sheet dismissed
      // otherwise fall through to a download
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Capture `el` and save it as `<name>-<yyyymmdd-hhmmss>.png`. */
export async function saveScreenshot(el: HTMLElement, name: string) {
  const now = new Date()
  const blob = await render(el, timestamp(now))
  await deliver(blob, `${name}-${fileStamp(now)}.png`)
}
