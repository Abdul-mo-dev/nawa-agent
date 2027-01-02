// Modified for Nawa: product branding and upgrade compatibility.
import React from 'react'
import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang } from '@nawa/i18n'
import { AppFrame } from './AppFrame'
import { LocaleProvider } from './locale'
import '@nawa/ui/tokens.css'
import '@nawa/ui/screentip.css'
import '@nawa/ui/dropdown.css'
import '@nawa/ui/ai-panel-prefs.css'
import '@nawa/ui/ui-direction.css'
import './shell.css'
import './tabbar.css'
import { applyAiPanelPrefs, DEFAULT_AI_PANEL_PREFS, installScreenTips } from '@nawa/ui'
import { initializeAppearancePreferences } from './appearance/appearance-store'
import { isSettingsWindowLocation } from '../../shared/settings-window-api'

installScreenTips()

// macOS shell window is created with vibrancy; a transparent body lets the
// editor views' translucent regions (e.g. slides thumbnail pane) show it.
// The Settings window shares the main window's chrome (hidden title bar) but
// paints its own surface, so it takes the platform class without 'vib'.
const IS_MAC = navigator.platform.toLowerCase().includes('mac')
const isSettings = isSettingsWindowLocation(location.hash)
if (IS_MAC && !isSettings) document.body.classList.add('vib')
// non-mac: the tab strip doubles as the title bar and renders the window controls
document.body.classList.add(IS_MAC ? 'mac' : 'overlay-title-bar')

// resolve the persisted language, first-run flag, and theme before first paint
// so the UI never flashes (home showing briefly before the onboarding overlay)
void Promise.all([
  window.aiOffice.getLanguage(),
  // if the flag is unreadable, skip onboarding rather than block the home screen
  isSettings ? Promise.resolve(true) : window.aiOffice.onboardingSeen().catch(() => true),
  window.aiOffice.getTheme().catch(() => 'system' as const),
  window.aiOffice.getAiPanelPrefs().catch(() => DEFAULT_AI_PANEL_PREFS),
  initializeAppearancePreferences(),
]).then(([lang, onboardingSeen, theme, aiPanelPrefs]) => {
  document.documentElement.lang = htmlLang(lang)
  document.documentElement.dir = htmlDir(lang)
  applyAiPanelPrefs(aiPanelPrefs)
  window.aiOffice.onAiPanelPrefsChanged(applyAiPanelPrefs)
  // apply theme attribute before first paint to avoid flash
  if (theme !== 'system') {
    document.documentElement.setAttribute('data-theme', theme)
  }
  window.aiOffice.onThemeChanged((next) => {
    if (next === 'system') document.documentElement.removeAttribute('data-theme')
    else document.documentElement.setAttribute('data-theme', next)
  })
  // The manual tab is the same bundle branched on ?mode=help: no onboarding,
  // no home state, just the searchable topic browser (issue #1520).
  //
  // Split, though: this entry chunk is parsed on every launch whatever the tab
  // is, and the screen plus its stylesheet are only ever wanted on the other
  // one. A static import meant Home's first paint paid for a manual nobody had
  // opened.
  const isHelp = new URLSearchParams(location.search).get('mode') === 'help'
  const HelpScreen = React.lazy(() =>
    import('./i18n/help/HelpScreen').then((m) => ({ default: m.HelpScreen })),
  )
  const SettingsWindow = React.lazy(() =>
    import('./SettingsWindow').then((m) => ({ default: m.SettingsWindow })),
  )
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <LocaleProvider initial={lang}>
        {isSettings ? (
          <React.Suspense fallback={<div className="boot" />}>
            <SettingsWindow />
          </React.Suspense>
        ) : isHelp ? (
          <React.Suspense fallback={<div className="boot" />}>
            <HelpScreen />
          </React.Suspense>
        ) : (
          <AppFrame initialOnboardingSeen={onboardingSeen} />
        )}
      </LocaleProvider>
    </React.StrictMode>,
  )
})
