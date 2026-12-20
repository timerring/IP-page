import { useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useI18n, type Label } from '../i18n'
import { flagEmoji } from '../lib/ip'
import { saveScreenshot } from '../lib/screenshot'

export function cx(...c: Array<string | false | null | undefined>) {
  return c.filter(Boolean).join(' ')
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="mb-6">
      <div className="flex items-start justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
        <ScreenshotButton />
      </div>
      {children && <p className="mt-2 text-sm leading-relaxed text-gray-500">{children}</p>}
    </header>
  )
}

/**
 * Saves the surrounding `data-screenshot-root` element (the page content, see Layout) as a PNG.
 * The button itself is left out of the picture.
 */
export function ScreenshotButton() {
  const { t } = useI18n()
  const { pathname } = useLocation()
  const ref = useRef<HTMLButtonElement>(null)
  const [state, setState] = useState<'idle' | 'busy' | 'ok' | 'error'>('idle')

  const onClick = async () => {
    const root = ref.current?.closest<HTMLElement>('[data-screenshot-root]')
    if (!root || state === 'busy') return
    setState('busy')
    let next: 'ok' | 'error' = 'ok'
    try {
      const page = pathname.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home'
      await saveScreenshot(root, `ip-page-${page}`)
    } catch {
      next = 'error'
    }
    setState(next)
    setTimeout(() => setState('idle'), next === 'ok' ? 1200 : 3000)
  }

  const text = state === 'error' ? t('common.screenshotFailed') : t('common.screenshot')
  return (
    <button
      ref={ref}
      type="button"
      data-screenshot-exclude
      aria-label={text}
      title={text}
      disabled={state === 'busy'}
      onClick={onClick}
      className={cx(
        'mt-0.5 shrink-0 rounded-lg border border-gray-200 p-2 hover:bg-gray-50 disabled:cursor-wait',
        state === 'error' ? 'text-red-500' : 'text-gray-500 hover:text-gray-900',
      )}
    >
      {state === 'busy' ? (
        <svg viewBox="0 0 24 24" className="size-4 animate-spin" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" /></svg>
      ) : state === 'ok' ? (
        <svg viewBox="0 0 20 20" className="size-4 text-emerald-600" fill="currentColor" aria-hidden><path d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z" /></svg>
      ) : (
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h1.6a1 1 0 0 0 .8-.4l.9-1.2a1 1 0 0 1 .8-.4h4.8a1 1 0 0 1 .8.4l.9 1.2a1 1 0 0 0 .8.4h1.6A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-9Z" />
          <circle cx="12" cy="13" r="3.25" />
        </svg>
      )}
    </button>
  )
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cx(
        'rounded-xl border border-gray-200 bg-white shadow-xs',
        className,
      )}
    >
      {children}
    </div>
  )
}

export type TagKind = 'domestic' | 'international' | 'ai' | 'nsfw' | 'crypto' | 'static' | 'v4' | 'v6'

const TAGS: Record<TagKind, { label: Label; cls: string }> = {
  domestic: { label: ['tag.domestic'], cls: 'bg-indigo-50 text-indigo-700 ring-indigo-200' },
  international: { label: ['tag.international'], cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  ai: { label: 'AI', cls: 'bg-violet-50 text-violet-700 ring-violet-200' },
  nsfw: { label: 'NSFW', cls: 'bg-rose-50 text-rose-700 ring-rose-200' },
  crypto: { label: 'Crypto', cls: 'bg-amber-50 text-amber-700 ring-amber-200' },
  static: { label: 'Static', cls: 'bg-sky-50 text-sky-700 ring-sky-200' },
  v4: { label: 'IPv4', cls: 'bg-gray-50 text-gray-600 ring-gray-200' },
  v6: { label: 'IPv6', cls: 'bg-gray-50 text-gray-600 ring-gray-200' },
}

export function Tag({ kind }: { kind: TagKind }) {
  const { label } = useI18n()
  const t = TAGS[kind]
  return (
    <span className={cx('inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ring-1 ring-inset', t.cls)}>
      {label(t.label)}
    </span>
  )
}

export function Skeleton({ w = '8rem', h = '1em', className }: { w?: string; h?: string; className?: string }) {
  return <span className={cx('skeleton', className)} style={{ width: w, height: h }} />
}

export function Flag({ cc, className }: { cc?: string | null; className?: string }) {
  if (!cc) return null
  return (
    <span className={cx('mr-1.5 inline-block align-[-1px]', className)} title={cc.toUpperCase()} aria-hidden>
      {flagEmoji(cc)}
    </span>
  )
}

export function CopyButton({ text, className }: { text: string; className?: string }) {
  const { t } = useI18n()
  const [ok, setOk] = useState(false)
  return (
    <button
      type="button"
      aria-label={t('common.copyAria')}
      title={t('common.copy')}
      className={cx('rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700', className)}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setOk(true)
          setTimeout(() => setOk(false), 1200)
        } catch {
          /* ignore */
        }
      }}
    >
      {ok ? (
        <svg viewBox="0 0 20 20" className="size-3.5" fill="currentColor"><path d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z" /></svg>
      ) : (
        <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" /></svg>
      )}
    </button>
  )
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm select-none">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx(
          'relative h-5 w-9 rounded-full transition-colors',
          checked ? 'bg-blue-600' : 'bg-gray-200',
        )}
      >
        <span
          className={cx(
            'absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform',
            checked && 'translate-x-4',
          )}
        />
      </button>
    </label>
  )
}

export function ErrorText({ children }: { children?: ReactNode }) {
  const { t } = useI18n()
  return <span className="text-red-500">{children ?? t('common.failed')}</span>
}

/** Amber hint shown when a request was most likely blocked by an ad-blocking extension */
export function BlockedHint({ title }: { title?: string }) {
  const { t } = useI18n()
  return (
    <span className="font-sans text-xs text-amber-600" title={title}>
      {t('common.blocked')}
    </span>
  )
}

/** 表格外壳：横向可滚动 */
export function Table({ head, children }: { head: Array<{ label: ReactNode; minW?: number }>; children: ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left">
              {head.map((h, i) => (
                <th key={i} className="px-4 py-2.5 font-semibold whitespace-nowrap" style={h.minW ? { minWidth: h.minW } : undefined}>
                  {h.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">{children}</tbody>
        </table>
      </div>
    </Card>
  )
}

export const td = 'px-4 py-2.5 whitespace-nowrap align-middle'
