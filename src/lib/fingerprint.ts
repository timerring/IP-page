/**
 * Browser fingerprinting, computed entirely in the page. Nothing is sent anywhere.
 *
 * Each collector returns display fields plus a `raw` string that feeds the hashes.
 * Collectors that are known targets of anti-fingerprinting noise (canvas, audio) run
 * twice: if the two results differ, the browser is randomizing that surface.
 */

export type ItemId = 'canvas' | 'webgl' | 'audio' | 'fonts' | 'ua' | 'voices' | 'screen' | 'hardware' | 'locale' | 'prefs' | 'privacy' | 'math'

/** Typical identifying power, after public studies (AmIUnique, EFF Cover Your Tracks) */
export type Power = 'high' | 'medium' | 'low'

export type FieldId =
  | 'hash'
  | 'vendor'
  | 'renderer'
  | 'version'
  | 'glsl'
  | 'maxTexture'
  | 'extensions'
  | 'audioValue'
  | 'detected'
  | 'userAgent'
  | 'platform'
  | 'arch'
  | 'model'
  | 'platformVersion'
  | 'brands'
  | 'voiceCount'
  | 'voiceSample'
  | 'resolution'
  | 'available'
  | 'colorDepth'
  | 'pixelRatio'
  | 'touchPoints'
  | 'cores'
  | 'memory'
  | 'timezone'
  | 'languages'
  | 'intlLocale'
  | 'calendar'
  | 'colorScheme'
  | 'reducedMotion'
  | 'contrast'
  | 'gamut'
  | 'hdr'
  | 'pointer'
  | 'cookies'
  | 'dnt'
  | 'gpc'
  | 'pdfViewer'
  | 'webdriver'

/** A field value: plain text, or a boolean / unavailable marker the page translates */
export type FieldValue = string | boolean | null

export interface FpItem {
  id: ItemId
  power: Power
  fields: Array<[FieldId, FieldValue]>
  /** Fed into the item hash and the combined fingerprint; null = not available */
  raw: string | null
  /** false = two runs differed (randomized); undefined = not checked */
  stable?: boolean
  /** Canvas image, for display */
  image?: string
  /** Detected font list, for display */
  fonts?: string[]
  hash?: string
}

export async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const withTimeout = <T,>(p: Promise<T>, ms: number, fallback: T) =>
  Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))])

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn()
  } catch {
    return fallback
  }
}

/* ---------- canvas ---------- */

function drawCanvas(): string | null {
  const c = document.createElement('canvas')
  c.width = 280
  c.height = 64
  const ctx = c.getContext('2d')
  if (!ctx) return null
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#f60'
  ctx.fillRect(120, 4, 70, 22)
  ctx.fillStyle = '#069'
  ctx.font = '15px Arial, sans-serif'
  ctx.fillText('IP Page fingerprint \u{1F603} ƒ∂© 你好', 4, 20)
  ctx.fillStyle = 'rgba(102, 204, 0, 0.7)'
  ctx.font = 'italic 18px "Times New Roman", serif'
  ctx.fillText('Cwm fjordbank glyphs vext quiz', 6, 48)
  ctx.globalCompositeOperation = 'multiply'
  for (const [color, x] of [
    ['#f2f', 210],
    ['#2ff', 235],
    ['#ff2', 222],
  ] as const) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, x === 222 ? 44 : 30, 18, 0, Math.PI * 2, true)
    ctx.closePath()
    ctx.fill()
  }
  const g = ctx.createLinearGradient(0, 56, 280, 64)
  g.addColorStop(0, 'rgba(255,0,0,0.6)')
  g.addColorStop(1, 'rgba(0,0,255,0.6)')
  ctx.fillStyle = g
  ctx.fillRect(0, 56, 280, 8)
  return c.toDataURL()
}

async function canvasItem(): Promise<FpItem> {
  const a = safe(drawCanvas, null)
  const b = safe(drawCanvas, null)
  const hash = a ? (await sha256(a)).slice(0, 16) : null
  return {
    id: 'canvas',
    power: 'high',
    raw: a,
    stable: a ? a === b : undefined,
    image: a ?? undefined,
    fields: [['hash', hash]],
  }
}

