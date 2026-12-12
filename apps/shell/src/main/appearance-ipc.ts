import { app, ipcMain, webContents, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { rendererUrl } from '@nawa/electron-utils/renderer-scheme'
import {
  APPEARANCE_PREFERENCES_CHANGED,
  GET_EDITOR_APPEARANCE_PREFERENCES,
  sameAppearancePreferences,
} from '../shared/appearance-preferences'
import { HOME_CHANNELS } from '../shared/home-api'
import { AppearancePreferencesService } from './appearance-preferences'

export function registerAppearanceIpc(options: {
  settingsPath(): string
  isHomeSender(sender: WebContents): boolean
  isSettingsSender?(sender: WebContents): boolean
  isEditorSender?(sender: WebContents): boolean
  assertSender(sender: WebContents): void
}): void {
  const service = new AppearancePreferencesService(options.settingsPath)
  const shellUrl = new URL(
    (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) ||
      pathToFileURL(join(__dirname, '../renderer/index.html')).href,
  )
  shellUrl.hash = ''
  const editorUrls = new Set(
    (['docs', 'sheets', 'slides', 'pdf', 'markdown', 'html'] as const).map((host) => {
      const url = new URL(rendererUrl(process.env[`${host.toUpperCase()}_RENDERER_URL`], host))
      url.hash = ''
      url.search = ''
      return url.href
    }),
  )
  const trusted = (sender: WebContents) =>
    !sender.isDestroyed() &&
    (options.isHomeSender(sender) || options.isSettingsSender?.(sender)) &&
    sender.mainFrame.url.split('#')[0] === shellUrl.href
  const trustedEditor = (sender: WebContents) => {
    if (sender.isDestroyed() || !options.isEditorSender?.(sender)) return false
    try {
      const url = new URL(sender.mainFrame.url)
      url.hash = ''
      url.search = ''
      if (!editorUrls.has(url.href)) return false
      options.assertSender(sender)
      return true
    } catch {
      return false
    }
  }
  const assertAccess = (event: IpcMainInvokeEvent) => {
    if (event.senderFrame !== event.sender.mainFrame || !trusted(event.sender))
      throw new Error('Appearance settings are available only in the main application frame.')
    options.assertSender(event.sender)
  }
  ipcMain.handle(HOME_CHANNELS.getAppearancePreferences, (event) => {
    assertAccess(event)
    return service.get()
  })
  ipcMain.handle(GET_EDITOR_APPEARANCE_PREFERENCES, (event) => {
    if (event.senderFrame !== event.sender.mainFrame || !trustedEditor(event.sender))
      throw new Error('Appearance preferences are available only in a registered editor frame.')
    return service.get()
  })
  ipcMain.handle(HOME_CHANNELS.setAppearancePreferences, (event, patch: unknown) => {
    assertAccess(event)
    const previous = service.get()
    const next = service.set(patch)
    if (!sameAppearancePreferences(previous, next)) {
      for (const contents of webContents.getAllWebContents()) {
        if (!trusted(contents) && !trustedEditor(contents)) continue
        try {
          contents.send(APPEARANCE_PREFERENCES_CHANGED, next)
        } catch {
          // A view can close between enumeration and delivery. The saved value
          // still succeeds and will be read when that view is opened again.
        }
      }
    }
    return next
  })
}
