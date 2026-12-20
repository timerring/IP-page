import { useCallback, useSyncExternalStore } from 'react'

/** Chromium's install prompt event; not in the DOM typings. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/**
 * How to offer installation in this browser:
 * - prompt: the browser handed us its native install prompt (Chromium on desktop and Android)
 * - ios / mac: Safari has no prompt API, so the user is shown where the menu item is
 * - chrome / edge: desktop Chrome or Edge that has not offered its prompt (Chromium fires the event
 *   late or not at all, e.g. before it counts enough engagement); the exact menu path is shown
 * - desktop / android: any other browser that can install; a generic menu path is shown
 * - inapp: an in-app browser (WeChat, QQ…) that cannot install; the user is told to open the system browser
 * - null: running as the installed app, or the browser cannot install web apps
 */
export type InstallMode = 'prompt' | 'ios' | 'mac' | 'chrome' | 'edge' | 'desktop' | 'android' | 'inapp' | null

/** What the user agent says about the visitor; `browser` is the app name when `inApp` is set. */
export interface Env {
  os: string
  browser: string
  inApp: boolean
}

let deferred: BeforeInstallPromptEvent | null = null
let installed = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

// Registered at module load: the event fires once, shortly after the page loads,
// and would be missed if we waited for a component to mount.
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  deferred = e as BeforeInstallPromptEvent
  emit()
})
window.addEventListener('appinstalled', () => {
  deferred = null
  installed = true
  emit()
})

const standaloneQuery = window.matchMedia('(display-mode: standalone)')
standaloneQuery.addEventListener('change', emit)

function isStandalone() {
  return standaloneQuery.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

const IN_APP: Array<[RegExp, string]> = [
  [/MicroMessenger/, 'WeChat'],
  [/\bQQ\//, 'QQ'],
  [/Weibo/, 'Weibo'],
  [/AlipayClient/, 'Alipay'],
  [/DingTalk/, 'DingTalk'],
  [/aweme|Bytedance/i, 'Douyin'],
  [/musical_ly|TikTok/, 'TikTok'],
  [/FBAN|FBAV/, 'Facebook'],
  [/Instagram/, 'Instagram'],
  [/\bLine\//, 'LINE'],
]

const BROWSERS: Array<[RegExp, string]> = [
  [/Edg(e|A|iOS)?\//, 'Edge'],
  [/OPR\/|OPT\//, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|Chromium\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
]

function detectOs(ua: string): string {
  if (/iPhone|iPod/.test(ua)) return 'iOS'
  // iPadOS reports itself as a Mac; touch support tells them apart.
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPadOS'
  if (/Android/.test(ua)) return 'Android'
  if (/CrOS/.test(ua)) return 'ChromeOS'
  if (/Macintosh/.test(ua)) return 'macOS'
  if (/Windows/.test(ua)) return 'Windows'
  if (/Linux/.test(ua)) return 'Linux'
  return ''
}

export function detectEnv(ua = navigator.userAgent): Env {
  const os = detectOs(ua)
  const app = IN_APP.find(([re]) => re.test(ua))
  if (app) return { os, browser: app[1], inApp: true }
  return { os, browser: BROWSERS.find(([re]) => re.test(ua))?.[1] ?? '', inApp: false }
}

const env = detectEnv()

function manualMode(): InstallMode {
  const { os, browser, inApp } = env
  if (inApp) return 'inapp'
  // Every iOS browser installs through the share sheet (iOS 16.4+).
  if (os === 'iOS' || os === 'iPadOS') return 'ios'
  if (os === 'Android') return 'android'
  // "Add to Dock" exists in Safari 17+ only.
  if (browser === 'Safari') return Number(/Version\/(\d+)/.exec(navigator.userAgent)?.[1]) >= 17 ? 'mac' : null
  if (browser === 'Chrome') return 'chrome'
  if (browser === 'Edge') return 'edge'
  if (browser === 'Opera') return 'desktop'
  // Desktop Firefox cannot install web apps.
  return null
}

function getMode(): InstallMode {
  if (installed || isStandalone()) return null
  return deferred ? 'prompt' : manualMode()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** `mode` says whether and how to offer installation; `prompt` opens the browser's own install dialog. */
export function useInstall() {
  const mode = useSyncExternalStore(subscribe, getMode)
  const prompt = useCallback(async () => {
    const e = deferred
    if (!e) return
    await e.prompt()
    // A prompt event can be used once. If the user dismissed it, the browser fires a new one later.
    deferred = null
    emit()
  }, [])
  return { mode, prompt, env }
}