/* ---------- WebGL ---------- */

function webglItem(): FpItem {
  const c = document.createElement('canvas')
  const gl = (c.getContext('webgl2') ?? c.getContext('webgl')) as WebGLRenderingContext | null
  if (!gl) return { id: 'webgl', power: 'high', raw: null, fields: [['renderer', null]] }
  const dbg = safe(() => gl.getExtension('WEBGL_debug_renderer_info'), null)
  const p = (k: number) => safe(() => gl.getParameter(k), null)
  const vendor = String((dbg && p(dbg.UNMASKED_VENDOR_WEBGL)) || p(gl.VENDOR) || '')
  const renderer = String((dbg && p(dbg.UNMASKED_RENDERER_WEBGL)) || p(gl.RENDERER) || '')
  const exts = (safe(() => gl.getSupportedExtensions(), null) ?? []).slice().sort()
  const params = [
    gl.MAX_TEXTURE_SIZE,
    gl.MAX_RENDERBUFFER_SIZE,
    gl.MAX_VIEWPORT_DIMS,
    gl.MAX_VERTEX_ATTRIBS,
    gl.MAX_VERTEX_UNIFORM_VECTORS,
    gl.MAX_FRAGMENT_UNIFORM_VECTORS,
    gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS,
    gl.ALIASED_LINE_WIDTH_RANGE,
    gl.ALIASED_POINT_SIZE_RANGE,
  ].map((k) => {
    const v = p(k)
    return v && typeof v === 'object' ? Array.from(v as ArrayLike<number>).join(',') : String(v)
  })
  const version = String(p(gl.VERSION) ?? '')
  const glsl = String(p(gl.SHADING_LANGUAGE_VERSION) ?? '')
  safe(() => gl.getExtension('WEBGL_lose_context')?.loseContext(), undefined)
  return {
    id: 'webgl',
    power: 'high',
    raw: JSON.stringify([vendor, renderer, version, glsl, params, exts]),
    fields: [
      ['vendor', vendor || null],
      ['renderer', renderer || null],
      ['version', version || null],
      ['glsl', glsl || null],
      ['maxTexture', params[0]],
      ['extensions', String(exts.length)],
    ],
  }
}

/* ---------- audio ---------- */

async function renderAudio(): Promise<number | null> {
  const Ctx =
    window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext
  if (!Ctx) return null
  const ctx = new Ctx(1, 5000, 44100)
  const osc = ctx.createOscillator()
  osc.type = 'triangle'
  osc.frequency.value = 10000
  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = -50
  comp.knee.value = 40
  comp.ratio.value = 12
  comp.attack.value = 0
  comp.release.value = 0.25
  osc.connect(comp)
  comp.connect(ctx.destination)
  osc.start(0)
  const buf = await ctx.startRendering()
  const data = buf.getChannelData(0)
  let sum = 0
  for (let i = 4500; i < 5000; i++) sum += Math.abs(data[i])
  return sum
}

async function audioItem(): Promise<FpItem> {
  const run = () => withTimeout(renderAudio().catch(() => null), 3000, null)
  const a = await run()
  const b = a === null ? null : await run()
  const v = a === null ? null : a.toFixed(12).replace(/0+$/, '')
  return {
    id: 'audio',
    power: 'high',
    raw: v,
    stable: a === null ? undefined : a === b,
    fields: [['audioValue', v]],
  }
}

/* ---------- fonts ---------- */

