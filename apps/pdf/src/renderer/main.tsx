// Modified for Nawa: product branding and upgrade compatibility.
import '@nawa/ui/brand-storage'
import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@nawa/i18n'
import App from './App'
import { LocaleProvider } from './i18n/locale'
import type { UiTheme } from '../shared/ipc'
import '@nawa/ui/tokens.css'
import '@nawa/ui/screentip.css'
import '@nawa/ui/ai-model-picker.css'
import '@nawa/ui/ai-queue-strip.css'
import '@nawa/ui/color-picker.css'
import '@nawa/ui/dropdown.css'
import '@nawa/ui/ribbon-collapse.css'
import '@nawa/ui/markdown.css'
import '@nawa/ui/ai-panel-prefs.css'
import '@nawa/ui/ui-direction.css'
import '@nawa/ui/ai-scope-quote.css'
import './styles.css'
import { applyAiPanelPrefs, installScreenTips } from '@nawa/ui'

installScreenTips()

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

void (async () => {
  const [lang, theme] = await Promise.all([
    window.pdfApi.getLanguage().catch(() => 'en' as const),
    window.pdfApi.getTheme().catch(() => 'system' as const),
  ])
  document.documentElement.lang = htmlLang(lang as Lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  window.pdfApi.onThemeChanged(applyTheme)
  await window.pdfApi
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.pdfApi?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  createRoot(document.getElementById('root')!).render(
    <LocaleProvider initial={lang}>
      <App />
    </LocaleProvider>,
  )
})()
