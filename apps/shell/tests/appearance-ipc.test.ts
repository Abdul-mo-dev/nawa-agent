import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HomeApi } from '../src/shared/home-api'
import { HOME_CHANNELS } from '../src/shared/home-api'
import {
  APPEARANCE_PREFERENCES_CHANGED,
  DEFAULT_APPEARANCE_PREFERENCES,
  GET_EDITOR_APPEARANCE_PREFERENCES,
} from '../src/shared/appearance-preferences'
import { readAppSettings } from '../src/main/app-settings'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  exposed: new Map<string, unknown>(),
  contents: vi.fn(),
  invoke: vi.fn(),
  on: vi.fn(),
  remove: vi.fn(),
  send: vi.fn(),
}))
vi.mock('electron', () => ({
  app: { isPackaged: false },
  ipcMain: {
    handle: (channel: string, handler: (...args: any[]) => any) =>
      mocks.handlers.set(channel, handler),
  },
  webContents: { getAllWebContents: mocks.contents },
  contextBridge: {
    exposeInMainWorld: (name: string, api: unknown) => mocks.exposed.set(name, api),
  },
  ipcRenderer: {
    invoke: mocks.invoke,
    on: mocks.on,
    removeListener: mocks.remove,
    send: mocks.send,
  },
  webUtils: { getPathForFile: () => '' },
}))
import { registerAppearanceIpc } from '../src/main/appearance-ipc'
import { installDirectoryEditorBridge } from '../../../packages/electron-utils/src/directory-editor-preload'
import '../src/preload/index'
installDirectoryEditorBridge()

const api = mocks.exposed.get('aiOffice') as HomeApi
let directory: string
let settingsPath: string
beforeEach(() => {
  vi.clearAllMocks()
  mocks.handlers.clear()
  vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5199/')
  directory = mkdtempSync(join(tmpdir(), 'nawa-appearance-ipc-'))
  settingsPath = join(directory, 'app-settings.json')
})
afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

function fixture() {
  const makeSender = (url = 'http://localhost:5199/#workspace') => ({
    mainFrame: { url },
    isDestroyed: () => false,
    send: vi.fn(),
  })
  const sender = makeSender(),
    otherShell = makeSender(),
    settings = makeSender('http://localhost:5199/#settings'),
    editor = makeSender('nawa-app://docs/index.html?file=example.docx'),
    foreign = makeSender('https://example.org/')
  const assertSender = vi.fn()
  registerAppearanceIpc({
    settingsPath: () => settingsPath,
    isHomeSender: (candidate) => candidate === sender || candidate === otherShell,
    isSettingsSender: (candidate) => candidate === settings,
    isEditorSender: (candidate) => candidate === editor,
    assertSender,
  })
  mocks.contents.mockReturnValue([sender, otherShell, settings, editor, foreign])
  const get = mocks.handlers.get(HOME_CHANNELS.getAppearancePreferences)!
  const set = mocks.handlers.get(HOME_CHANNELS.setAppearancePreferences)!
  const editorGet = mocks.handlers.get(GET_EDITOR_APPEARANCE_PREFERENCES)!
  const event = { sender, senderFrame: sender.mainFrame }
  mocks.invoke.mockImplementation(async (channel, ...args) =>
    mocks.handlers.get(channel)!(event, ...args),
  )
  return { sender, otherShell, settings, editor, foreign, assertSender, event, get, set, editorGet }
}

