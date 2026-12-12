import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONNECTIONS_CHANGED, CONNECTIONS_CHANNEL } from '../src/shared/connections-api'
import type { ConnectionCipher } from '../src/main/connections/vault'
import { ConnectionError } from '../src/main/connections/errors'

type Handler = (event: unknown, action: unknown, ...args: unknown[]) => Promise<unknown>
type ServiceOptions = {
  changed: () => void
  openExternal: (url: string) => Promise<void>
}

const state = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  appListeners: new Map<string, (event?: { defaultPrevented: boolean }) => void>(),
  options: undefined as ServiceOptions | undefined,
  cipher: undefined as ConnectionCipher | undefined,
  appReady: true,
  isPackaged: false,
  encryptionAvailable: true,
  backend: 'gnome_libsecret',
  storageBackend: vi.fn(),
  encrypt: vi.fn(),
  decrypt: vi.fn(),
  openExternal: vi.fn(),
  service: {
    get: vi.fn(),
    configure: vi.fn(),
    connect: vi.fn(),
    cancel: vi.fn(),
    disconnect: vi.fn(),
    dispose: vi.fn(),
  },
}))

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return state.isPackaged
    },
    isReady: () => state.appReady,
    getPath: () => '/tmp/nawa-connections-ipc-test',
    on: (event: string, callback: (event?: { defaultPrevented: boolean }) => void) =>
      state.appListeners.set(event, callback),
    once: (event: string, callback: (event?: { defaultPrevented: boolean }) => void) =>
      state.appListeners.set(event, callback),
  },
  ipcMain: {
    handle: (channel: string, handler: Handler) => state.handlers.set(channel, handler),
  },
  safeStorage: {
    isEncryptionAvailable: () => state.encryptionAvailable,
    getSelectedStorageBackend: state.storageBackend,
    encryptString: state.encrypt,
    decryptString: state.decrypt,
  },
  shell: { openExternal: state.openExternal },
}))

vi.mock('../src/main/connections/vault', () => ({
  ConnectionVault: class {
    constructor(_path: string, cipher: ConnectionCipher) {
      state.cipher = cipher
    }
  },
}))

vi.mock('../src/main/connections/service', () => ({
  ConnectionsService: class {
    constructor(options: ServiceOptions) {
      state.options = options
      return state.service
    }
  },
}))

import { registerConnectionsIpc } from '../src/main/connections/ipc'

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
const rendererUrl = 'http://localhost:5199/'

beforeEach(() => {
  vi.resetAllMocks()
  state.handlers.clear()
  state.appListeners.clear()
  state.options = undefined
  state.cipher = undefined
  state.appReady = true
  state.isPackaged = false
  state.encryptionAvailable = true
  state.backend = 'gnome_libsecret'
  state.storageBackend.mockImplementation(() => state.backend)
  state.service.get.mockReturnValue({ accounts: [], providers: [], secureStorageAvailable: true })
  vi.stubEnv('ELECTRON_RENDERER_URL', rendererUrl)
  Object.defineProperty(process, 'platform', { ...platform, value: 'linux' })
})

afterEach(() => {
  vi.unstubAllEnvs()
  Object.defineProperty(process, 'platform', platform)
})

function fixture() {
  const sender = Object.assign(new EventEmitter(), {
    mainFrame: { url: `${rendererUrl}#settings` },
    send: vi.fn(),
  })
  const window = { webContents: sender, isDestroyed: vi.fn(() => false) }
  const settingsSender = Object.assign(new EventEmitter(), {
    mainFrame: { url: `${rendererUrl}#settings` },
    send: vi.fn(),
  })
  const settingsWindow = { webContents: settingsSender, isDestroyed: vi.fn(() => false) }
  let current: typeof window | null = window
  let currentSettings: typeof settingsWindow | null = settingsWindow
  registerConnectionsIpc(
    () => current as unknown as BrowserWindow | null,
    () => currentSettings as unknown as BrowserWindow | null,
  )
  const handler = state.handlers.get(CONNECTIONS_CHANNEL)!
  const event = { sender, senderFrame: sender.mainFrame }
  return {
    sender,
    window,
    event,
    handler,
    settingsSender,
    settingsWindow,
    settingsEvent: { sender: settingsSender, senderFrame: settingsSender.mainFrame },
    closeSettings: () => {
      currentSettings = null
    },
    close: () => {
      current = null
    },
    invoke: (action: unknown, ...args: unknown[]) => handler(event, action, ...args),
  }
}

