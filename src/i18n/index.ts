import { createContext, useContext, type ReactNode } from 'react'
import type en from './locales/en'

export type Key = keyof typeof en
export type Messages = Record<Key, string>
export type Vars = Record<string, string | number>

/** Text that is either a literal (brand names, hosts…) or a translation key with optional variables. */
export type Label = string | readonly [Key, Vars?]

export const LOCALES = [
  { code: 'en', name: 'English' },
  { code: 'zh-CN', name: '简体中文' },
  { code: 'zh-TW', name: '繁體中文' },
  { code: 'ja', name: '日本語' },
  { code: 'ko', name: '한국어' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'pt', name: 'Português' },
  { code: 'ru', name: 'Русский' },
] as const

export type Locale = (typeof LOCALES)[number]['code']

const LOADERS: Record<Locale, () => Promise<{ default: Messages }>> = {
  en: () => import('./locales/en'),
  'zh-CN': () => import('./locales/zh-CN'),
  'zh-TW': () => import('./locales/zh-TW'),
  ja: () => import('./locales/ja'),
  ko: () => import('./locales/ko'),
  es: () => import('./locales/es'),
  fr: () => import('./locales/fr'),
  de: () => import('./locales/de'),
  pt: () => import('./locales/pt'),
  ru: () => import('./locales/ru'),
}

export const loadMessages = async (l: Locale) => (await LOADERS[l]()).default

const STORAGE_KEY = 'locale'
const isLocale = (s: unknown): s is Locale => LOCALES.some((l) => l.code === s)

/** Map a BCP 47 tag (e.g. "zh-Hant-HK", "pt-BR", "en-US") to a supported locale. */
export function matchLocale(tag: string): Locale | null {
  const t = tag.toLowerCase()
  if (t.startsWith('zh')) return /hant|-tw|-hk|-mo/.test(t) ? 'zh-TW' : 'zh-CN'
  const base = t.split('-')[0]
  return LOCALES.find((l) => l.code === base)?.code ?? null
}

/** Saved choice first, then the browser's preferred languages, then English. */
export function detectLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (isLocale(saved)) return saved
  } catch {
    /* storage unavailable */
  }
  const prefs = navigator.languages?.length ? navigator.languages : [navigator.language]
  for (const p of prefs) {
    const m = p && matchLocale(p)
    if (m) return m
  }
  return 'en'
}

export function saveLocale(l: Locale) {
  try {
    localStorage.setItem(STORAGE_KEY, l)
  } catch {
    /* ignore */
  }
}

export function format(msg: string, vars?: Vars): string {
  return vars ? msg.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : msg
}

export interface I18n {
  locale: Locale
  setLocale: (l: Locale) => void
  t: (key: Key, vars?: Vars) => string
  /** Like t, but placeholders may be React nodes (links etc.). */
  rich: (key: Key, nodes: Record<string, ReactNode>) => ReactNode[]
  label: (l: Label) => string
  /** Country/region code → localized name. */
  region: (cc: string) => string
}

export const I18nContext = createContext<I18n | null>(null)

export function useI18n(): I18n {
  const v = useContext(I18nContext)
  if (!v) throw new Error('useI18n must be used inside <I18nProvider>')
  return v
}

const displayNames = new Map<string, Intl.DisplayNames | null>()
export function regionName(cc: string, locale: Locale): string {
  if (!displayNames.has(locale)) {
    try {
      displayNames.set(locale, new Intl.DisplayNames([locale], { type: 'region' }))
    } catch {
      displayNames.set(locale, null)
    }
  }
  try {
    return displayNames.get(locale)?.of(cc.toUpperCase()) ?? cc
  } catch {
    return cc
  }
}
