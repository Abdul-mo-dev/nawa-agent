import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SETTINGS_WINDOW_CHANNEL,
  SETTINGS_WINDOW_CLOSE,
  SETTINGS_WINDOW_TARGET,
  type SettingsCloseRequest,
  type SettingsTarget,
} from '../src/shared/settings-window-api'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

function nativeEvent(defaultPrevented = false) {
  return {
    defaultPrevented,
    preventDefault: vi.fn(function (this: { defaultPrevented: boolean }) {
      this.defaultPrevented = true
    }),
  }
}

class FakeWebContents extends EventEmitter {
  mainFrame = { url: 'about:blank' }
  destroyed = false
  isDestroyed = () => this.destroyed
  send = vi.fn()
  setWindowOpenHandler = vi.fn()
}

const windows: FakeBrowserWindow[] = []
let deferLoading = false
class FakeBrowserWindow extends EventEmitter {
  webContents = new FakeWebContents()
  destroyed = false
  minimized = false
  blocksUnload = false
  loading = deferred<void>()
  constructor(readonly options: Record<string, unknown>) {
    super()
    windows.push(this)
  }
  isDestroyed = () => this.destroyed
  isMinimized = () => this.minimized
  show = vi.fn()
  focus = vi.fn()
  setMenu = vi.fn()
  setTitleBarOverlay = vi.fn()
  restore = vi.fn(() => {
    this.minimized = false
  })
  destroy = vi.fn(() => {
    if (this.destroyed) return
    this.destroyed = true
    this.webContents.destroyed = true
    this.webContents.emit('destroyed')
    this.emit('closed')
  })
  close = vi.fn(() => {
    const event = nativeEvent()
    this.emit('close', event)
    if (event.defaultPrevented) return
    if (this.blocksUnload) {
      const unload = nativeEvent()
      this.webContents.emit('will-prevent-unload', unload)
      if (!unload.defaultPrevented) return
    }
    this.destroy()
  })
  finishLoad = () => {
    if (!this.destroyed) {
      this.webContents.emit('did-finish-load')
      this.emit('ready-to-show')
    }
    this.loading.resolve()
  }
  loadURL = vi.fn((url: string) => {
    this.webContents.mainFrame = { url }
    this.webContents.emit('did-navigate', { url })
    if (deferLoading) return this.loading.promise
    return Promise.resolve().then(this.finishLoad)
  })
}

const appEvents = new EventEmitter()
const nativeTheme = Object.assign(new EventEmitter(), { shouldUseDarkColors: false })
const quit = vi.fn()
const handlers = new Map<string, (...args: any[]) => Promise<unknown>>()
vi.mock('electron', () => ({
  app: {
    quit,
    prependListener: (event: string, listener: (...args: any[]) => void) =>
      appEvents.prependListener(event, listener),
  },
  BrowserWindow: FakeBrowserWindow,
  nativeTheme,
  ipcMain: {
    handle: (channel: string, handler: (...args: any[]) => Promise<unknown>) =>
      handlers.set(channel, handler),
  },
}))

let register: typeof import('../src/main/settings-window').registerSettingsWindow
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
const rendererUrl = 'http://localhost:5199/'
beforeEach(async () => {
  windows.length = 0
  deferLoading = false
  appEvents.removeAllListeners()
  nativeTheme.shouldUseDarkColors = false
  handlers.clear()
  quit.mockClear()
  register = (await import('../src/main/settings-window')).registerSettingsWindow
})
afterEach(() => {
  for (const window of windows) window.destroy()
  Object.defineProperty(process, 'platform', platform)
})

function fixture(source = rendererUrl) {
  const home = new FakeWebContents()
  home.mainFrame.url = `${source}#workspace`
  const controller = register({
    rendererUrl: source,
    preload: '/app/preload/index.js',
    isOpener: (sender) => sender === home,
    backgroundColor: () => '#101820',
  })
  const handler = handlers.get(SETTINGS_WINDOW_CHANNEL)!
  const invoke = (
    sender: FakeWebContents,
    action: string,
    value?: unknown,
    frame: unknown = sender.mainFrame,
  ) => handler({ sender, senderFrame: frame }, action, value)
  const update = (window: FakeBrowserWindow, patch: Record<string, unknown> = {}) =>
    invoke(window.webContents, 'state', { busy: false, dirty: false, section: 'general', ...patch })
  return { controller, home, invoke, update }
}

