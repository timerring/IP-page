import { Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { LOCALES, useI18n, type Key, type Locale } from '../i18n'
import InstallButton from './InstallButton'
import { cx } from './ui'

type NavItem = { to: string; label: Key; title: Key }

/** Two fixed rows on desktop: connection self-checks first, detection & lookup tools second */
const NAV_ROWS: NavItem[][] = [
  [
    { to: '/', label: 'nav.home', title: 'nav.home.title' },
    { to: '/leak-check', label: 'nav.leak', title: 'nav.leak.title' },
    { to: '/split-tunnel', label: 'nav.split', title: 'nav.split.title' },
    { to: '/multi', label: 'nav.multi', title: 'nav.multi.title' },
    { to: '/cdn-node-lookup', label: 'nav.cdn', title: 'nav.cdn.title' },
    { to: '/dns-exit-lookup', label: 'nav.dns', title: 'nav.dns.title' },
    { to: '/stun', label: 'nav.stun', title: 'nav.stun.title' },
    { to: '/latency', label: 'nav.latency', title: 'nav.latency.title' },
    { to: '/cloud-latency', label: 'nav.cloudLat', title: 'nav.cloudLat.title' },
    { to: '/speed-test', label: 'nav.speed', title: 'nav.speed.title' },
    { to: '/connection-security', label: 'nav.sec', title: 'nav.sec.title' },
  ],
  [
    { to: '/adblock-test', label: 'nav.adblock', title: 'nav.adblock.title' },
    { to: '/fingerprint', label: 'nav.fp', title: 'nav.fp.title' },
    { to: '/persona', label: 'nav.persona', title: 'nav.persona.title' },
    { to: '/dns-compare', label: 'nav.dnsCmp', title: 'nav.dnsCmp.title' },
    { to: '/query', label: 'nav.query', title: 'nav.query.title' },
    { to: '/whois', label: 'nav.whois', title: 'nav.whois.title' },
    { to: '/certs', label: 'nav.certs', title: 'nav.certs.title' },
    { to: '/asn', label: 'nav.asn', title: 'nav.asn.title' },
    { to: '/ip-calc', label: 'nav.calc', title: 'nav.calc.title' },
    { to: '/ip-ranges', label: 'nav.ranges', title: 'nav.ranges.title' },
    { to: '/mac-lookup', label: 'nav.mac', title: 'nav.mac.title' },
    { to: '/mail-check', label: 'nav.mail', title: 'nav.mail.title' },
    { to: '/mail-headers', label: 'nav.mailHdr', title: 'nav.mailHdr.title' },
    { to: '/outages', label: 'nav.outages', title: 'nav.outages.title' },
    { to: '/censorship', label: 'nav.cen', title: 'nav.cen.title' },
    { to: '/headers', label: 'nav.hdr', title: 'nav.hdr.title' },
  ],
]
const NAV = NAV_ROWS.flat()

function LanguageSelect() {
  const { locale, setLocale, t } = useI18n()
  return (
    <label className="relative flex shrink-0 items-center rounded-full text-gray-600 hover:bg-gray-100" title={t('nav.language')}>
      <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-2.5 size-4" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden>
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z" />
      </svg>
      <select
        aria-label={t('nav.language')}
        value={locale}
        onChange={(e) => setLocale(e.target.value as Locale)}
        className="cursor-pointer appearance-none bg-transparent py-1.5 pr-3 pl-8 text-sm outline-none"
      >
        {LOCALES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.name}
          </option>
        ))}
      </select>
    </label>
  )
}

function Nav() {
  const { t } = useI18n()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [pathname])
  const current = NAV.find((n) => n.to === pathname)

  const linkCls = ({ isActive }: { isActive: boolean }) =>
    cx(
      'rounded-full px-3.5 py-1.5 text-sm whitespace-nowrap transition-colors',
      isActive ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-600 hover:text-gray-900',
    )

  return (
    <nav className="sticky top-0 z-20 px-4 pt-4" role="navigation">
      <div className="mx-auto max-w-6xl rounded-2xl border border-gray-200 bg-white/85 px-2 py-1.5 shadow-sm backdrop-blur">
        <div className="flex items-center gap-1">
          <div className="hidden flex-1 flex-col gap-0.5 lg:flex">
            {NAV_ROWS.map((row, i) => (
              <div key={i} className="flex flex-wrap items-center gap-0.5">
                {row.map((n) => (
                  <NavLink key={n.to} to={n.to} end className={linkCls}>
                    {t(n.label)}
                  </NavLink>
                ))}
              </div>
            ))}
          </div>
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center justify-between gap-1 rounded-full px-3.5 py-1.5 text-sm font-semibold lg:hidden"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
          >
            <span className="truncate">{current ? t(current.label) : t('nav.menu')}</span>
            <svg viewBox="0 0 24 24" className={cx('size-4 shrink-0 transition-transform', open && 'rotate-180')} fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m19.5 8.25-7.5 7.5-7.5-7.5" /></svg>
          </button>
          <InstallButton />
          <LanguageSelect />
        </div>
        {open && (
          <div className="flex flex-col gap-0.5 border-t border-gray-100 pt-1.5 pb-1 lg:hidden">
            {NAV_ROWS.map((row, i) => (
              <div key={i} className={cx('flex flex-col gap-0.5', i > 0 && 'mt-1 border-t border-gray-100 pt-1.5')}>
                {row.map((n) => (
                  <NavLink key={n.to} to={n.to} end className={linkCls}>
                    {t(n.label)}
                  </NavLink>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </nav>
  )
}

export default function Layout() {
  const { t } = useI18n()
  const { pathname } = useLocation()
  useEffect(() => {
    const cur = NAV.find((n) => n.to === pathname)
    document.title = `${t(cur ? cur.title : 'notFound.title')} · IP Page`
  }, [pathname, t])

  return (
    <div className="flex min-h-dvh flex-col">
      <Nav />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-8 pb-12" role="main" data-screenshot-root>
        <Suspense fallback={<div className="py-20 text-center text-sm text-gray-400">{t('common.loading')}</div>}>
          <Outlet />
        </Suspense>
      </main>
      <footer className="border-t border-gray-200 py-5 text-center text-xs text-gray-500">
        © {new Date().getFullYear()} IP Page · {t('common.footer')}
      </footer>
    </div>
  )
}