describe('connected-account IPC authority', () => {
  it('allows the registered native Settings frame and publishes metadata to both windows', async () => {
    const { handler, settingsEvent, settingsSender, sender, close, closeSettings } = fixture()
    await expect(handler(settingsEvent, 'get')).resolves.toMatchObject({
      secureStorageAvailable: true,
    })
    const setup = { provider: 'microsoft', clientId: 'desktop-client' }
    await handler(settingsEvent, 'configure', setup)
    expect(state.service.configure).toHaveBeenCalledExactlyOnceWith(setup)
    state.options!.changed()
    expect(sender.send).toHaveBeenCalledExactlyOnceWith(CONNECTIONS_CHANGED)
    expect(settingsSender.send).toHaveBeenCalledExactlyOnceWith(CONNECTIONS_CHANGED)
    close()
    await expect(handler(settingsEvent, 'get')).resolves.toMatchObject({ accounts: [] })
    state.options!.changed()
    expect(sender.send).toHaveBeenCalledOnce()
    expect(settingsSender.send).toHaveBeenCalledTimes(2)
    closeSettings()
    await expect(handler(settingsEvent, 'get')).rejects.toThrow('only in Nawa settings')
    state.options!.changed()
    expect(settingsSender.send).toHaveBeenCalledTimes(2)
  })

  it('rejects Settings child frames, navigation and destroyed windows without invoking the broker', async () => {
    const { handler, settingsEvent, settingsSender, settingsWindow } = fixture()
    await expect(
      handler({ ...settingsEvent, senderFrame: { ...settingsSender.mainFrame } }, 'configure', {}),
    ).rejects.toThrow('only in Nawa settings')
    settingsSender.mainFrame.url = `${rendererUrl}other.html#settings`
    await expect(handler(settingsEvent, 'configure', {})).rejects.toThrow('only in Nawa settings')
    state.options!.changed()
    settingsSender.mainFrame.url = `${rendererUrl}#settings`
    settingsWindow.isDestroyed.mockReturnValue(true)
    await expect(handler(settingsEvent, 'configure', {})).rejects.toThrow('only in Nawa settings')
    state.options!.changed()
    expect(state.service.configure).not.toHaveBeenCalled()
    expect(settingsSender.send).not.toHaveBeenCalled()
  })

  it('allows the current main shell frame, including hash navigation', async () => {
    const { invoke, sender } = fixture()
    await expect(invoke('get')).resolves.toMatchObject({ secureStorageAvailable: true })
    sender.mainFrame.url = `${rendererUrl}#chat`
    await invoke('get')
    const setup = { provider: 'google', clientId: 'example.apps.googleusercontent.com' }
    await invoke('configure', setup)
    await invoke('disconnect', 'account-id')
    await invoke('cancel')
    expect(state.service.get).toHaveBeenCalledTimes(2)
    expect(state.service.configure).toHaveBeenCalledWith(setup)
    expect(state.service.disconnect).toHaveBeenCalledWith('account-id')
    expect(state.service.cancel).toHaveBeenCalledOnce()
  })

  it('rejects other windows, child frames and missing frames before reaching the service', async () => {
    const { event, handler, sender } = fixture()
    const foreign = { ...sender, mainFrame: { ...sender.mainFrame } }
    const invalid = [
      { ...event, senderFrame: { ...sender.mainFrame } },
      { ...event, senderFrame: null },
      { sender: foreign, senderFrame: foreign.mainFrame },
      { sender: foreign, senderFrame: sender.mainFrame },
    ]
    for (const candidate of invalid) {
      await expect(handler(candidate, 'get')).rejects.toThrow('only in Nawa settings')
      await expect(handler(candidate, 'configure', {})).rejects.toThrow('only in Nawa settings')
      await expect(handler(candidate, 'connect', {})).rejects.toThrow('only in Nawa settings')
    }
    expect(state.service.get).not.toHaveBeenCalled()
    expect(state.service.configure).not.toHaveBeenCalled()
    expect(state.service.connect).not.toHaveBeenCalled()
  })

  it.each([
    'https://example.test/',
    'http://localhost:5199.evil.test/',
    'http://localhost:5200/',
    'http://localhost:5199/other.html',
    'http://localhost:5199/?untrusted=true',
  ])('rejects a shell navigated to %s', async (url) => {
    const { invoke, sender } = fixture()
    sender.mainFrame.url = url
    await expect(invoke('get')).rejects.toThrow('only in Nawa settings')
    await expect(invoke('cancel')).rejects.toThrow('only in Nawa settings')
    expect(state.service.get).not.toHaveBeenCalled()
    expect(state.service.cancel).not.toHaveBeenCalled()
  })

  it('rejects destroyed or absent application windows', async () => {
    const { invoke, window, close } = fixture()
    window.isDestroyed.mockReturnValue(true)
    await expect(invoke('get')).rejects.toThrow('only in Nawa settings')
    close()
    await expect(invoke('get')).rejects.toThrow('only in Nawa settings')
    expect(state.service.get).not.toHaveBeenCalled()
  })

  it('ignores a development renderer override in a packaged application', async () => {
    state.isPackaged = true
    const { invoke } = fixture()
    await expect(invoke('get')).rejects.toThrow('only in Nawa settings')
    expect(state.service.get).not.toHaveBeenCalled()
  })

  it('sends metadata-change notifications only to the current trusted shell', () => {
    const { sender, window, close } = fixture()
    state.options!.changed()
    expect(sender.send).toHaveBeenCalledExactlyOnceWith(CONNECTIONS_CHANGED)
    sender.send.mockClear()
    sender.mainFrame.url = 'https://example.test/'
    state.options!.changed()
    sender.mainFrame.url = `${rendererUrl}#settings`
    window.isDestroyed.mockReturnValue(true)
    state.options!.changed()
    close()
    state.options!.changed()
    expect(sender.send).not.toHaveBeenCalled()
  })

  it('rejects malformed IPC calls without invoking an account operation', async () => {
    const { invoke } = fixture()
    await expect(invoke('configure', {}, {})).rejects.toThrow('Invalid connection request')
    await expect(invoke('disconnect', { id: 'account-id' })).rejects.toThrow()
    await expect(invoke('execute', { operation: 'mail.send' })).rejects.toThrow()
    expect(state.service.configure).not.toHaveBeenCalled()
    expect(state.service.disconnect).not.toHaveBeenCalled()
    expect(state.service.connect).not.toHaveBeenCalled()
  })

  it('returns approved errors without leaking unexpected internal error details', async () => {
    const { invoke } = fixture()
    state.service.configure.mockImplementationOnce(() => {
      throw new Error('private-client-secret private-refresh-token')
    })
    await expect(invoke('configure', {})).rejects.toThrow(
      'The connected service request failed. Check the account in Settings → Connections and try again.',
    )
    state.service.configure.mockImplementationOnce(() => {
      throw new ConnectionError('setup-required', 'Set up the Google Desktop client first.')
    })
    await expect(invoke('configure', {})).rejects.toThrow('Set up the Google Desktop client first.')
  })
})

