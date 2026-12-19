import { Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { cx } from './ui'

export const NAV = [
  { to: '/', label: '本机 IP 查询', title: '查看我的 IP 地址' },
  { to: '/split-tunnel', label: '网站分流测试', title: '网站分流测试' },
  { to: '/multi', label: '多出口 IP 查询', title: '多出口策略路由 IP 查询' },
  { to: '/cdn-node-lookup', label: 'CDN 命中节点', title: 'CDN 命中节点查询' },
  { to: '/dns-exit-lookup', label: 'DNS 出口查询', title: 'DNS 出口查询' },
  { to: '/stun', label: 'WebRTC UDP', title: 'WebRTC (UDP) IP 查询' },
  { to: '/query', label: 'IP 洞察', title: 'IP 洞察' },
]

function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])
  return (
    <button
      type="button"
      aria-label="切换暗色模式"
      title="切换暗色模式"
      onClick={() => {
        const next = !dark
        setDark(next)
        try {
          localStorage.setItem('color-scheme', next ? 'dark' : 'light')
        } catch {
          /* ignore */
        }
      }}
      className="flex size-9 shrink-0 items-center justify-center rounded-full text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
    >
      {dark ? (
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
      ) : (
        <svg viewBox="0 0 24 24" className="size-4" fill="currentColor"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" /></svg>
      )}
    </button>
  )
}

function Nav() {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [pathname])
  const current = NAV.find((n) => n.to === pathname)

  const linkCls = ({ isActive }: { isActive: boolean }) =>
    cx(
      'rounded-full px-3.5 py-1.5 text-sm whitespace-nowrap transition-colors',
      isActive
        ? 'bg-gray-100 font-semibold text-gray-900 dark:bg-gray-800 dark:text-white'
        : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white',
    )

  return (
    <nav className="sticky top-0 z-20 px-4 pt-4" role="navigation">
      <div className="mx-auto max-w-6xl rounded-2xl border border-gray-200 bg-white/85 px-2 py-1.5 shadow-sm backdrop-blur dark:border-gray-800 dark:bg-gray-900/85">
        <div className="flex items-center gap-1">
          <div className="hidden flex-1 flex-wrap items-center gap-0.5 lg:flex">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end className={linkCls}>
                {n.label}
              </NavLink>
            ))}
          </div>
          <button
            type="button"
            className="flex flex-1 items-center justify-between rounded-full px-3.5 py-1.5 text-sm font-semibold lg:hidden"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
          >
            <span>{current?.label ?? '导航'}</span>
            <svg viewBox="0 0 24 24" className={cx('size-4 transition-transform', open && 'rotate-180')} fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m19.5 8.25-7.5 7.5-7.5-7.5" /></svg>
          </button>
          <ThemeToggle />
        </div>
        {open && (
          <div className="flex flex-col gap-0.5 border-t border-gray-100 pt-1.5 pb-1 lg:hidden dark:border-gray-800">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end className={linkCls}>
                {n.label}
              </NavLink>
            ))}
          </div>
        )}
      </div>
    </nav>
  )
}

export default function Layout() {
  const { pathname } = useLocation()
  useEffect(() => {
    const cur = NAV.find((n) => n.to === pathname)
    document.title = cur ? `${cur.title} · IP Page` : '页面不存在 · IP Page'
  }, [pathname])

  return (
    <div className="flex min-h-dvh flex-col">
      <Nav />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-8 pb-12" role="main">
        <Suspense fallback={<div className="py-20 text-center text-sm text-gray-400">加载中…</div>}>
          <Outlet />
        </Suspense>
      </main>
      <footer className="border-t border-gray-200 py-5 text-center text-xs text-gray-500 dark:border-gray-800 dark:text-gray-400">
        © {new Date().getFullYear()} IP Page · 数据来自各第三方公开接口，仅供参考
      </footer>
    </div>
  )
}
