import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WorkspaceRunApi } from '../src/shared/workspace-run-api'

const mocks = vi.hoisted(() => ({
  register: vi.fn(),
  expose: vi.fn(),
  invoke: vi.fn(),
  on: vi.fn(),
  remove: vi.fn(),
  service: {
    start: vi.fn(),
    get: vi.fn(),
    getRequest: vi.fn(),
    list: vi.fn(),
    stop: vi.fn(),
    retrySave: vi.fn(),
    approve: vi.fn(),
    respond: vi.fn(),
  },
}))
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '/history-fixture' },
  ipcMain: { handle: mocks.register },
  contextBridge: { exposeInMainWorld: mocks.expose },
  ipcRenderer: { invoke: mocks.invoke, on: mocks.on, removeListener: mocks.remove },
}))
vi.mock('../src/main/agents/workspace-service', () => ({
  WorkspaceRunService: class {
    constructor() {
      Object.assign(this, mocks.service)
    }
  },
}))
vi.mock('@nawa/electron-utils/desktop-ai-ipc', () => ({ readDesktopAiSettings: vi.fn() }))
vi.mock('../src/main/agents/model-transport', () => ({ backendModelTransport: vi.fn() }))
vi.mock('../src/main/agents/run-coordinator', () => ({ applicationRunCoordinator: vi.fn() }))
import { registerWorkspaceRunIpc } from '../src/main/agents/workspace-ipc'

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5199/')
})
afterEach(() => vi.unstubAllEnvs())
function fixture() {
  const sender = Object.assign(new EventEmitter(), {
    mainFrame: { url: 'http://localhost:5199/#workspace' },
    isDestroyed: () => false,
    send: vi.fn(),
  })
  registerWorkspaceRunIpc({ isHomeSender: (candidate) => candidate === sender } as never)
  const handler = mocks.register.mock.calls[0][1]
  const call = (action: string, ...args: unknown[]) =>
    handler({ sender, senderFrame: sender.mainFrame }, action, ...args)
  return { sender, handler, call }
}

it('rejects foreign frames and navigated shell documents before accessing run state', async () => {
  const { sender, handler, call } = fixture()
  await expect(handler({ sender, senderFrame: { ...sender.mainFrame } }, 'list')).rejects.toThrow(
    'Nawa shell',
  )
  sender.mainFrame.url = 'http://localhost:5199/editor.html'
  await expect(call('list')).rejects.toThrow('Nawa shell')
  expect(mocks.service.list).not.toHaveBeenCalled()
  sender.mainFrame.url = 'http://localhost:5199/#other-shell-route'
  await call('list')
  expect(mocks.service.list).toHaveBeenCalledOnce()
})

it('round-trips correlated recovery and global discovery through the real preload contract', async () => {
  const { handler, sender } = fixture()
  mocks.invoke.mockImplementation((_channel, action, ...args) =>
    handler({ sender, senderFrame: sender.mainFrame }, action, ...args),
  )
  await import('../src/preload/workspace-runs')
  expect(mocks.expose).toHaveBeenCalledWith('nawaWorkspaceRuns', expect.any(Object))
  const api = mocks.expose.mock.calls[0][1] as WorkspaceRunApi
  const id = randomUUID(),
    requestId = randomUUID()
  await api.get(id, requestId)
  expect(mocks.service.getRequest).toHaveBeenCalledWith(id, requestId)
  expect(mocks.service.get).not.toHaveBeenCalled()
  await api.get(id)
  expect(mocks.service.get).toHaveBeenCalledWith(id)
  await api.list()
  expect(mocks.service.list).toHaveBeenCalledOnce()
  await api.retrySave(id, requestId)
  expect(mocks.service.retrySave).toHaveBeenCalledWith(id, requestId)
  const changed = vi.fn(),
    unsubscribe = api.onChanged(changed)
  const listener = mocks.on.mock.calls[0][1]
  listener({}, id)
  expect(changed).toHaveBeenCalledWith(id)
  unsubscribe()
  expect(mocks.remove).toHaveBeenCalledWith('nawa:workspace-run:changed', listener)
})

it('rejects malformed identities and review decisions without calling service controls', async () => {
  const { call } = fixture()
  await expect(call('get', randomUUID(), 'not-a-request')).rejects.toThrow('request ID')
  await expect(call('stop', randomUUID(), 'not-a-token')).rejects.toThrow('run token')
  await expect(call('approve', randomUUID(), randomUUID(), 1, 'yes')).rejects.toThrow('operation')
  expect(mocks.service.getRequest).not.toHaveBeenCalled()
  expect(mocks.service.stop).not.toHaveBeenCalled()
  expect(mocks.service.approve).not.toHaveBeenCalled()
})