/** Fonts worth probing: common OS / office / CJK / developer fonts */
export const FONT_CANDIDATES = [
  // Windows
  'Arial Black', 'Arial Narrow', 'Bahnschrift', 'Calibri', 'Cambria', 'Candara', 'Comic Sans MS', 'Consolas', 'Constantia',
  'Corbel', 'Courier New', 'Franklin Gothic Medium', 'Gabriola', 'Georgia', 'Impact', 'Ink Free', 'Lucida Console',
  'Lucida Sans Unicode', 'Palatino Linotype', 'Segoe Print', 'Segoe Script', 'Segoe UI', 'Segoe UI Emoji', 'Sitka Text',
  'Sylfaen', 'Tahoma', 'Trebuchet MS', 'Verdana', 'Wingdings', 'Century Gothic', 'Book Antiqua', 'Garamond', 'Gill Sans MT',
  // macOS
  'American Typewriter', 'Andale Mono', 'Apple Chancery', 'Avenir', 'Avenir Next', 'Baskerville', 'Big Caslon', 'Chalkboard',
  'Copperplate', 'Didot', 'Futura', 'Geneva', 'Gill Sans', 'Helvetica Neue', 'Hoefler Text', 'Marker Felt', 'Menlo', 'Monaco',
  'Optima', 'Papyrus', 'Skia', 'Zapfino',
  // CJK
  'Microsoft YaHei', 'SimSun', 'SimHei', 'KaiTi', 'FangSong', 'DengXian', 'Microsoft JhengHei', 'PingFang SC', 'Hiragino Sans GB',
  'STHeiti', 'Songti SC', 'Noto Sans CJK SC', 'Source Han Sans SC', 'WenQuanYi Micro Hei', 'MS Gothic', 'Meiryo', 'Yu Gothic',
  'Hiragino Sans', 'Malgun Gothic', 'Apple SD Gothic Neo',
  // Linux
  'Cantarell', 'DejaVu Sans', 'DejaVu Sans Mono', 'Liberation Sans', 'Liberation Mono', 'Noto Sans', 'Ubuntu', 'Ubuntu Mono',
  'Droid Sans', 'Roboto',
  // Developer / design
  'Fira Code', 'JetBrains Mono', 'Source Code Pro', 'Cascadia Code', 'Hack', 'Inconsolata', 'Myriad Pro', 'Minion Pro',
  'Adobe Garamond Pro', 'Open Sans', 'Lato', 'Montserrat',
]

/** Which of the given fonts are installed, judged by whether text measures differently from the generic fallbacks. */
export function probeFonts(candidates: readonly string[], text = 'mmmmmmmmmmlli WwMm 0123 你好汉字 あア 한'): string[] {
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return []
  const bases = ['monospace', 'sans-serif', 'serif'] as const
  const measure = (font: string) => {
    ctx.font = `72px ${font}`
    const m = ctx.measureText(text)
    return `${m.width}|${m.actualBoundingBoxAscent}|${m.actualBoundingBoxDescent}`
  }
  const base = bases.map((b) => measure(b))
  return candidates.filter((f) => bases.some((b, i) => measure(`"${f}", ${b}`) !== base[i]))
}

const detectFonts = () => probeFonts(FONT_CANDIDATES)

function fontsItem(): FpItem {
  const fonts = safe(detectFonts, [])
  return {
    id: 'fonts',
    power: 'high',
    raw: fonts.join(','),
    fonts,
    fields: [['detected', `${fonts.length} / ${FONT_CANDIDATES.length}`]],
  }
}

/* ---------- user agent ---------- */

interface UaData {
  brands?: Array<{ brand: string; version: string }>
  getHighEntropyValues?: (hints: string[]) => Promise<Record<string, unknown>>
}

