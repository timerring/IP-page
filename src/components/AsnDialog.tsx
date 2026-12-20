import { Suspense, lazy, useEffect } from 'react'
import { useI18n } from '../i18n'
import { Skeleton } from './ui'

const AsnInfo = lazy(() => import('./AsnInfo'))

/** Modal wrapper around AsnInfo; the RIPEstat code is only loaded when it is first opened */
export default function AsnDialog({ ip, onClose }: { ip: string; onClose: () => void }) {
  const { t } = useI18n()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = overflow
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-gray-900/40 p-4 sm:py-10" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="asn-dialog-title"
        className="w-full max-w-3xl rounded-xl border border-gray-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-3">
          <h2 id="asn-dialog-title" className="min-w-0 text-base font-semibold">
            {t('asn.title')} <span className="font-mono text-sm font-normal break-all text-gray-500">{ip}</span>
          </h2>
          <button type="button" onClick={onClose} aria-label={t('asn.close')} className="rounded-full p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900">
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <div className="p-5">
          <Suspense fallback={<Skeleton w="60%" />}>
            <AsnInfo ip={ip} />
          </Suspense>
        </div>
      </div>
    </div>
  )
}
