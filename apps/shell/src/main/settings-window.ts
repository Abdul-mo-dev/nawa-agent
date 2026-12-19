import {
  app,
  BrowserWindow,
  ipcMain,
  nativeTheme,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron'
import { tabStripOverlay } from './title-bar-overlay'
import { HOME_CHANNELS } from '../shared/home-api'
import {
  SETTINGS_WINDOW_CHANNEL,
  SETTINGS_WINDOW_CLOSE,
  SETTINGS_WINDOW_TARGET,
  SETTINGS_SECTIONS,
  parseSettingsTarget,
  type SettingsCloseRequest,
  type SettingsSection,
  type SettingsTarget,
  type SettingsWindowState,
} from '../shared/settings-window-api'

interface Options {
  rendererUrl: string
  preload: string
  isOpener: (sender: WebContents) => boolean
  backgroundColor: () => string
  host?: () => BrowserWindow | null
}

/** Routes Settings targets and close guards to the shell, with a standalone-window fallback. */
export function registerSettingsWindow(options: Options) {
  const source = new URL(options.rendererUrl)
  source.hash = ''
  let window: BrowserWindow | null = null
  let state: SettingsWindowState = { busy: false, dirty: false, section: 'general' }
  let target: SettingsTarget = { section: 'general' }
  let load: Promise<void> | undefined
  let closeRequest: SettingsCloseRequest | undefined
  let sequence = 0
  let confirmed = false
  let nativeCloseInFlight = false
  let stateReady = false
  // A state message queued by the previous tab must not replace a newer open target.
  let pendingSection: SettingsSection | undefined

  const getWindow = () => (window && !window.isDestroyed() ? window : null)
  const isSender = (sender: WebContents) => {
    const current = options.host?.() ?? getWindow()
    try {
      return (
        !!current &&
        sender === current.webContents &&
        !sender.isDestroyed() &&
        sender.mainFrame.url.split('#')[0] === source.href
      )
    } catch {
      return false
    }
  }
  const focus = (current: BrowserWindow) => {
    if (current.isMinimized()) current.restore()
    current.show()
    current.focus()
  }
  const requestClose = (reason: SettingsCloseRequest['reason']) => {
    const current = options.host?.() ?? getWindow()
    if (!current) return
    focus(current)
    if (closeRequest?.reason === reason) return
    closeRequest = { id: ++sequence, reason }
    try {
      current.webContents.send(SETTINGS_WINDOW_CLOSE, closeRequest)
    } catch {
      // A disposed renderer cannot answer. Reopening must remain possible.
      current.destroy()
    }
  }
  const publishTarget = (current: BrowserWindow) => {
    if (!isSender(current.webContents)) return
    try {
      current.webContents.send(SETTINGS_WINDOW_TARGET, { ...target })
    } catch {
      // A loading renderer also fetches the current target through getState.
    }
  }

  async function open(request?: SettingsTarget): Promise<void> {
    const next = request === undefined ? undefined : parseSettingsTarget(request)
    if (request !== undefined && !next) throw new Error('Choose a valid Settings tab.')
    if (next) {
      target = next
      pendingSection = next.section
    }
    const host = options.host?.()
    if (host && !host.isDestroyed()) {
      host.webContents.send(HOME_CHANNELS.openSettings, { ...target })
      focus(host)
      return
    }
    const current = getWindow()
    if (current) {
      if (next) publishTarget(current)
      if (!load) focus(current)
      return load
    }
    state = { busy: false, dirty: false, section: target.section }
    stateReady = false
    pendingSection = target.section
    confirmed = false
    nativeCloseInFlight = false
    closeRequest = undefined
    const created = new BrowserWindow({
      width: 1120,
      height: 800,
      minWidth: 640,
      minHeight: 480,
      title: 'Nawa — Settings',
      show: false,
      autoHideMenuBar: true,
      // Match the main window’s native controls and draggable title area.
      ...(process.platform === 'darwin'
        ? { titleBarStyle: 'hiddenInset' as const, vibrancy: 'sidebar' as const }
        : {
            titleBarStyle: 'hidden' as const,
            titleBarOverlay: tabStripOverlay(nativeTheme.shouldUseDarkColors),
          }),
      backgroundColor: options.backgroundColor(),
      webPreferences: {
        preload: options.preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    window = created
    let rendererCrashed = false
    created.setMenu(null)
    if (process.platform !== 'darwin') {
      const refreshOverlay = () => {
        if (!created.isDestroyed())
          created.setTitleBarOverlay(tabStripOverlay(nativeTheme.shouldUseDarkColors))
      }
      nativeTheme.on('updated', refreshOverlay)
      created.once('closed', () => nativeTheme.off('updated', refreshOverlay))
    }
    created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    created.webContents.on('will-navigate', (event) => {
      if (event.url.split('#')[0] !== source.href) event.preventDefault()
    })
    created.webContents.on('will-redirect', (event) => {
      if (event.url.split('#')[0] !== source.href) event.preventDefault()
    })
    created.webContents.on('did-navigate', () => {
      if (getWindow() !== created) return
      // A new document cannot answer a close request sent to the old renderer.
      closeRequest = undefined
      confirmed = false
      nativeCloseInFlight = false
      state = { busy: false, dirty: false, section: target.section }
      stateReady = false
      pendingSection = target.section
    })
    created.webContents.on('did-finish-load', () => publishTarget(created))
    created.webContents.on('before-input-event', (event, input) => {
      if (
        getWindow() === created &&
        input.type === 'keyDown' &&
        input.key.toLowerCase() === 'w' &&
        (process.platform === 'darwin' ? input.meta : input.control) &&
        !input.alt &&
        !input.shift
      ) {
        event.preventDefault()
        created.close()
      }
    })
    created.webContents.on('will-prevent-unload', (event) => {
      if (getWindow() !== created) return
      if (confirmed) event.preventDefault()
      else if (nativeCloseInFlight) {
        // Catch an unsaved change whose renderer state IPC has not arrived yet.
        nativeCloseInFlight = false
        stateReady = false
        requestClose('close')
      }
    })
    created.webContents.on('render-process-gone', () => {
      if (getWindow() !== created) return
      rendererCrashed = true
      // No renderer remains to confirm dirty state. Reopening creates a fresh one.
      created.destroy()
    })
    created.once('ready-to-show', () => {
      if (getWindow() === created) focus(created)
    })
    created.on('close', (event) => {
      if (getWindow() !== created) return
      if (!confirmed && (state.busy || state.dirty)) {
        event.preventDefault()
        requestClose('close')
      } else nativeCloseInFlight = true
    })
    created.once('closed', () => {
      if (window === created) {
        window = null
        load = undefined
        closeRequest = undefined
        confirmed = false
        nativeCloseInFlight = false
        pendingSection = undefined
      }
    })
    const url = new URL(source)
    url.hash =
      'settings?' +
      new URLSearchParams({
        section: target.section,
        ...(target.block ? { block: target.block } : {}),
      })
    const loading = created
      .loadURL(url.href)
      .catch(() => {
        // Closing during startup aborts Chromium's load; it is not an open failure.
        if (!rendererCrashed && (created.isDestroyed() || window !== created)) return
        if (!created.isDestroyed()) created.destroy()
        throw new Error('The Settings window could not be opened. Try again.')
      })
      .finally(() => {
        if (window === created && load === loading) load = undefined
      })
    load = loading
    return loading
  }

  const ownedFrame = (event: IpcMainInvokeEvent) =>
    !!event.senderFrame && event.senderFrame === event.sender.mainFrame && isSender(event.sender)
  ipcMain.handle(SETTINGS_WINDOW_CHANNEL, async (event, action: unknown, value?: unknown) => {
    if (action === 'open') {
      if (
        !event.senderFrame ||
        event.senderFrame !== event.sender.mainFrame ||
        event.senderFrame.url.split('#')[0] !== source.href ||
        (!options.isOpener(event.sender) && !isSender(event.sender))
      )
        throw new Error('Settings can be opened only from Nawa.')
      if (value !== undefined && !parseSettingsTarget(value))
        throw new Error('Choose a valid Settings tab.')
      return open(value as SettingsTarget | undefined)
    }
    if (!ownedFrame(event)) throw new Error('Only the Settings window can manage its state.')
    switch (action) {
      case 'get':
        return { target: { ...target } }
      case 'state': {
        if (!value || typeof value !== 'object' || Array.isArray(value))
          throw new Error('Invalid Settings window state.')
        const input = value as Record<string, unknown>
        if (
          Object.keys(input).some((key) => !['busy', 'dirty', 'section'].includes(key)) ||
          typeof input.busy !== 'boolean' ||
          typeof input.dirty !== 'boolean' ||
          !SETTINGS_SECTIONS.includes(input.section as SettingsSection)
        )
          throw new Error('Invalid Settings window state.')
        state = {
          busy: input.busy,
          dirty: input.dirty,
          section: input.section as SettingsSection,
        }
        if (state.busy || state.dirty) confirmed = false
        stateReady = true
        if (state.section === pendingSection) pendingSection = undefined
        if (!pendingSection && state.section !== target.section) target = { section: state.section }
        return
      }
      case 'cancel-close':
        if (typeof value === 'number' && closeRequest?.id === value) closeRequest = undefined
        return
      case 'close': {
        if (state.busy)
          throw new Error('Finish or cancel the current Settings operation before closing.')
        if (value !== undefined && (typeof value !== 'number' || closeRequest?.id !== value))
          throw new Error('This Settings close request is no longer current.')
        const quitting = value !== undefined && closeRequest?.reason === 'quit'
        closeRequest = undefined
        confirmed = true
        // The renderer has already run its unsaved-change confirmation.
        state = { ...state, busy: false, dirty: false }
        ;(options.host?.() ?? getWindow())?.close()
        if (quitting) app.quit()
        return
      }
      default:
        throw new Error('Unknown Settings window request.')
    }
  })
  // Run before teardown listeners, so a cancelled quit keeps services available.
  app.prependListener('before-quit', (event) => {
    if (event.defaultPrevented) return
    const host = options.host?.()
    // A standalone renderer always answers its close guard. Embedded Settings can
    // be unmounted after Discard, so only pending work needs that page's response.
    const needsReview = host ? state.busy || state.dirty : stateReady
    if ((host ?? getWindow()) && !confirmed && needsReview) {
      event.preventDefault()
      requestClose('quit')
    }
  })
  const guardHost = (host: BrowserWindow) => {
    state = { busy: false, dirty: false, section: target.section }
    stateReady = false
    confirmed = false
    closeRequest = undefined
    host.prependListener('close', (event) => {
      if (!confirmed && (state.busy || state.dirty)) {
        event.preventDefault()
        requestClose('close')
      }
    })
    host.webContents.on('will-prevent-unload', () => requestClose('close'))
  }
  return { open, getWindow, isSender, guardHost }
}
