import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../i18n'
import { useInstall, type Env, type InstallMode } from '../lib/pwa'

/** iOS share glyph, shown inline in the instructions so the button is recognisable */
function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" className="mx-0.5 inline size-4 align-text-bottom text-blue-600" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden>
      <path d="M12 15V3m0 0L8 7m4-4 4 4M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
    </svg>
  )
}

type ManualMode = Exclude<InstallMode, 'prompt' | null>

function HowToDialog({ mode, env, onClose }: { mode: ManualMode; env: Env; onClose: () => void }) {
  const { t } = useI18n()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Portalled to <body>: the nav bar's backdrop-filter would otherwise become the containing block of this fixed overlay.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/40 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-dialog-title"
        className="w-full max-w-sm rounded-xl border border-gray-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-3">
          <h2 id="install-dialog-title" className="text-base font-semibold">{t('pwa.title')}</h2>
          <button type="button" onClick={onClose} aria-label={t('pwa.close')} className="rounded-full p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900">
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <div className="px-5 py-4 text-sm text-gray-700">
          {env.browser && env.os && (
            <p className="mb-3 inline-block rounded-md bg-gray-100 px-2 py-1 text-xs text-gray-600">
              {t('pwa.detected', { browser: env.browser, os: env.os })}
            </p>
          )}
          {mode === 'inapp' ? (
            <p>{t('pwa.inapp', { app: env.browser })}</p>
          ) : (
            <>
              <p className="text-gray-500">{t('pwa.intro')}</p>
              <ol className="mt-3 list-decimal space-y-2 pl-5">
                {mode === 'ios' ? (
                  <>
                    <li>{t('pwa.ios.step1')} <ShareIcon /></li>
                    <li>{t('pwa.ios.step2')}</li>
                    <li>{t('pwa.ios.step3')}</li>
                  </>
                ) : (
                  <>
                    <li>{t(`pwa.${mode}.step1`)}</li>
                    <li>{t(`pwa.${mode}.step2`)}</li>
                  </>
                )}
              </ol>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Nav button that installs the site as an app; renders nothing when it is installed or cannot be. */
export default function InstallButton() {
  const { t } = useI18n()
  const { mode, prompt, env } = useInstall()
  const [howTo, setHowTo] = useState(false)
  if (!mode) return null

  return (
    <>
      <button
        type="button"
        onClick={() => (mode === 'prompt' ? void prompt() : setHowTo(true))}
        className="flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm whitespace-nowrap text-gray-600 hover:bg-gray-100 hover:text-gray-900"
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden>
          <path d="M12 4v11m0 0-4-4m4 4 4-4M5 19h14" />
        </svg>
        {t('pwa.install')}
      </button>
      {howTo && mode !== 'prompt' && <HowToDialog mode={mode} env={env} onClose={() => setHowTo(false)} />}
    </>
  )
}