async function uaItem(): Promise<FpItem> {
  const nav = navigator as Navigator & { userAgentData?: UaData }
  const uad = nav.userAgentData
  let hi: Record<string, unknown> = {}
  if (uad?.getHighEntropyValues) {
    hi = await withTimeout(
      uad.getHighEntropyValues(['architecture', 'bitness', 'model', 'platformVersion', 'fullVersionList']).catch(() => ({})),
      2000,
      {},
    )
  }
  const full = (hi.fullVersionList as UaData['brands']) ?? uad?.brands ?? []
  const brands = full
    .filter((b) => !/not.?a.?brand/i.test(b.brand))
    .map((b) => `${b.brand} ${b.version}`)
    .join(', ')
  const arch = [hi.architecture, hi.bitness && `${hi.bitness}-bit`].filter(Boolean).join(' ')
  const fields: FpItem['fields'] = [
    ['userAgent', navigator.userAgent],
    ['platform', navigator.platform || null],
  ]
  if (uad) {
    fields.push(['brands', brands || null], ['arch', arch || null], ['platformVersion', (hi.platformVersion as string) || null])
    if (hi.model) fields.push(['model', hi.model as string])
  }
  return {
    id: 'ua',
    power: 'high',
    raw: JSON.stringify([navigator.userAgent, navigator.platform, navigator.vendor, brands, arch, hi.platformVersion ?? '', hi.model ?? '']),
    fields,
  }
}

/* ---------- speech voices ---------- */

async function voicesItem(): Promise<FpItem> {
  const synth = window.speechSynthesis
  if (!synth) return { id: 'voices', power: 'medium', raw: null, fields: [['voiceCount', null]] }
  let voices = synth.getVoices()
  if (!voices.length) {
    voices = await withTimeout(
      new Promise<SpeechSynthesisVoice[]>((resolve) => synth.addEventListener('voiceschanged', () => resolve(synth.getVoices()), { once: true })),
      1500,
      [],
    )
  }
  const names = voices.map((v) => `${v.name} (${v.lang})${v.localService ? '' : ' *'}`).sort()
  return {
    id: 'voices',
    power: 'medium',
    raw: names.join('|'),
    fields: [
      ['voiceCount', String(voices.length)],
      ['voiceSample', names.slice(0, 3).join(', ') + (names.length > 3 ? ' …' : '') || null],
    ],
  }
}

/* ---------- screen / hardware ---------- */

function screenItem(): FpItem {
  const s = window.screen
  const res = `${s.width} × ${s.height}`
  const avail = `${s.availWidth} × ${s.availHeight}`
  const dpr = String(Math.round(window.devicePixelRatio * 100) / 100)
  return {
    id: 'screen',
    power: 'medium',
    raw: JSON.stringify([res, avail, s.colorDepth, dpr, navigator.maxTouchPoints]),
    fields: [
      ['resolution', res],
      ['available', avail],
      ['colorDepth', `${s.colorDepth}-bit`],
      ['pixelRatio', dpr],
      ['touchPoints', String(navigator.maxTouchPoints ?? 0)],
    ],
  }
}

function hardwareItem(): FpItem {
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  return {
    id: 'hardware',
    power: 'medium',
    raw: JSON.stringify([navigator.hardwareConcurrency, mem ?? null]),
    fields: [
      ['cores', navigator.hardwareConcurrency ? String(navigator.hardwareConcurrency) : null],
      ['memory', mem ? `${mem} GB` : null],
    ],
  }
}

/* ---------- locale ---------- */