const closeRequests = (window: FakeBrowserWindow): SettingsCloseRequest[] =>
  window.webContents.send.mock.calls
    .filter(([channel]) => channel === SETTINGS_WINDOW_CLOSE)
    .map(([, request]) => request)
const lastRequest = (window: FakeBrowserWindow) => closeRequests(window).at(-1)!

describe('embedded Settings lifecycle', () => {
  it('allows quit after the embedded page has reported clean state and closed', async () => {
    const host = new FakeBrowserWindow({})
    host.webContents.mainFrame.url = rendererUrl
    register({
      rendererUrl,
      preload: '/app/preload/index.js',
      isOpener: (sender) => sender === host.webContents,
      backgroundColor: () => '#ffffff',
      host: () => host as never,
    })
    await handlers.get(SETTINGS_WINDOW_CHANNEL)!(
      { sender: host.webContents, senderFrame: host.webContents.mainFrame },
      'state',
      { busy: false, dirty: false, section: 'general' },
    )
    const event = nativeEvent()
    appEvents.emit('before-quit', event)
    expect(event.defaultPrevented).toBe(false)
    expect(closeRequests(host)).toHaveLength(0)
  })
  it('opens the shell page and guards dirty Settings before closing the main window', async () => {
    const host = new FakeBrowserWindow({})
    host.webContents.mainFrame.url = rendererUrl
    const controller = register({
      rendererUrl,
      preload: '/app/preload/index.js',
      isOpener: (sender) => sender === host.webContents,
      backgroundColor: () => '#ffffff',
      host: () => host as never,
    })
    controller.guardHost(host as never)
    const invoke = (action: string, value?: unknown) =>
      handlers.get(SETTINGS_WINDOW_CHANNEL)!(
        { sender: host.webContents, senderFrame: host.webContents.mainFrame },
        action,
        value,
      )
    await controller.open({ section: 'aiModel' })
    expect(windows).toHaveLength(1)
    expect(host.webContents.send).toHaveBeenCalledWith('home:open-settings', { section: 'aiModel' })
    await invoke('state', { busy: false, dirty: true, section: 'aiModel' })
    host.close()
    expect(host.destroyed).toBe(false)
    const request = lastRequest(host)
    expect(request.reason).toBe('close')
    await invoke('cancel-close', request.id)
    expect(host.destroyed).toBe(false)
    host.close()
    await invoke('close', lastRequest(host).id)
    expect(host.destroyed).toBe(true)
  })
})

