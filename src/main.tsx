import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { detectLocale, loadMessages } from './i18n'
import { I18nProvider } from './i18n/Provider'

const locale = detectLocale()
document.documentElement.lang = locale

// Load the dictionary before the first render so the page never flashes in the wrong language.
loadMessages(locale).then((messages) =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <I18nProvider initial={locale} messages={messages}>
        <App />
      </I18nProvider>
    </StrictMode>,
  ),
)
