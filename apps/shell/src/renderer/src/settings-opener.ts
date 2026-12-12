import type { Lang } from '@nawa/i18n'
import {
  isSettingsWindowLocation,
  parseSettingsTarget,
  type SettingsTarget,
} from '../../shared/settings-window-api'

const WINDOW_NAME = 'nawa-settings'
let popup: Window | null = null
let popupReady = false
let pendingTarget: SettingsTarget | undefined
let stopListening: (() => void) | undefined

class SettingsOpenError extends Error {
  constructor(readonly code: 'blocked' | 'unavailable' | 'invalid-target') {
    super(code)
  }
}

export function settingsWindowError(error: unknown, lang: Lang): string {
  const blocked = error instanceof SettingsOpenError && error.code === 'blocked'
  if (lang === 'ja')
    return blocked
      ? '設定ウィンドウがブラウザーにブロックされました。このサイトのポップアップを許可してから、もう一度「設定」を選んでください。'
      : '設定ウィンドウを開けませんでした。もう一度「設定」を選んでください。'
  if (lang === 'ar')
    return blocked
      ? 'حظر المتصفح نافذة الإعدادات. اسمح بالنوافذ المنبثقة لهذا الموقع، ثم اختر «الإعدادات» مجددًا.'
      : 'تعذر فتح نافذة الإعدادات. اختر «الإعدادات» مجددًا للمحاولة.'
  return blocked
    ? 'Your browser blocked the Settings window. Allow pop-ups for this site, then choose Settings again.'
    : 'Settings could not open. Choose Settings again to retry.'
}

function reusablePopup(current: Window, url: URL, allowStarting = true): boolean {
  if (current.closed) return false
  try {
    // A second click can arrive while the first window is still booting.
    if (allowStarting && !popupReady && current.location.href === 'about:blank') return true
    return (
      current.location.origin === url.origin &&
      current.location.pathname === url.pathname &&
      isSettingsWindowLocation(current.location.hash)
    )
  } catch {
    // Never send a settings request to a window that navigated to another origin.
    return false
  }
}

/** Keep Settings outside the workspace, including when previewing Nawa in a browser. */
export async function openSettingsWindow(target?: SettingsTarget): Promise<void> {
  const validated = target === undefined ? undefined : parseSettingsTarget(target)
  if (validated === null) throw new SettingsOpenError('invalid-target')
  if (window.nawaSettingsWindow) {
    // A native failure stays visible; a second settings surface would hide the failure.
    await window.nawaSettingsWindow.open(validated)
    return
  }

  const url = new URL(window.location.href)
  if (!['http:', 'https:'].includes(url.protocol)) throw new SettingsOpenError('unavailable')
  const query = new URLSearchParams()
  if (validated) {
    query.set('section', validated.section)
    if (validated.block) query.set('block', validated.block)
  }
  url.hash = 'settings' + (query.size ? '?' + query.toString() : '')

  if (popup && reusablePopup(popup, url)) {
    if (validated) {
      if (popupReady)
        popup.postMessage({ type: 'nawa:settings-target', target: validated }, url.origin)
      else pendingTarget = validated
    }
    popup.focus()
    return
  }

  stopListening?.()
  popup = null
  popupReady = false
  pendingTarget = undefined
  // Do not defer this call: browsers require the original button's user gesture.
  // An empty URL retrieves an existing named window without navigating away
  // from its draft, even after the workspace renderer has reloaded.
  const opened = window.open('', WINDOW_NAME, 'popup,width=1100,height=800,resizable,scrollbars')
  if (!opened) throw new SettingsOpenError('blocked')
  popup = opened
  const ready = (event: MessageEvent) => {
    if (
      event.origin !== url.origin ||
      event.source !== opened ||
      !event.data ||
      event.data.type !== 'nawa:settings-ready' ||
      !reusablePopup(opened, url)
    )
      return
    popupReady = true
    if (pendingTarget) {
      opened.postMessage({ type: 'nawa:settings-target', target: pendingTarget }, url.origin)
      pendingTarget = undefined
    }
    stopListening?.()
    stopListening = undefined
  }
  window.addEventListener('message', ready)
  stopListening = () => window.removeEventListener('message', ready)
  if (reusablePopup(opened, url, false)) {
    pendingTarget = validated
    opened.postMessage({ type: 'nawa:settings-ready-request' }, url.origin)
  } else opened.location.replace(url.toString())
  opened.focus()
}
