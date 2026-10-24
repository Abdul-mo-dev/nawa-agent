// Modified for Nawa: product branding and upgrade compatibility.
import '@nawa/ui/brand-storage'
import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@nawa/i18n'
import App from './App'
import { LocaleProvider } from './i18n/locale'
import type { DocTheme, UiTheme } from '../shared/ipc'
import '@nawa/ui/tokens.css'
import '@nawa/ui/screentip.css'
import '@nawa/ui/ai-model-picker.css'
import '@nawa/ui/ai-queue-strip.css'
import '@nawa/ui/dropdown.css'
import '@nawa/ui/find-panel.css'
import '@nawa/ui/ribbon-collapse.css'
import '@nawa/ui/markdown.css'
import '@nawa/ui/ai-panel-prefs.css'
import '@nawa/ui/ui-direction.css'
import '@nawa/ui/ai-scope-quote.css'
import '@nawa/ui/image-viewer.css'
import 'katex/dist/katex.min.css'
import './styles.css'
import { applyAiPanelPrefs, installScreenTips } from '@nawa/ui'

installScreenTips()

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

function applyDocumentTheme(theme: DocTheme): void {
  // data-doc-theme drives the preview paper (genoffice#1811); absent means 'follow' the UI theme
  if (theme === 'follow') document.documentElement.removeAttribute('data-doc-theme')
  else document.documentElement.setAttribute('data-doc-theme', theme)
}

void (async () => {
  const [lang, theme, docTheme] = await Promise.all([
    window.markdownApi.getLanguage().catch(() => 'en' as const),
    window.markdownApi.getTheme().catch(() => 'system' as const),
    window.markdownApi.getDocumentTheme?.().catch(() => 'follow' as const),
  ])
  document.documentElement.lang = htmlLang(lang as Lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  applyDocumentTheme(docTheme ?? 'follow')
  window.markdownApi.onThemeChanged(applyTheme)
  window.markdownApi.onDocumentThemeChanged?.(applyDocumentTheme)
  await window.markdownApi
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.markdownApi?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  createRoot(document.getElementById('root')!).render(
    <LocaleProvider initial={lang}>
      <App />
    </LocaleProvider>,
  )
})()