function localeItem(): FpItem {
  const o = Intl.DateTimeFormat().resolvedOptions()
  const offset = -new Date().getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  const abs = Math.abs(offset)
  const utc = `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
  const langs = (navigator.languages?.length ? navigator.languages : [navigator.language]).join(', ')
  const cal = [o.calendar, o.numberingSystem, (new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions() as { hourCycle?: string }).hourCycle]
    .filter(Boolean)
    .join(' / ')
  return {
    id: 'locale',
    power: 'medium',
    raw: JSON.stringify([o.timeZone, offset, langs, o.locale, cal]),
    fields: [
      ['timezone', `${o.timeZone} (${utc})`],
      ['languages', langs],
      ['intlLocale', o.locale],
      ['calendar', cal],
    ],
  }
}

/* ---------- media preferences ---------- */

function mq(options: Record<string, string>): string | null {
  for (const [value, query] of Object.entries(options)) if (window.matchMedia(query).matches) return value
  return null
}

function prefsItem(): FpItem {
  const fields: FpItem['fields'] = [
    ['colorScheme', mq({ dark: '(prefers-color-scheme: dark)', light: '(prefers-color-scheme: light)' })],
    ['reducedMotion', window.matchMedia('(prefers-reduced-motion: reduce)').matches],
    ['contrast', mq({ more: '(prefers-contrast: more)', less: '(prefers-contrast: less)', 'no-preference': '(prefers-contrast: no-preference)' })],
    ['gamut', mq({ rec2020: '(color-gamut: rec2020)', p3: '(color-gamut: p3)', srgb: '(color-gamut: srgb)' })],
    ['hdr', window.matchMedia('(dynamic-range: high)').matches],
    ['pointer', mq({ fine: '(pointer: fine)', coarse: '(pointer: coarse)', none: '(pointer: none)' })],
  ]
  return { id: 'prefs', power: 'low', raw: JSON.stringify(fields), fields }
}

/* ---------- privacy settings ---------- */

function privacyItem(): FpItem {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean }
  const dnt = navigator.doNotTrack === '1' || (window as unknown as { doNotTrack?: string }).doNotTrack === '1'
  const fields: FpItem['fields'] = [
    ['cookies', navigator.cookieEnabled],
    ['dnt', dnt],
    ['gpc', nav.globalPrivacyControl === true],
    ['pdfViewer', navigator.pdfViewerEnabled ?? null],
    ['webdriver', navigator.webdriver === true],
  ]
  return { id: 'privacy', power: 'low', raw: JSON.stringify(fields), fields }
}

/* ---------- math ---------- */

async function mathItem(): Promise<FpItem> {
  const M = Math
  const vals = [
    M.tan(-1e300),
    M.acosh(1e300),
    M.asinh(1),
    M.atanh(0.5),
    M.cbrt(100),
    M.cosh(1),
    M.expm1(1),
    M.log1p(10),
    M.sinh(1),
    M.tanh(1),
    M.exp(10),
    M.pow(Math.PI, -100),
  ]
  const raw = vals.join(',')
  return { id: 'math', power: 'low', raw, fields: [['hash', (await sha256(raw)).slice(0, 16)]] }
}

/* ---------- all ---------- */

const ORDER: ItemId[] = ['canvas', 'webgl', 'audio', 'fonts', 'ua', 'voices', 'screen', 'hardware', 'locale', 'prefs', 'privacy', 'math']

export interface Fingerprint {
  items: FpItem[]
  /** Combined SHA-256 over every item's raw value */
  id: string
  /** Surfaces where anti-fingerprinting was detected */
  protections: Array<'canvas' | 'audio' | 'webgl' | 'brave'>
}

export async function collect(): Promise<Fingerprint> {
  const collectors: Record<ItemId, () => FpItem | Promise<FpItem>> = {
    canvas: canvasItem,
    webgl: webglItem,
    audio: audioItem,
    fonts: fontsItem,
    ua: uaItem,
    voices: voicesItem,
    screen: screenItem,
    hardware: hardwareItem,
    locale: localeItem,
    prefs: prefsItem,
    privacy: privacyItem,
    math: mathItem,
  }
  const items = await Promise.all(
    ORDER.map(async (id): Promise<FpItem> => {
      try {
        return await collectors[id]()
      } catch {
        return { id, power: 'low', raw: null, fields: [] }
      }
    }),
  )
  for (const it of items) if (it.raw !== null) it.hash = (await sha256(it.raw)).slice(0, 8)
  const id = await sha256(JSON.stringify(items.map((it) => [it.id, it.raw])))

  const protections: Fingerprint['protections'] = []
  const find = (k: ItemId) => items.find((it) => it.id === k)
  if (find('canvas')?.stable === false) protections.push('canvas')
  if (find('audio')?.stable === false) protections.push('audio')
  const renderer = find('webgl')?.fields.find(([f]) => f === 'renderer')?.[1]
  if (typeof renderer === 'string' && /^(generic|webkit webgl|mozilla)/i.test(renderer)) protections.push('webgl')
  if ('brave' in navigator) protections.push('brave')
  return { items, id, protections }
}
