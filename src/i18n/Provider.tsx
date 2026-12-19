import { Fragment, useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { I18nContext, format, loadMessages, regionName, saveLocale, type I18n, type Key, type Label, type Locale, type Messages } from '.'

export function I18nProvider({ initial, messages: initialMessages, children }: { initial: Locale; messages: Messages; children: ReactNode }) {
  const [state, setState] = useState({ locale: initial, messages: initialMessages })
  const pending = useRef<Locale | null>(null)

  const setLocale = useCallback((l: Locale) => {
    pending.current = l
    saveLocale(l)
    loadMessages(l).then((messages) => {
      // ignore stale loads if the user switched again in the meantime
      if (pending.current !== l) return
      document.documentElement.lang = l
      setState({ locale: l, messages })
    })
  }, [])

  const value = useMemo<I18n>(() => {
    const { locale, messages } = state
    const t = (key: Key, vars?: Record<string, string | number>) => format(messages[key] ?? key, vars)
    return {
      locale,
      setLocale,
      t,
      rich: (key, nodes) =>
        (messages[key] ?? key).split(/(\{\w+\})/).map((part, i) => {
          const m = part.match(/^\{(\w+)\}$/)
          return <Fragment key={i}>{m && m[1] in nodes ? nodes[m[1]] : part}</Fragment>
        }),
      label: (l: Label) => (typeof l === 'string' ? l : t(l[0], l[1])),
      region: (cc) => regionName(cc, locale),
    }
  }, [state, setLocale])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}