describe('native Settings window lifecycle', () => {
  it('tracks caption theme changes until the native Settings window closes', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const { controller } = fixture()
    await controller.open()
    const dialog = windows[0]
    expect(dialog.options.titleBarStyle).toBe('hidden')
    expect(dialog.options.titleBarOverlay).toMatchObject({ height: 40 })
    nativeTheme.shouldUseDarkColors = true
    nativeTheme.emit('updated')
    expect(dialog.setTitleBarOverlay).toHaveBeenCalledOnce()
    expect(dialog.setTitleBarOverlay.mock.calls[0][0]).not.toEqual(dialog.options.titleBarOverlay)
    dialog.destroy()
    expect(nativeTheme.listenerCount('updated')).toBe(0)
  })

  it('opens an independent sandboxed native window and reuses it without changing the selected tab', async () => {
    const { controller, invoke, update } = fixture()
    await controller.open({ section: 'knowledge' })
    const window = windows[0]
    expect(window.options).toMatchObject({
      title: 'Nawa — Settings',
      show: false,
      backgroundColor: '#101820',
      minWidth: 640,
      minHeight: 480,
      webPreferences: {
        preload: '/app/preload/index.js',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    expect(window.options).not.toHaveProperty('parent')
    expect(window.options).not.toHaveProperty('modal')
    expect(window.setMenu).toHaveBeenCalledWith(null)
    expect(window.loadURL).toHaveBeenCalledExactlyOnceWith(
      `${rendererUrl}#settings?section=knowledge`,
    )
    expect(window.show).toHaveBeenCalledOnce()
    expect(window.focus).toHaveBeenCalledOnce()
    await update(window, { section: 'knowledge' })
    await update(window, { section: 'integrations', dirty: true })
    window.webContents.send.mockClear()
    window.minimized = true
    await controller.open()
    expect(windows).toHaveLength(1)
    expect(window.restore).toHaveBeenCalledOnce()
    expect(window.webContents.send).not.toHaveBeenCalled()
    await expect(invoke(window.webContents, 'get')).resolves.toEqual({
      target: { section: 'integrations' },
    })
    await controller.open({ section: 'aiMedia', block: 'search' })
    expect(window.webContents.send).toHaveBeenCalledWith(SETTINGS_WINDOW_TARGET, {
      section: 'aiMedia',
      block: 'search',
    })
    await update(window, { section: 'aiMedia' })
    window.close()
    expect(controller.getWindow()).toBeNull()
    await controller.open()
    expect(windows).toHaveLength(2)
    expect(windows[1].loadURL).toHaveBeenCalledWith(
      `${rendererUrl}#settings?section=aiMedia&block=search`,
    )
  })

  it('retains the latest targeted open while loading and ignores stale section reports until that target is applied', async () => {
    deferLoading = true
    const { controller, invoke, update } = fixture()
    const first = controller.open({ section: 'knowledge' })
    const window = windows[0]
    const second = controller.open({ section: 'connections' })
    await update(window, { section: 'knowledge' })
    await expect(invoke(window.webContents, 'get')).resolves.toEqual({
      target: { section: 'connections' },
    })
    const third = controller.open({ section: 'aiMedia', block: 'image' })
    await update(window, { section: 'connections' })
    expect(windows).toHaveLength(1)
    window.finishLoad()
    await Promise.all([first, second, third])
    expect(window.webContents.send).toHaveBeenLastCalledWith(SETTINGS_WINDOW_TARGET, {
      section: 'aiMedia',
      block: 'image',
    })
    await expect(invoke(window.webContents, 'get')).resolves.toEqual({
      target: { section: 'aiMedia', block: 'image' },
    })
    await update(window, { section: 'aiMedia' })
    await update(window, { section: 'about' })
    await expect(invoke(window.webContents, 'get')).resolves.toEqual({
      target: { section: 'about' },
    })
  })

  it('does not report an aborted startup as failure or let an old load disturb a newly opened window', async () => {
    deferLoading = true
    const { controller } = fixture()
    const first = controller.open()
    const closed = windows[0]
    closed.close()
    const second = controller.open({ section: 'connections' })
    const current = windows[1]
    closed.loading.reject(new Error('ERR_ABORTED'))
    await expect(first).resolves.toBeUndefined()
    expect(controller.getWindow()).toBe(current)
    let focused = false
    const focus = controller.open().then(() => {
      focused = true
    })
    await Promise.resolve()
    expect(focused).toBe(false)
    current.finishLoad()
    await Promise.all([second, focus])
    expect(controller.getWindow()).toBe(current)
    expect(current.destroy).not.toHaveBeenCalled()
  })

  it('reports a genuine load failure safely and permits a fresh retry', async () => {
    deferLoading = true
    const { controller } = fixture()
    const opening = controller.open()
    const failed = expect(opening).rejects.toThrow(
      'The Settings window could not be opened. Try again.',
    )
    windows[0].loading.reject(new Error('private-renderer-path'))
    await failed
    expect(controller.getWindow()).toBeNull()
    expect(windows[0].destroy).toHaveBeenCalledOnce()
    deferLoading = false
    await controller.open()
    expect(controller.getWindow()).toBe(windows[1])
  })

  it('disposes a crashed dirty/busy renderer and reopens without retaining its close or quit intent', async () => {
    const { controller, invoke, update } = fixture()
    await controller.open({ section: 'connections' })
    const crashed = windows[0]
    await update(crashed, { section: 'connections', dirty: true, busy: true })
    appEvents.emit('before-quit', nativeEvent())
    const request = lastRequest(crashed)
    crashed.webContents.emit('render-process-gone', {}, { reason: 'crashed' })
    expect(controller.getWindow()).toBeNull()
    expect(controller.isSender(crashed.webContents as never)).toBe(false)
    const quitEvent = nativeEvent()
    appEvents.emit('before-quit', quitEvent)
    expect(quitEvent.defaultPrevented).toBe(false)
    await controller.open()
    const recovered = windows[1]
    await expect(invoke(recovered.webContents, 'close', request.id)).rejects.toThrow(
      'no longer current',
    )
    await expect(invoke(recovered.webContents, 'get')).resolves.toEqual({
      target: { section: 'connections' },
    })
    recovered.close()
    expect(controller.getWindow()).toBeNull()
    expect(quit).not.toHaveBeenCalled()
  })
})

describe('native Settings IPC authority', () => {
  it('allows only registered application openers and the current Settings main frame', async () => {
    const { controller, home, invoke } = fixture()
    const other = new FakeWebContents()
    other.mainFrame.url = home.mainFrame.url
    await expect(invoke(other, 'open')).rejects.toThrow('only from Nawa')
    await expect(invoke(home, 'open', undefined, { ...home.mainFrame })).rejects.toThrow(
      'only from Nawa',
    )
    expect(windows).toHaveLength(0)
    await invoke(home, 'open', { section: 'connections' })
    const window = windows[0]
    other.mainFrame.url = window.webContents.mainFrame.url
    for (const action of ['get', 'state', 'cancel-close', 'close']) {
      await expect(invoke(home, action)).rejects.toThrow('Only the Settings window')
      await expect(invoke(other, action)).rejects.toThrow('Only the Settings window')
      await expect(
        invoke(window.webContents, action, undefined, { ...window.webContents.mainFrame }),
      ).rejects.toThrow('Only the Settings window')
    }
    expect(controller.isSender(window.webContents as never)).toBe(true)
    window.webContents.mainFrame.url = `${rendererUrl}other.html#settings`
    expect(controller.isSender(window.webContents as never)).toBe(false)
    await expect(invoke(window.webContents, 'get')).rejects.toThrow('Only the Settings window')
    window.webContents.mainFrame.url = `${rendererUrl}#settings`
    window.close()
    await expect(invoke(window.webContents, 'get')).rejects.toThrow('Only the Settings window')
  })

  it.each([
    null,
    {},
    [],
    { section: 'account' },
    { section: 'general', block: 'search' },
    { section: 'aiMedia', block: 'unknown' },
    { section: 'general', url: 'https://example.test/' },
  ])('rejects malformed targets before creating a native window: %j', async (target) => {
    const { controller, home, invoke } = fixture()
    await expect(controller.open(target as SettingsTarget)).rejects.toThrow('valid Settings tab')
    await expect(invoke(home, 'open', target)).rejects.toThrow('valid Settings tab')
    expect(windows).toHaveLength(0)
  })

  it('rejects malformed state without weakening the dirty close guard', async () => {
    const { controller, invoke, update } = fixture()
    await controller.open()
    const window = windows[0]
    await update(window, { dirty: true })
    for (const value of [
      null,
      [],
      {},
      { busy: 0, dirty: false, section: 'general' },
      { busy: false, dirty: false, section: 'bad' },
      { busy: false, dirty: false, section: 'general', confirmed: true },
    ])
      await expect(invoke(window.webContents, 'state', value)).rejects.toThrow(
        'Invalid Settings window state',
      )
    window.close()
    expect(window.destroyed).toBe(false)
    expect(lastRequest(window).reason).toBe('close')
  })

  it('restricts navigation and new windows while accepting the packaged renderer and hash targets', async () => {
    const source = 'file:///app/renderer/index.html'
    const { controller, home, invoke } = fixture(source)
    await invoke(home, 'open')
    const window = windows[0]
    expect(controller.isSender(window.webContents as never)).toBe(true)
    expect(window.webContents.setWindowOpenHandler.mock.calls[0][0]()).toEqual({ action: 'deny' })
    for (const eventName of ['will-navigate', 'will-redirect']) {
      const same = { ...nativeEvent(), url: `${source}#settings?section=about` }
      window.webContents.emit(eventName, same)
      expect(same.defaultPrevented).toBe(false)
      for (const url of [
        'https://example.test/',
        'file:///app/renderer/other.html',
        `${source}?untrusted=1`,
      ]) {
        const event = { ...nativeEvent(), url }
        window.webContents.emit(eventName, event)
        expect(event.defaultPrevented).toBe(true)
      }
    }
  })
})

describe('native Settings close and Quit', () => {
  it('checks the ready renderer before Quit even when its last published state is clean', async () => {
    const teardown = vi.fn()
    appEvents.on('before-quit', (event) => {
      if (!event.defaultPrevented) teardown()
    })
    const { controller, invoke, update } = fixture()
    await controller.open()
    const window = windows[0]
    await update(window)
    // A user edit exists in the renderer; its state IPC has not arrived in main.
    window.blocksUnload = true
    const event = nativeEvent()
    appEvents.emit('before-quit', event)
    expect(event.defaultPrevented).toBe(true)
    expect(teardown).not.toHaveBeenCalled()
    expect(lastRequest(window).reason).toBe('quit')
    await invoke(window.webContents, 'cancel-close', lastRequest(window).id)
    expect(window.destroyed).toBe(false)
    expect(quit).not.toHaveBeenCalled()
    // A later clean confirmation still proceeds immediately through the same guard.
    window.blocksUnload = false
    appEvents.emit('before-quit', nativeEvent())
    await invoke(window.webContents, 'close', lastRequest(window).id)
    expect(window.destroyed).toBe(true)
    expect(quit).toHaveBeenCalledOnce()
    const committed = nativeEvent()
    appEvents.emit('before-quit', committed)
    expect(committed.defaultPrevented).toBe(false)
    expect(teardown).toHaveBeenCalledOnce()
  })

  it('keeps clean native close immediate and protects dirty native close with current request IDs', async () => {
    const { controller, invoke, update } = fixture()
    await controller.open()
    windows[0].close()
    expect(controller.getWindow()).toBeNull()
    expect(closeRequests(windows[0])).toEqual([])
    await controller.open()
    const window = windows[1]
    await update(window, { dirty: true })
    window.close()
    const first = lastRequest(window)
    window.close()
    expect(closeRequests(window)).toEqual([first])
    expect(window.destroyed).toBe(false)
    await invoke(window.webContents, 'cancel-close', first.id)
    window.close()
    const second = lastRequest(window)
    expect(second.id).not.toBe(first.id)
    await expect(invoke(window.webContents, 'close', first.id)).rejects.toThrow('no longer current')
    await invoke(window.webContents, 'close', second.id)
    expect(window.destroyed).toBe(true)
    expect(quit).not.toHaveBeenCalled()
  })

  it.each(['darwin', 'win32', 'linux'] as const)(
    'handles native Cmd-or-Ctrl+W through the dirty guard on %s',
    async (value) => {
      Object.defineProperty(process, 'platform', { ...platform, value })
      const { controller, update } = fixture()
      await controller.open()
      const window = windows[0]
      await update(window, { dirty: true })
      const input = {
        type: 'keyDown',
        key: 'W',
        control: value !== 'darwin',
        meta: value === 'darwin',
        alt: false,
        shift: false,
      }
      for (const invalid of [
        { ...input, type: 'keyUp' },
        { ...input, key: 'x' },
        { ...input, alt: true },
        { ...input, shift: true },
        { ...input, control: false, meta: false },
      ]) {
        const event = nativeEvent()
        window.webContents.emit('before-input-event', event, invalid)
        expect(event.defaultPrevented).toBe(false)
      }
      const event = nativeEvent()
      window.webContents.emit('before-input-event', event, input)
      expect(event.defaultPrevented).toBe(true)
      expect(window.close).toHaveBeenCalledOnce()
      expect(lastRequest(window).reason).toBe('close')
      expect(window.destroyed).toBe(false)
    },
  )

  it('respects the renderer beforeunload fallback when its latest dirty state has not reached main', async () => {
    const { controller, invoke } = fixture()
    await controller.open()
    const window = windows[0]
    window.blocksUnload = true
    window.close()
    expect(window.destroyed).toBe(false)
    const request = lastRequest(window)
    expect(request.reason).toBe('close')
    await invoke(window.webContents, 'close', request.id)
    expect(window.destroyed).toBe(true)
    expect(quit).not.toHaveBeenCalled()
  })

  it('vetoes dirty Quit before teardown, clears cancelled intent and closes Settings without quitting', async () => {
    const teardown = vi.fn()
    appEvents.on('before-quit', (event) => {
      if (!event.defaultPrevented) teardown()
    })
    const { controller, invoke, update } = fixture()
    await controller.open()
    const window = windows[0]
    await update(window, { dirty: true })
    const event = nativeEvent()
    appEvents.emit('before-quit', event)
    expect(event.defaultPrevented).toBe(true)
    expect(teardown).not.toHaveBeenCalled()
    const request = lastRequest(window)
    expect(request.reason).toBe('quit')
    appEvents.emit('before-quit', nativeEvent())
    expect(closeRequests(window)).toEqual([request])
    await invoke(window.webContents, 'cancel-close', request.id)
    window.close()
    const close = lastRequest(window)
    expect(close).toMatchObject({ reason: 'close' })
    expect(close.id).not.toBe(request.id)
    await expect(invoke(window.webContents, 'close', request.id)).rejects.toThrow(
      'no longer current',
    )
    await invoke(window.webContents, 'close', close.id)
    expect(quit).not.toHaveBeenCalled()
    const retry = nativeEvent()
    appEvents.emit('before-quit', retry)
    expect(retry.defaultPrevented).toBe(false)
    expect(teardown).toHaveBeenCalledOnce()
  })

  it('does not turn a cancelled busy Quit into a delayed quit when the operation finishes', async () => {
    const { controller, invoke, update } = fixture()
    await controller.open()
    const window = windows[0]
    await update(window, { busy: true })
    const event = nativeEvent()
    appEvents.emit('before-quit', event)
    expect(event.defaultPrevented).toBe(true)
    const request = lastRequest(window)
    await expect(invoke(window.webContents, 'close', request.id)).rejects.toThrow(
      'Finish or cancel',
    )
    await invoke(window.webContents, 'cancel-close', request.id)
    await update(window)
    expect(quit).not.toHaveBeenCalled()
    await invoke(window.webContents, 'close')
    expect(window.destroyed).toBe(true)
    expect(quit).not.toHaveBeenCalled()
  })

  it('retries Quit exactly once only when the current quit request is confirmed', async () => {
    const { controller, invoke, update } = fixture()
    await controller.open()
    const window = windows[0]
    await update(window, { dirty: true })
    appEvents.emit('before-quit', nativeEvent())
    const request = lastRequest(window)
    await invoke(window.webContents, 'close', request.id)
    expect(window.destroyed).toBe(true)
    expect(quit).toHaveBeenCalledOnce()
    await expect(invoke(window.webContents, 'close', request.id)).rejects.toThrow(
      'Only the Settings window',
    )
    expect(quit).toHaveBeenCalledOnce()
  })

  it('does not let a stale cancellation clear a newer close request or restore its earlier quit intent', async () => {
    const { controller, invoke, update } = fixture()
    await controller.open()
    const window = windows[0]
    await update(window, { dirty: true })
    appEvents.emit('before-quit', nativeEvent())
    const quitRequest = lastRequest(window)
    window.close()
    const close = lastRequest(window)
    await invoke(window.webContents, 'cancel-close', quitRequest.id)
    await expect(invoke(window.webContents, 'close', quitRequest.id)).rejects.toThrow(
      'no longer current',
    )
    await invoke(window.webContents, 'close', close.id)
    expect(quit).not.toHaveBeenCalled()
  })

  it('revokes a previous document and its close prompt when the Settings page reloads', async () => {
    const { controller, invoke, update } = fixture()
    await controller.open()
    const window = windows[0]
    await update(window, { dirty: true })
    window.close()
    const request = lastRequest(window)
    const oldFrame = window.webContents.mainFrame
    window.webContents.mainFrame = { ...oldFrame }
    window.webContents.emit('did-navigate', { url: oldFrame.url })
    await expect(
      invoke(
        window.webContents,
        'state',
        { busy: false, dirty: true, section: 'general' },
        oldFrame,
      ),
    ).rejects.toThrow('Only the Settings window')
    await expect(invoke(window.webContents, 'close', request.id)).rejects.toThrow(
      'no longer current',
    )
    await update(window, { dirty: true })
    window.close()
    expect(lastRequest(window).id).not.toBe(request.id)
    await invoke(window.webContents, 'close', lastRequest(window).id)
    expect(window.destroyed).toBe(true)
    expect(quit).not.toHaveBeenCalled()
  })
})
