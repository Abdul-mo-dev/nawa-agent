import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DIRECTORY_ACTION_CHANNEL } from '../src/shared/directory-actions-api'
import { FILE_SEARCH_CHANNEL } from '../src/shared/file-search-api'

const state = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => Promise<unknown>>(),
  listeners: new Map<string, () => void>(),
  rag: vi.fn(),
  analytics: vi.fn(),
  remote: vi.fn(),
  myAgent: vi.fn(),
  searchSettings: vi.fn(),
  searchSave: vi.fn(),
  searchIndex: vi.fn(),
  searchStop: vi.fn(),
  refreshStop: vi.fn(),
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => 'native-settings-test',
    once: (name: string, callback: () => void) => state.listeners.set(name, callback),
  },
  ipcMain: {
    handle: (name: string, callback: (...args: any[]) => Promise<unknown>) =>
      state.handlers.set(name, callback),
  },
  shell: {},
}))
vi.mock('../src/main/directory-file-index/service', () => ({
  DirectorySearchService: class {
    settings = state.searchSettings
    saveSettings = state.searchSave
    indexFolder = state.searchIndex
    stop = state.searchStop
  },
}))
vi.mock('../src/main/rag/service', () => ({ registerRagIpc: state.rag }))
vi.mock('../src/main/analytics/service', () => ({ registerAnalyticsIpc: state.analytics }))
vi.mock('../src/main/remote-models/ipc', () => ({ registerRemoteEmbeddingIpc: state.remote }))
vi.mock('../src/main/myagent/service', () => ({ registerMyAgentSettingsIpc: state.myAgent }))
vi.mock('../src/main/prepared-files/refresh', () => ({
  PreparedFileRefresh: class {
    start() {}
    stop = state.refreshStop
  },
}))
vi.mock('../src/main/directory-actions/manager', () => ({ DirectoryActionManager: class {} }))
vi.mock('../src/main/directory-actions/native-runtime', () => ({
  assertOriginalClosed: vi.fn(),
  nativeBlank: vi.fn(),
  openNativeStage: vi.fn(),
}))
vi.mock('../src/main/directory-actions/assets', () => ({
  discoverLinkedImages: vi.fn(),
  stageLinkedImages: vi.fn(),
  finalizeWorkflowAssets: vi.fn(),
}))
vi.mock('../src/main/directory-actions/workflow-cli', () => ({
  convertWorkflowFile: vi.fn(),
  reviewWorkflowFile: vi.fn(),
}))
vi.mock('@nawa/file-parse', () => ({ reviewFileChanges: vi.fn() }))
vi.mock('@nawa/electron-utils/legacy-office', () => ({
  importLegacyOffice: vi.fn(),
  LegacyOfficeImportError: class extends Error {},
}))
vi.mock('../../sheets/src/main/sheets-main', () => ({ importSheetsCopy: vi.fn() }))
vi.mock('../../sheets/src/main/workbook-import', () => ({
  WorkbookImportTooLargeError: class extends Error {},
}))
vi.mock('@nawa/project-store', () => ({ getSourceCatalog: vi.fn() }))

import { registerDirectoryActionsIpc } from '../src/main/directory-actions/ipc'

beforeEach(() => {
  vi.clearAllMocks()
  state.handlers.clear()
  state.listeners.clear()
  state.searchSettings.mockResolvedValue({ backend: 'direct', model: 'reranker' })
  state.searchSave.mockResolvedValue(undefined)
  state.searchIndex.mockResolvedValue({ running: true })
})
afterEach(() => state.listeners.get('will-quit')?.())

function fixture() {
  const sender = (id: number) => Object.assign(new EventEmitter(), { id, mainFrame: {} })
  const home = sender(1),
    settings = sender(2),
    other = sender(3)
  const isHomeSender = (candidate: unknown) => candidate === home
  const isSettingsSender = (candidate: unknown) => candidate === settings
  registerDirectoryActionsIpc({
    roots: async () => ['/workspace'],
    isHomeSender,
    isSettingsSender,
    extract: async () => '',
    changed: () => {},
  })
  return { home, settings, other, isHomeSender, isSettingsSender }
}

it('propagates Settings authority only to configuration services and leaves directory operations in the workspace', async () => {
  const { home, settings, other, isHomeSender, isSettingsSender } = fixture()
  expect(state.rag).toHaveBeenCalledWith(
    expect.objectContaining({ isHomeSender, isSettingsSender }),
  )
  expect(state.analytics).toHaveBeenCalledWith(
    expect.objectContaining({ isHomeSender, isSettingsSender }),
  )
  const remoteSender = state.remote.mock.calls[0][0]
  const myAgentSender = state.myAgent.mock.calls[0][0].isHomeSender
  for (const trusted of [home, settings]) {
    expect(remoteSender(trusted)).toBe(true)
    expect(myAgentSender(trusted)).toBe(true)
  }
  expect(remoteSender(other)).toBe(false)
  expect(myAgentSender(other)).toBe(false)
  const fileSearch = state.handlers.get(FILE_SEARCH_CHANNEL)!
  const event = { sender: settings, senderFrame: settings.mainFrame }
  await expect(fileSearch(event, 'settings')).resolves.toEqual({
    backend: 'direct',
    model: 'reranker',
  })
  await fileSearch(event, 'saveSettings', 'direct', 'reranker')
  expect(state.searchSave).toHaveBeenCalledExactlyOnceWith('direct', 'reranker')
  expect(settings.listenerCount('destroyed')).toBe(0)
  for (const action of ['index', 'search', 'progress', 'cancel', 'clear'])
    await expect(fileSearch(event, action, '/workspace')).rejects.toThrow(
      'only from Nawa workspace',
    )
  await expect(state.handlers.get(DIRECTORY_ACTION_CHANNEL)!(event, 'begin')).rejects.toThrow(
    'only from the Nawa workspace',
  )
  await fileSearch({ sender: home, senderFrame: home.mainFrame }, 'index', '/workspace')
  expect(state.searchIndex).toHaveBeenCalledExactlyOnceWith(home.id, '/workspace')
})

it('rejects Settings subframes and unrelated windows and defers service teardown until quitting is committed', async () => {
  const { settings, other } = fixture()
  const fileSearch = state.handlers.get(FILE_SEARCH_CHANNEL)!
  for (const event of [
    { sender: settings, senderFrame: {} },
    { sender: other, senderFrame: other.mainFrame },
  ])
    await expect(fileSearch(event, 'saveSettings', 'direct', 'reranker')).rejects.toThrow(
      'only from Nawa workspace',
    )
  expect(state.searchSave).not.toHaveBeenCalled()
  expect(state.listeners.has('before-quit')).toBe(false)
  expect(state.searchStop).not.toHaveBeenCalled()
  expect(state.refreshStop).not.toHaveBeenCalled()
  state.listeners.get('will-quit')!()
  expect(state.searchStop).toHaveBeenCalledOnce()
  expect(state.refreshStop).toHaveBeenCalledOnce()
})