describe('connected-account IPC lifecycle', () => {
  it('cancels pending sign-in on a main-document navigation or renderer destruction', async () => {
    const { sender, invoke } = fixture()
    let finish!: (value: unknown) => void
    state.service.connect.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const input = { provider: 'google', services: [{ service: 'gmail', access: 'read' }] }
    const pending = invoke('connect', input)
    expect(state.service.connect).toHaveBeenCalledWith(input)
    expect(sender.listenerCount('destroyed')).toBe(1)
    expect(sender.listenerCount('did-start-navigation')).toBe(1)
    sender.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
    sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    expect(state.service.cancel).not.toHaveBeenCalled()
    sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    sender.emit('destroyed')
    expect(state.service.cancel).toHaveBeenCalledTimes(2)
    finish({ id: 'account-id' })
    await expect(pending).resolves.toEqual({ id: 'account-id' })
    expect(sender.listenerCount('destroyed')).toBe(0)
    expect(sender.listenerCount('did-start-navigation')).toBe(0)
  })

  it('removes pending sign-in lifecycle listeners when authorization fails', async () => {
    const { sender, invoke } = fixture()
    state.service.connect.mockRejectedValue(new ConnectionError('cancelled', 'Sign-in cancelled.'))
    await expect(invoke('connect', {})).rejects.toThrow('Sign-in cancelled.')
    expect(sender.listenerCount('destroyed')).toBe(0)
    expect(sender.listenerCount('did-start-navigation')).toBe(0)
    sender.emit('destroyed')
    expect(state.service.cancel).not.toHaveBeenCalled()
  })

  it('cancels sign-in before quit and disposes account requests on quit', () => {
    fixture()
    state.appListeners.get('before-quit')!({ defaultPrevented: true })
    expect(state.service.cancel).not.toHaveBeenCalled()
    expect(state.service.dispose).not.toHaveBeenCalled()
    state.appListeners.get('before-quit')!({ defaultPrevented: false })
    expect(state.service.cancel).toHaveBeenCalledOnce()
    state.appListeners.get('will-quit')!()
    expect(state.service.dispose).toHaveBeenCalledOnce()
  })
})

describe('connected-account OS storage selection', () => {
  it.each(['basic_text', 'unknown'])('rejects the Linux %s storage backend', (backend) => {
    state.backend = backend
    fixture()
    expect(state.cipher!.available()).toBe(false)
  })

  it.each(['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'])(
    'allows the Linux %s protected storage backend',
    (backend) => {
      state.backend = backend
      fixture()
      expect(state.cipher!.available()).toBe(true)
    },
  )

  it('rejects storage before Electron is ready or when the OS keyring is unavailable', () => {
    fixture()
    state.appReady = false
    expect(state.cipher!.available()).toBe(false)
    state.appReady = true
    state.encryptionAvailable = false
    expect(state.cipher!.available()).toBe(false)
    expect(state.storageBackend).not.toHaveBeenCalled()
  })

  it.each(['darwin', 'win32'])(
    'uses available native storage on %s without Linux probing',
    (value) => {
      Object.defineProperty(process, 'platform', { ...platform, value })
      fixture()
      expect(state.cipher!.available()).toBe(true)
      expect(state.storageBackend).not.toHaveBeenCalled()
      state.encryptionAvailable = false
      expect(state.cipher!.available()).toBe(false)
    },
  )
})
