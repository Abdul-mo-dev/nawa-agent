// Modified for Nawa: product branding and upgrade compatibility.
import '@nawa/ui/brand-storage'
import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@nawa/i18n'
import App from './App'
import { PresentView } from './PresentView'
import { LocaleProvider } from './i18n/locale'
import type { UiTheme } from '../shared/ipc'
import { applyAiPanelPrefs, installScreenTips } from '@nawa/ui'
import '@nawa/ui/tokens.css'
import '@nawa/ui/screentip.css'
import '@nawa/ui/ai-model-picker.css'
import '@nawa/ui/ai-queue-strip.css'
import '@nawa/ui/dropdown.css'
import '@nawa/ui/find-panel.css'
import '@nawa/ui/color-picker.css'
import '@nawa/ui/ribbon-collapse.css'
import '@nawa/ui/ai-panel-prefs.css'
import '@nawa/ui/ui-direction.css'
import '@nawa/ui/ai-scope-quote.css'
import '@nawa/ui/image-dialogs.css'
import './styles.css'

installScreenTips()

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

void (async () => {
  const [lang, theme] = await Promise.all([
    window.htmlApi.getLanguage().catch(() => 'en' as const),
    window.htmlApi.getTheme().catch(() => 'system' as const),
  ])
  document.documentElement.lang = htmlLang(lang as Lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  window.htmlApi.onThemeChanged(applyTheme)
  await window.htmlApi
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.htmlApi?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  // a present tab/window (opened by Present → New tab) renders only its owner's preview
  const params = new URLSearchParams(location.search)
  const present = params.has('present')
  createRoot(document.getElementById('root')!).render(
    <LocaleProvider initial={lang}>
      {present ? <PresentView title={params.get('title') ?? ''} /> : <App />}
    </LocaleProvider>,
  )
})()
