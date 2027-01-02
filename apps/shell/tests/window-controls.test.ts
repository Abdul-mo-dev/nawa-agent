import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  WINDOW_CONTROLS_CHANNEL,
  WINDOW_CONTROLS_STATE,
  normalizeWindowControlsState,
} from '../src/shared/window-controls-api'

class FakeWebContents {
  mainFrame = { url: 'nawa://shell' }
  send = vi.fn()
}

class FakeBrowserWindow extends EventEmitter {
  webContents = new FakeWebContents()
  destroyed = false
  maximized = false
  fullscreen = false
  constructor(readonly options: Record<string, unknown> = {}) {
    super()
  }
  isDestroyed = () => this.destroyed
  isMaximized = () => this.maximized
  isFullScreen = () => this.fullscreen
  minimize = vi.fn()
  maximize = vi.fn(() => {
    this.maximized = true
    this.emit('maximize')
  })
  unmaximize = vi.fn(() => {
    this.maximized = false
    this.emit('unmaximize')
  })
  close = vi.fn()
}

const handlers = new Map<string, (...args: any[]) => unknown>()
const fromWebContents = vi.fn<(sender: FakeWebContents) => FakeBrowserWindow | null>()

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents },
  ipcMain: {
    handle: (channel: string, handler: (...args: any[]) => unknown) => {
      handlers.set(channel, handler)
    },
  },
}))

let attachWindowControls: typeof import('../src/main/window-controls').attachWindowControls
let registerWindowControlsIpc: typeof import('../src/main/window-controls').registerWindowControlsIpc
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!

beforeEach(async () => {
  fromWebContents.mockReset()
  const module = await import('../src/main/window-controls')
  attachWindowControls = module.attachWindowControls
  registerWindowControlsIpc = module.registerWindowControlsIpc
  registerWindowControlsIpc()
})

afterEach(() => {
  Object.defineProperty(process, 'platform', platform)
})

function invoke(sender: FakeWebContents, action: unknown, frame = sender.mainFrame) {
  const handler = handlers.get(WINDOW_CONTROLS_CHANNEL)!
  return handler({ sender, senderFrame: frame }, action)
}

describe('custom window controls IPC', () => {
  it('minimizes, toggles maximize/restore, closes, and reports window state', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const win = new FakeBrowserWindow()
    fromWebContents.mockReturnValue(win)
    attachWindowControls(win)

    expect(normalizeWindowControlsState(undefined)).toEqual({
      maximized: false,
      fullscreen: false,
    })
    expect(invoke(win.webContents, 'get-state')).toEqual({ maximized: false, fullscreen: false })

    invoke(win.webContents, 'minimize')
    expect(win.minimize).toHaveBeenCalledOnce()

    invoke(win.webContents, 'toggle-maximize')
    expect(win.maximize).toHaveBeenCalledOnce()
    expect(win.webContents.send).toHaveBeenCalledWith(WINDOW_CONTROLS_STATE, {
      maximized: true,
      fullscreen: false,
    })
    expect(invoke(win.webContents, 'get-state')).toEqual({ maximized: true, fullscreen: false })

    invoke(win.webContents, 'toggle-maximize')
    expect(win.unmaximize).toHaveBeenCalledOnce()
    expect(win.webContents.send).toHaveBeenLastCalledWith(WINDOW_CONTROLS_STATE, {
      maximized: false,
      fullscreen: false,
    })

    invoke(win.webContents, 'close')
    expect(win.close).toHaveBeenCalledOnce()
  })

  it('rejects windows that do not own the custom titlebar and subframes', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const owned = new FakeBrowserWindow()
    const other = new FakeBrowserWindow()
    attachWindowControls(owned)

    fromWebContents.mockReturnValue(other)
    expect(() => invoke(other.webContents, 'close')).toThrow('unavailable')
    expect(other.close).not.toHaveBeenCalled()

    fromWebContents.mockReturnValue(owned)
    expect(() => invoke(owned.webContents, 'close', { url: 'nawa://shell' })).toThrow('unavailable')
    expect(() => invoke(owned.webContents, 'destroy')).toThrow('Unknown window control')
  })

  it('leaves macOS on its native traffic lights', () => {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const win = new FakeBrowserWindow()
    const detach = attachWindowControls(win)
    fromWebContents.mockReturnValue(win)
    expect(() => invoke(win.webContents, 'close')).toThrow('unavailable')
    expect(win.listenerCount('maximize')).toBe(0)
    detach()
  })
})
