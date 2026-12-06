import { EventEmitter } from 'node:events'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultAiSettings, REDACTED_AI_KEY, type AiSettings } from '@nawa/ai-provider'
import type { LocalModelsService } from '../src/main/local-models/service'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => Promise<any>>(),
  read: vi.fn(),
  test: vi.fn(),
  inspect: vi.fn(),
  fingerprint: vi.fn(),
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, fn: (...args: any[]) => Promise<any>) => mocks.handlers.set(name, fn),
  },
}))
vi.mock('@nawa/electron-utils/desktop-ai-ipc', () => ({ readDesktopAiSettings: mocks.read }))
vi.mock('../src/main/general-agent/model-readiness', () => ({
  testGeneralAgentModel: mocks.test,
  inspectGeneralAgentReadiness: mocks.inspect,
}))
import { registerModelReadinessIpc } from '../src/main/general-agent/model-readiness-ipc'

const sender = (id: number) =>
  Object.assign(new EventEmitter(), { id, mainFrame: {}, isDestroyed: () => false })
function settings(): AiSettings {
  const value = defaultAiSettings()
  value.provider = 'custom'
  value.chatModels = [
    {
      id: 'local',
      name: 'Local',
      provider: 'custom',
      config: { apiKey: 'saved-secret', model: 'fixture', baseUrl: 'http://127.0.0.1:8080/v1' },
    },
  ]
  value.selectedChatModelId = 'local'
  return value
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.handlers.clear()
  mocks.read.mockReturnValue(settings())
  mocks.test.mockResolvedValue({ status: 'passed' })
  mocks.inspect.mockResolvedValue({ status: 'untested' })
  mocks.fingerprint.mockResolvedValue({ kind: 'external' })
})
const register = (home: ReturnType<typeof sender>) =>
  registerModelReadinessIpc((value) => value.id === home.id, {
    readinessFingerprint: mocks.fingerprint,
  } as unknown as LocalModelsService)

it('rejects non-home senders and child frames for test, inspection and cancellation', async () => {
  const home = sender(1),
    other = sender(2)
  register(home)
  for (const action of ['test', 'readiness', 'cancel']) {
    const handler = mocks.handlers.get(`ai:general-agent-${action}`)!
    await expect(
      handler({ sender: other, senderFrame: other.mainFrame }, settings()),
    ).rejects.toThrow('only in Nawa settings')
    await expect(handler({ sender: home, senderFrame: {} }, settings())).rejects.toThrow(
      'only in Nawa settings',
    )
  }
  expect(mocks.test).not.toHaveBeenCalled()
  expect(mocks.inspect).not.toHaveBeenCalled()
})

it('restores only the selected saved profile credential and never turns passive inspection into a model test', async () => {
  const home = sender(1),
    candidate = settings()
  register(home)
  candidate.chatModels![0].config.apiKey = REDACTED_AI_KEY
  const event = { sender: home, senderFrame: home.mainFrame }
  await mocks.handlers.get('ai:general-agent-readiness')!(event, candidate)
  expect(mocks.test).not.toHaveBeenCalled()
  expect(mocks.inspect.mock.calls[0][0].providers.custom).toMatchObject({
    apiKey: 'saved-secret',
    model: 'fixture',
  })
  await mocks.handlers.get('ai:general-agent-test')!(event, candidate)
  expect(mocks.test.mock.calls[0][0].providers.custom.apiKey).toBe('saved-secret')
  expect(home.listenerCount('destroyed')).toBe(0)
})

it.each(['cancel', 'destroy'] as const)(
  'allows one probe per settings window and aborts on %s',
  async (action) => {
    const home = sender(1),
      event = { sender: home, senderFrame: home.mainFrame }
    register(home)
    mocks.test.mockImplementation(
      async (_settings, { signal }) =>
        new Promise((resolve) =>
          signal.addEventListener(
            'abort',
            () => resolve({ status: 'error', reason: 'cancelled' }),
            { once: true },
          ),
        ),
    )
    const handler = mocks.handlers.get('ai:general-agent-test')!
    const first = handler(event, settings())
    await expect(handler(event, settings())).rejects.toThrow('already running')
    if (action === 'cancel') await mocks.handlers.get('ai:general-agent-cancel')!(event)
    else home.emit('destroyed')
    expect(await first).toMatchObject({ status: 'error', reason: 'cancelled' })
    expect(home.listenerCount('destroyed')).toBe(0)
    mocks.test.mockResolvedValueOnce({ status: 'passed' })
    await expect(handler(event, settings())).resolves.toMatchObject({ status: 'passed' })
  },
)
