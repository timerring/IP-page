import { useState, type ReactNode } from 'react'
import { flagEmoji } from '../lib/ip'

export function cx(...c: Array<string | false | null | undefined>) {
  return c.filter(Boolean).join(' ')
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="mb-6">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
      {children && <p className="mt-2 text-sm leading-relaxed text-gray-500 dark:text-gray-400">{children}</p>}
    </header>
  )
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cx(
        'rounded-xl border border-gray-200 bg-white shadow-xs dark:border-gray-800 dark:bg-gray-900',
        className,
      )}
    >
      {children}
    </div>
  )
}

export type TagKind = 'domestic' | 'international' | 'ai' | 'nsfw' | 'crypto' | 'static' | 'v4' | 'v6'

const TAGS: Record<TagKind, { label: string; cls: string }> = {
  domestic: { label: '国内', cls: 'bg-indigo-50 text-indigo-700 ring-indigo-200 dark:bg-indigo-950 dark:text-indigo-300 dark:ring-indigo-800' },
  international: { label: '国际', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-800' },
  ai: { label: 'AI', cls: 'bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-950 dark:text-violet-300 dark:ring-violet-800' },
  nsfw: { label: 'NSFW', cls: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950 dark:text-rose-300 dark:ring-rose-800' },
  crypto: { label: 'Crypto', cls: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-800' },
  static: { label: 'Static', cls: 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:ring-sky-800' },
  v4: { label: 'IPv4', cls: 'bg-gray-50 text-gray-600 ring-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700' },
  v6: { label: 'IPv6', cls: 'bg-gray-50 text-gray-600 ring-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700' },
}

export function Tag({ kind }: { kind: TagKind }) {
  const t = TAGS[kind]
  return (
    <span className={cx('inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ring-1 ring-inset', t.cls)}>
      {t.label}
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
  const [ok, setOk] = useState(false)
  return (
    <button
      type="button"
      aria-label="复制到剪贴板"
      title="复制"
      className={cx('rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-800 dark:hover:text-gray-200', className)}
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
          checked ? 'bg-blue-600' : 'bg-gray-200 dark:bg-gray-700',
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

export function ErrorText({ children = '获取失败' }: { children?: ReactNode }) {
  return <span className="text-red-500 dark:text-red-400">{children}</span>
}

/** 表格外壳：横向可滚动 */
export function Table({ head, children }: { head: Array<{ label: ReactNode; minW?: number }>; children: ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left dark:border-gray-800 dark:bg-gray-900/60">
              {head.map((h, i) => (
                <th key={i} className="px-4 py-2.5 font-semibold whitespace-nowrap" style={h.minW ? { minWidth: h.minW } : undefined}>
                  {h.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">{children}</tbody>
        </table>
      </div>
    </Card>
  )
}

export const td = 'px-4 py-2.5 whitespace-nowrap align-middle'
