import { EventEmitter } from 'node:events'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  AiTimeoutError,
  defaultAiSettings,
  type AiSettings,
  type AiStreamRequest,
  type StreamCallbacks,
} from '@nawa/ai-provider'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  read: vi.fn(),
  stream: vi.fn(),
}))
vi.mock('electron', () => ({
  app: { getPath: () => '/settings-fixture', getVersion: () => 'test', once: vi.fn() },
  ipcMain: {
    handle: (name: string, handler: (...args: unknown[]) => unknown) =>
      mocks.handlers.set(name, handler),
  },
  net: { fetch: vi.fn() },
  safeStorage: {},
  webContents: { getAllWebContents: () => [] },
}))
vi.mock('../src/ai-settings-store', () => ({
  createAiSettingsStore: () => ({ read: mocks.read }),
}))
vi.mock('../src/directory-stage', () => ({ assertDirectoryStagePicker: vi.fn() }))
vi.mock('@nawa/ai-provider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nawa/ai-provider')>()),
  streamForProvider: mocks.stream,
}))
import { registerDesktopAiIpc, streamDesktopAi } from '../src/desktop-ai-ipc'

function settings(model = 'saved-model', apiKey = 'saved-secret'): AiSettings {
  const value = defaultAiSettings()
  value.provider = 'openai'
  value.providers.openai = { ...value.providers.openai, model, apiKey }
  return value
}
function request(id = 'request'): AiStreamRequest {
  return {
    requestId: id,
    system: 'System',
    messages: [{ role: 'user', text: 'Hello' }],
    settings: settings('untrusted-model', 'untrusted-secret'),
  }
}
function sender(id: number) {
  return Object.assign(new EventEmitter(), { id, isDestroyed: () => false, send: vi.fn() })
}
beforeEach(() => {
  mocks.handlers.clear()
  mocks.stream.mockReset()
  mocks.read.mockReset().mockReturnValue(settings())
})

it('resolves renderer streams from saved credentials but honors a backend captured profile', async () => {
  const chunks = vi.fn()
  await streamDesktopAi(request(), new AbortController().signal, chunks)
  expect(mocks.stream.mock.calls[0][1]).toMatchObject({
    model: 'saved-model',
    apiKey: 'saved-secret',
  })
  const captured = settings('captured-model', 'captured-secret')
  mocks.read.mockReturnValue(settings('subsequent-model', 'subsequent-secret'))
  await streamDesktopAi(request(), new AbortController().signal, chunks, captured)
  expect(mocks.stream.mock.calls[1][1]).toBe(captured.providers.openai)
  expect(mocks.read).toHaveBeenCalledTimes(1)
  expect(chunks).toHaveBeenLastCalledWith({
    requestId: 'request',
    type: 'done',
    stopReason: undefined,
  })
})

it('maps stream errors and cancellation through the same provider boundary', async () => {
  const chunks = vi.fn()
  mocks.stream.mockRejectedValueOnce(new AiTimeoutError(1000))
  await streamDesktopAi(request(), new AbortController().signal, chunks, settings())
  expect(chunks).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: 'error', errorCode: 'timeout' }),
  )
  const controller = new AbortController()
  controller.abort()
  mocks.stream.mockRejectedValueOnce(new Error('aborted'))
  await streamDesktopAi(request(), controller.signal, chunks, settings())
  expect(chunks).toHaveBeenLastCalledWith({ requestId: 'request', type: 'done' })
})

it('scopes duplicate detection and cancellation to the initiating renderer', async () => {
  const signals: AbortSignal[] = []
  mocks.stream.mockImplementation(async (...args: unknown[]) => {
    const callbacks = args[6] as StreamCallbacks
    signals.push(callbacks.signal!)
    await new Promise<void>((resolve) =>
      callbacks.signal!.addEventListener('abort', () => resolve(), { once: true }),
    )
  })
  registerDesktopAiIpc()
  const first = sender(1),
    second = sender(2)
  const start = mocks.handlers.get('ai:stream')!
  const cancel = mocks.handlers.get('ai:stream-cancel')!
  const a = start({ sender: first }, request('same-id')) as Promise<void>
  const b = start({ sender: second }, request('same-id')) as Promise<void>
  await expect(start({ sender: first }, request('same-id'))).rejects.toThrow('already active')
  expect(signals).toHaveLength(2)
  cancel({ sender: first }, 'same-id')
  expect(signals[0].aborted).toBe(true)
  expect(signals[1].aborted).toBe(false)
  second.emit('destroyed')
  await Promise.all([a, b])
  expect(signals[1].aborted).toBe(true)
  expect(first.listenerCount('destroyed')).toBe(0)
  expect(second.listenerCount('destroyed')).toBe(0)
})