describe('appearance IPC and preload', () => {
  it('shares persisted preferences with the registered native Settings frame while rejecting lookalike pages', () => {
    const { settings, sender, editor, foreign, get, set } = fixture()
    const event = { sender: settings, senderFrame: settings.mainFrame }
    expect(get(event)).toEqual(DEFAULT_APPEARANCE_PREFERENCES)
    const next = set(event, { pattern: 'none' })
    expect(sender.send).toHaveBeenCalledWith(APPEARANCE_PREFERENCES_CHANGED, next)
    expect(settings.send).toHaveBeenCalledWith(APPEARANCE_PREFERENCES_CHANGED, next)
    expect(editor.send).toHaveBeenCalledWith(APPEARANCE_PREFERENCES_CHANGED, next)
    expect(() => set({ ...event, senderFrame: { ...settings.mainFrame } }, {})).toThrow(
      'main application frame',
    )
    foreign.mainFrame.url = settings.mainFrame.url
    expect(() => get({ sender: foreign, senderFrame: foreign.mainFrame })).toThrow(
      'main application frame',
    )
    settings.mainFrame.url = 'http://localhost:5199/other.html#settings'
    expect(() => get(event)).toThrow('main application frame')
    settings.send.mockClear()
    set({ sender, senderFrame: sender.mainFrame }, { pattern: 'floral' })
    expect(settings.send).not.toHaveBeenCalled()
  })

  it('gives registered file editors a read-only bridge and live saved preferences', async () => {
    const { editor, set, event } = fixture()
    const bridge = mocks.exposed.get('nawaAppearance') as {
      get(): Promise<unknown>
      onChanged(listener: (preferences: unknown) => void): () => void
    }
    expect(Object.keys(bridge).sort()).toEqual(['get', 'onChanged'])
    const editorEvent = { sender: editor, senderFrame: editor.mainFrame }
    mocks.invoke.mockImplementation(async (channel) => mocks.handlers.get(channel)!(editorEvent))
    await expect(bridge.get()).resolves.toEqual(DEFAULT_APPEARANCE_PREFERENCES)
    expect(() => set(editorEvent, { pattern: 'none' })).toThrow('main application frame')
    const next = set(event, { pattern: 'lattice' })
    expect(editor.send).toHaveBeenCalledWith(APPEARANCE_PREFERENCES_CHANGED, next)
    const changed = vi.fn()
    const unsubscribe = bridge.onChanged(changed)
    const listener = mocks.on.mock.calls.find(
      ([channel]) => channel === APPEARANCE_PREFERENCES_CHANGED,
    )![1]
    listener({}, next)
    expect(changed).toHaveBeenCalledWith(next)
    unsubscribe()
    expect(mocks.remove).toHaveBeenCalledWith(APPEARANCE_PREFERENCES_CHANGED, listener)
  })

  it('rejects editor child frames, navigation, unregistered pages and staged senders', () => {
    const { editorGet, editor, foreign, assertSender } = fixture()
    for (const invalid of [
      { sender: editor, senderFrame: { ...editor.mainFrame } },
      { sender: foreign, senderFrame: foreign.mainFrame },
    ])
      expect(() => editorGet(invalid)).toThrow('registered editor frame')
    foreign.mainFrame.url = 'nawa-app://docs/index.html'
    expect(() => editorGet({ sender: foreign, senderFrame: foreign.mainFrame })).toThrow(
      'registered editor frame',
    )
    editor.mainFrame.url = 'https://example.org/'
    const editorEvent = { sender: editor, senderFrame: editor.mainFrame }
    expect(() => editorGet(editorEvent)).toThrow('registered editor frame')
    editor.mainFrame.url = 'nawa-app://docs/other.html'
    expect(() => editorGet(editorEvent)).toThrow('registered editor frame')
    editor.mainFrame.url = 'nawa-app://docs/index.html'
    assertSender.mockImplementation(() => {
      throw new Error('Staged editor')
    })
    expect(() => editorGet(editorEvent)).toThrow('registered editor frame')
  })

  it('round-trips real preload calls and broadcasts only after persistence succeeds', async () => {
    const { sender, otherShell, foreign } = fixture()
    sender.send.mockImplementation((channel, preferences) => {
      expect(channel).toBe(APPEARANCE_PREFERENCES_CHANGED)
      expect(readAppSettings(settingsPath).appearancePreferences).toEqual(preferences)
    })
    await expect(api.getAppearancePreferences()).resolves.toEqual(DEFAULT_APPEARANCE_PREFERENCES)
    const next = await api.setAppearancePreferences({ pattern: 'floral', chat: false })
    expect(next).toEqual({ ...DEFAULT_APPEARANCE_PREFERENCES, pattern: 'floral', chat: false })
    expect(sender.send).toHaveBeenCalledTimes(1)
    expect(otherShell.send).toHaveBeenCalledWith(APPEARANCE_PREFERENCES_CHANGED, next)
    expect(foreign.send).not.toHaveBeenCalled()
    await expect(api.setAppearancePreferences({ pattern: 'floral' })).resolves.toEqual(next)
    expect(sender.send).toHaveBeenCalledTimes(1)
    const changed = vi.fn(),
      unsubscribe = api.onAppearancePreferencesChanged(changed)
    const listener = mocks.on.mock.calls.find(
      ([channel]) => channel === APPEARANCE_PREFERENCES_CHANGED,
    )![1]
    listener({}, next)
    expect(changed).toHaveBeenCalledWith(next)
    unsubscribe()
    expect(mocks.remove).toHaveBeenCalledWith(APPEARANCE_PREFERENCES_CHANGED, listener)
  })

  it('rejects child frames, unrelated senders, navigated pages and staged editors', () => {
    const { get, set, sender, foreign, assertSender, event } = fixture()
    for (const invalid of [
      { sender, senderFrame: { ...sender.mainFrame } },
      { sender: foreign, senderFrame: foreign.mainFrame },
    ]) {
      expect(() => get(invalid)).toThrow('main application frame')
      expect(() => set(invalid, { pattern: 'none' })).toThrow('main application frame')
    }
    sender.mainFrame.url = 'http://localhost:5199/other.html'
    expect(() => set(event, { pattern: 'none' })).toThrow('main application frame')
    sender.mainFrame.url = 'http://localhost:5199/'
    assertSender.mockImplementation(() => {
      throw new Error('Staged editor')
    })
    expect(() => set(event, { pattern: 'none' })).toThrow('Staged editor')
    expect(sender.send).not.toHaveBeenCalled()
  })

  it('propagates a durable-write failure through the preload without broadcasting or changing cached preferences', async () => {
    const { sender, otherShell } = fixture()
    await api.getAppearancePreferences()
    mkdirSync(settingsPath)
    await expect(api.setAppearancePreferences({ pattern: 'none' })).rejects.toThrow()
    await expect(api.getAppearancePreferences()).resolves.toEqual(DEFAULT_APPEARANCE_PREFERENCES)
    expect(sender.send).not.toHaveBeenCalled()
    expect(otherShell.send).not.toHaveBeenCalled()
    rmSync(settingsPath, { recursive: true })
    await expect(api.setAppearancePreferences({ pattern: 'none' })).resolves.toMatchObject({
      pattern: 'none',
    })
    expect(sender.send).toHaveBeenCalledTimes(1)
  })

  it('does not fail a saved change when one shell closes during delivery', async () => {
    const { sender, otherShell } = fixture()
    sender.send.mockImplementation(() => {
      throw new Error('Renderer closed')
    })
    const next = await api.setAppearancePreferences({ color: 'neutral' })
    expect(readAppSettings(settingsPath).appearancePreferences).toEqual(next)
    expect(otherShell.send).toHaveBeenCalledWith(APPEARANCE_PREFERENCES_CHANGED, next)
  })

  it('normalizes malformed main-process payloads at the preload boundary', async () => {
    mocks.invoke.mockResolvedValue({ pattern: 'floral', sidebar: 'true' })
    await expect(api.getAppearancePreferences()).resolves.toEqual({
      ...DEFAULT_APPEARANCE_PREFERENCES,
      pattern: 'floral',
    })
    const changed = vi.fn()
    api.onAppearancePreferencesChanged(changed)
    const listener = mocks.on.mock.calls.find(
      ([channel]) => channel === APPEARANCE_PREFERENCES_CHANGED,
    )![1]
    listener({}, null)
    expect(changed).toHaveBeenCalledWith(DEFAULT_APPEARANCE_PREFERENCES)
  })
})
