// Modified for Nawa: product branding and upgrade compatibility.
/** Isolated rendering fixture: real sidebar components, synthetic desktop data, no network/provider calls. */
import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LocaleProvider, useI18n } from '../../apps/shell/src/renderer/src/locale'
import { WorkspaceControlPanel } from '../../apps/shell/src/renderer/src/explorer/WorkspaceControlPanel'
import { WorkspaceChat } from '../../apps/shell/src/renderer/src/WorkspaceChat'
import { FileList } from '../../apps/shell/src/renderer/src/explorer/FileList'
import { ExplorerHome } from '../../apps/shell/src/renderer/src/explorer/ExplorerHome'
import { TabBar } from '../../apps/shell/src/renderer/src/TabBar'
import { SettingsModal } from '../../apps/shell/src/renderer/src/SettingsModal'
import { SettingsWindow } from '../../apps/shell/src/renderer/src/SettingsWindow'
import { isSettingsWindowLocation } from '../../apps/shell/src/shared/settings-window-api'
import { PanelDialog } from '../../apps/shell/src/renderer/src/explorer/PanelDialog'
import { RagToolbar } from '../../apps/shell/src/renderer/src/rag/RagToolbar'
import { AnalyticsToolbar } from '../../apps/shell/src/renderer/src/analytics/AnalyticsToolbar'
import { DEFAULT_PREFERENCES } from '../../apps/shell/src/renderer/src/explorer/model'
import { explorerText } from '../../apps/shell/src/renderer/src/explorer/strings'
import { DEFAULT_RAG_SETTINGS } from '../../apps/shell/src/shared/rag-api'
import { DEFAULT_ANALYTICS_SETTINGS } from '../../apps/shell/src/shared/analytics-api'
import type { Dataset, TablePolicy } from '../../apps/shell/src/shared/analytics-api'
import type { ExplorerLayout } from '../../apps/shell/src/shared/explorer-layout'
import type { TabSummary } from '../../apps/shell/src/shared/tabs-api'
import type {
  ConversationDraft,
  ConversationDraftApi,
} from '../../apps/shell/src/shared/conversation-api'
import type {
  AgentChatSummary,
  AgentHistoryQuery,
} from '../../apps/shell/src/shared/general-agent-api'
import { snapshot as myAgentSnapshot } from '../../apps/shell/tests/fixtures/myagent-settings'
import {
  applyChatModel,
  modelCapabilityIdentity,
  redactAiSettings,
  restoreRedactedAiKeys,
} from '@nawa/ai-provider/browser'
import type { AiGeneralAgentReadiness, AiGeneralAgentTest, AiSettings } from '@nawa/ai-provider'
import '@nawa/ui/tokens.css'
import '@nawa/ui/dropdown.css'
import '../../apps/shell/src/renderer/src/shell.css'
import '../../apps/shell/src/renderer/src/tabbar.css'
import '../../apps/shell/src/renderer/src/explorer/explorer.css'
import './fixture.css'

const clone = <T,>(value: T): T => structuredClone(value)
const folder = 'C:\\Review workspace\\Quarterly reports'
const referenceFolder = 'C:\\Review workspace\\Reference library'
const addedFolder = 'C:\\Review workspace\\Added workspace'
const employeeFile = folder + '\\employee-data.xlsx'
const fileStatusMode = new URLSearchParams(location.search).has('file-status')
const workspaceMode = new URLSearchParams(location.search).has('workspace')
const unifiedShellMode = new URLSearchParams(location.search).has('unified-shell')
const requestedLanguage = new URLSearchParams(location.search).get('lang')
const fixtureLanguage =
  requestedLanguage === 'ar' || requestedLanguage === 'ja' ? requestedLanguage : 'en'
const settingsWindowMode = isSettingsWindowLocation(location.hash)
if (unifiedShellMode) document.body.classList.add('overlay-title-bar')
let registeredRoots = [
  { path: folder, name: 'Quarterly reports', usable: true },
  ...(unifiedShellMode ? [{ path: referenceFolder, name: 'Reference library', usable: true }] : []),
]
const workspaceRootListeners = new Set<() => void>()
document.documentElement.dataset.theme =
  new URLSearchParams(location.search).get('theme') || 'light'
document.documentElement.dir =
  new URLSearchParams(location.search).get('lang') === 'ar' ? 'rtl' : 'ltr'
document.documentElement.lang = fixtureLanguage
const fileStatusItems = [
  'revenue.xlsx',
  'survey.xlsx',
  'processing.pdf',
  'failed.xlsx',
  'partial.pdf',
  'changed.xlsx',
  'notes.txt',
].map((name) => ({
  path: folder + '\\' + name,
  name,
  kind: 'file' as const,
  ext: name.split('.').at(-1)!,
  mtimeMs: Date.now(),
  sizeBytes: 24000,
}))
const config = { apiKey: 'fixture-key', baseUrl: 'http://127.0.0.1:8000/v1', model: 'local-model' }
let settings = {
  provider: 'custom',
  providers: { custom: config },
  customEndpoint: 'fixture-endpoint',
  customEndpoints: [{ id: 'fixture-endpoint', name: 'Local server', ...config }],
  maxOutputTokens: 8192,
  chatModels: [
    { id: 'one', name: 'Local research model', provider: 'custom', config },
    {
      id: 'two',
      name: 'Writing model',
      provider: 'custom',
      config: { ...config, model: 'writer' },
    },
  ],
}
let rag = { ...DEFAULT_RAG_SETTINGS, backend: 'local', model: 'local-embedding', enabled: true }
let analytics = { ...DEFAULT_ANALYTICS_SETTINGS }
const serverSnapshot = clone(myAgentSnapshot)
const now = Date.now()
const draftStore = new Map<string, ConversationDraft>()
const readDraft = (id: string): ConversationDraft =>
  clone(draftStore.get(id) ?? { id, text: '', revision: 0, updatedAt: now, consumedRevision: null })
let record = {
  id: 'conversation',
  folder,
  folderName: 'Quarterly reports',
  title: 'Quarterly revenue and expense review',
  createdAt: now,
  updatedAt: now,
  revision: 0,
  draft: '',
  modelId: '',
  baselineId: null,
  lastChatAt: null,
  messageCount: 2,
  messages: [
    { id: 'q', role: 'user', text: 'Summarize this report.', createdAt: now },
    {
      id: 'a',
      role: 'assistant',
      text: 'The selected report compares **revenue and expenses**. Select additional files to include them in the analysis.\n\nEvery proposed file change will ask for your approval.',
      createdAt: now,
    },
  ],
}
const activityMode = new URLSearchParams(location.search).has('activity')
if (activityMode) {
  const saved = sessionStorage.getItem('fixture.activity-history')
  if (saved) record = JSON.parse(saved)
}
const columns = Array.from({ length: 16 }, (_, i) => ({
  id: `c${i}`,
  name: i ? `Amount ${i}` : 'Invoice ID',
  type: i ? 'decimal' : 'text',
  scale: 2,
  role: i ? 'measure' : 'identifier',
  unit: i ? 'JPY' : '',
  nullable: false,
  description: '',
}))
const dataset = {
  id: 'table',
  generation: 'v1',
  name: 'Quarterly revenue and expense data',
  path: folder + '\\revenue.xlsx',
  sourceHash: 'a'.repeat(64),
  sheet: 'Revenue',
  range: 'A1:P100',
  kind: 'xlsx',
  status: 'needs-review',
  rows: 99,
  rawRows: 100,
  excludedRows: 1,
  formulaCells: 0,
  warnings: [],
  profile: {},
  importedAt: now,
  policy: {
    name: 'Revenue',
    description: '',
    grain: '',
    headerRow: 1,
    firstRow: 2,
    lastRow: null,
    firstColumn: 0,
    lastColumn: 15,
    columns,
    key: ['c0'],
    currencyColumn: null,
    includeHiddenRows: false,
    skipRows: [],
    formulaPolicy: 'reject',
    confirmed: false,
  },
  preview: Array.from({ length: 3 }, (_, i) => ({
    row: i + 2,
    values: columns.map((_, c) => (c ? String((i + 1) * 100) : `INV-${i}`)),
  })),
}
const callbacks = new Set<() => void>()
let preparedPolicy: Dataset['preparedPolicy']
let agentApproved = false
let running = false
const state = {
  analyticsRequests: [] as { action: string; payload: any }[],
  indexRequests: [] as { folder: string; paths: string[]; consent: boolean }[],
  preparationRequests: [] as { folder: string; paths: string[] }[],
  exportRequests: [] as { paths: string[]; folder: string | null }[],
  revealedPaths: [] as string[],
  toolCatalogRequests: [] as { query: string; offset: number; extensions?: string[] }[],
  serverSaves: 0,
  readinessChecks: 0,
  generalAgentReadinessChecks: 0,
  workspaceModelTests: 0,
  generalAgentModelTests: 0,
  cancelledGeneralAgentModelTests: 0,
  holdWorkspaceModelTest: false,
  holdGeneralAgentModelTest: false,
  failLoad: false,
  failSave: false,
  failHistorySave: false,
  failIndex: false,
  saved: 0,
  reviewed: 0,
  compares: 0,
  cancelScans: 0,
  scenario: 'read',
  catalogCalls: 0,
  executionCalls: 0,
  commits: 0,
  addFolderRequests: 0,
  ragProgressCalls: 0,
  analyticsProgressCalls: 0,
  catalogUnavailable: false,
  holdCapture: false,
  holdFirstModel: false,
  staleCitation: false,
  openedFiles: [] as string[],
  requests: [] as any[],
  toolRequests: [] as any[],
  rejectHistory: false,
  filesystemCommits: [] as any[],
  beginScopes: [] as any[],
  cancelledRuns: [] as string[],
  streamCancels: 0,
  clearSelectionOnCommit: false,
  editorLayouts: [] as ExplorerLayout[],
  tabActivations: [] as string[],
  fileSearches: [] as { q: string; ext?: string }[],
  workspaceRootRequests: 0,
  removedWorkspaceRoots: [] as string[],
  deletedFiles: [] as string[][],
  deletedFolders: [] as string[],
  renamedFiles: [] as { path: string; name: string }[],
}
let releaseWorkspaceModelTest: (() => void) | undefined
let releaseGeneralAgentModelTest: ((cancelled?: boolean) => void) | undefined
const modelCandidate = (input: AiSettings) => applyChatModel(input, input.selectedChatModelId)
const syntheticAgentTest = (input: AiSettings, cancelled = false): AiGeneralAgentTest => {
  const candidate = modelCandidate(input)
  return {
    version: 1,
    route: 'pi',
    adapter: 'fixture-pi',
    identity: modelCapabilityIdentity(candidate.provider, candidate.providers[candidate.provider]),
    configurationFingerprint: 'f'.repeat(64),
    at: Date.now(),
    status: cancelled ? 'error' : 'passed',
    connection: 'responded',
    runtime: { kind: 'external' },
    ...(cancelled ? { reason: 'cancelled' as const } : {}),
  }
}
let agentHistoryStatus: AgentChatSummary['runState']
const agentHistoryListeners = new Set<(id: string) => void>()
const syntheticAgentHistory = (input: AgentHistoryQuery = {}): AgentChatSummary[] => {
  if (!agentHistoryStatus || (input.view && input.view !== 'active')) return []
  const row: AgentChatSummary = {
    id: 'fixture-agent-result',
    title: 'Recorded results review',
    cwd: folder,
    modelId: 'one',
    updatedAt: now + 1,
    runState: agentHistoryStatus,
  }
  if (input.folder !== undefined && input.folder !== row.cwd) return []
  if (input.query && !`${row.title} ${row.cwd}`.toLowerCase().includes(input.query.toLowerCase()))
    return []
  return [row]
}
let fixtureEditor: TabSummary | undefined
let changeEditor: ((tab: TabSummary | undefined) => void) | undefined
const tabListeners = new Set<(tabs: TabSummary[]) => void>()
const fixtureEditorTab: TabSummary = {
  id: 'fixture-editor',
  kind: 'markdown',
  title: 'notes.txt',
  filePath: folder + '\\notes.txt',
  active: true,
  closable: true,
}
const openDocuments: TabSummary[] = []
const fixtureTabs = (): TabSummary[] => [
  { id: 'home', kind: 'home', title: 'Nawa', active: !fixtureEditor, closable: false },
  ...openDocuments.map((tab) => ({ ...tab, active: tab.id === fixtureEditor?.id })),
]
const activateFixtureTab = (id: string) => {
  state.tabActivations.push(id)
  if (id !== 'home' && !openDocuments.some((tab) => tab.id === id)) {
    openDocuments.push(
      id === fixtureEditorTab.id
        ? fixtureEditorTab
        : { ...fixtureEditorTab, id, title: 'handbook.md', filePath: folder + '\\handbook.md' },
    )
  }
  fixtureEditor = openDocuments.find((tab) => tab.id === id)
  changeEditor?.(fixtureEditor)
  tabListeners.forEach((listener) => listener(fixtureTabs()))
}
const runSources = new Map<string, Map<string, any>>()
const streamListeners = new Set<(chunk: any) => void>()
const turns = new Map<string, number>()
let releaseTool: (() => void) | undefined
let releaseCapture: (() => void) | undefined
let releaseModel: (() => void) | undefined
let changeSelection: ((files: string[], directories: string[]) => void) | undefined
const stream = async (request: any) => {
  state.requests.push(clone(request))
  const emit = (chunk: any) =>
    streamListeners.forEach((listener) => listener({ ...chunk, requestId: request.requestId }))
  const turn = (turns.get(request.sessionId) ?? 0) + 1
  turns.set(request.sessionId, turn)
  await new Promise((resolve) => setTimeout(resolve, 50))
  if (state.holdFirstModel && turn === 1)
    await new Promise<void>((resolve) => {
      releaseModel = resolve
    })
  if (state.scenario === 'employee-count') {
    if (turn === 1)
      emit({
        type: 'tool-call',
        toolCall: {
          id: 'inspect-employees',
          name: 'inspect_file',
          input: { path: employeeFile },
        },
      })
    else if (turn === 2)
      emit({
        type: 'delta',
        text: 'I need to know which column contains the employee records. Could you specify the column header?',
      })
    else if (turn === 3)
      emit({
        type: 'tool-call',
        toolCall: {
          id: 'count-employees',
          name: 'query_data',
          input: {
            datasetIds: ['ready-employees'],
            metrics: [{ op: 'count', as: 'included_records' }],
          },
        },
      })
    else
      emit({
        type: 'delta',
        text: 'There are 500 included records. If each row represents one employee, that corresponds to 500 employees. Receipt analysis_employee_count. [Source](RAG:analysis_employee_count:1)',
      })
    emit({ type: 'done' })
    return
  }
  if (request.system.includes('The user clicked Prepare & export.')) {
    const calls = [
      { name: 'prepare_data', input: {} },
      { name: 'discover_datasets', input: {} },
      { name: 'describe_dataset', input: { datasetId: 'table' } },
      {
        name: 'propose_table_policy',
        input: { datasetId: 'table', expectedGeneration: 'draft-v1', policy: {} },
      },
      { name: 'describe_dataset', input: { datasetId: 'survey' } },
      { name: 'export_sqlite', input: {} },
    ]
    if (calls[turn - 1])
      emit({ type: 'tool-call', toolCall: { id: crypto.randomUUID(), ...calls[turn - 1] } })
    else
      emit({
        type: 'delta',
        text:
          'SQLite export complete: 1 table exported, 99 rows; 1 table needs a header decision. Database: ' +
          folder +
          '\\\\Nawa table exports fixture\\\\tables.sqlite3',
      })
    emit({ type: 'done' })
    return
  }
  if (state.scenario === 'connection-error') {
    emit({ type: 'error', error: 'Fixture provider unavailable' })
    return
  }
  if (state.scenario === 'cutoff') {
    emit({ type: 'delta', text: 'This answer stopped midway.' })
    emit({ type: 'done', stopReason: 'max_tokens' })
    return
  }
  if (['scope-read', 'scope-list'].includes(state.scenario)) {
    if (turn === 1) {
      if (state.scenario === 'scope-read') {
        emit({ type: 'delta', text: 'Checking the request selection. ' })
        await new Promise<void>((resolve) => {
          releaseModel = resolve
        })
      }
      emit({
        type: 'tool-call',
        toolCall: { id: crypto.randomUUID(), name: 'list_files', input: {} },
      })
    } else {
      const result = request.messages
        .filter((m: any) => m.role === 'tool')
        .flatMap((m: any) => m.results)
        .at(-1)
      emit({
        type: 'delta',
        text: 'Request selection: ' + JSON.parse(result.output).selectedFiles.join(', '),
      })
    }
    emit({ type: 'done' })
    return
  }
  if (state.scenario.startsWith('fs-')) {
    const actions: Record<string, any> = {
      'fs-copy': {
        name: 'copy_file',
        input: {
          path: source.path,
          directory: '.',
          name: 'revenue-copy.xlsx',
          reason: 'Keep a duplicate',
        },
      },
      'fs-rename': {
        name: 'rename_file',
        input: { path: source.path, name: 'renamed.xlsx', reason: 'Rename workbook' },
      },
      'fs-rename-original': {
        name: 'rename_file',
        input: {
          path: folder + '\\Untitled.docx',
          name: 'test.docs',
          reason: 'Rename the selected document',
        },
      },
      'fs-move': {
        name: 'move_file',
        input: { path: source.path, directory: folder + '\\Archive', reason: 'Archive workbook' },
      },
      'fs-mkdir': {
        name: 'create_folder',
        input: { directory: '.', name: 'New folder', reason: 'Organize files' },
      },
      'fs-trash-folder': {
        name: 'delete_folder',
        input: { path: folder + '\\Archive', reason: 'Remove archive' },
      },
      'fs-permanent-folder': {
        name: 'delete_folder',
        input: {
          path: folder + '\\Archive',
          reason: 'Permanently remove archive',
          permanent: true,
        },
      },
      'fs-permanent-file': {
        name: 'permanently_delete_file',
        input: { path: source.path, reason: 'Permanently delete workbook' },
      },
    }
    if (turn === 1)
      emit({ type: 'tool-call', toolCall: { id: crypto.randomUUID(), ...actions[state.scenario] } })
    else
      emit({
        type: 'delta',
        text: JSON.stringify(request.messages).includes('declined')
          ? 'The action was declined.'
          : 'The requested action completed.',
      })
    emit({ type: 'done' })
    return
  }
  if (state.scenario.startsWith('overview')) {
    if (state.scenario === 'overview-missing' && turn <= 2)
      emit({
        type: 'tool-call',
        toolCall: {
          id: crypto.randomUUID(),
          name: turn === 1 ? 'discover_file_tools' : 'inspect_file',
          input: turn === 1 ? { capability: 'reading' } : { path: surveySource.path },
        },
      })
    else {
      const citation = JSON.stringify(request.messages).match(/RAG:[a-z\d-]+/i)?.[0]
      emit({
        type: 'delta',
        text:
          state.scenario === 'overview-missing'
            ? 'The saved workbook contains questions about safety and neighbors.'
            : `The indexed sheets Survey 1 and Survey 2 contain questions about safety and neighbor interaction. [Survey source](${citation})`,
      })
    }
    emit({ type: 'done' })
    return
  }
  if (['listing', 'count', 'citation', 'intermediate-failure'].includes(state.scenario)) {
    if (turn === 1) {
      if (state.scenario === 'intermediate-failure')
        emit({ type: 'delta', text: 'Unverified intermediate claim.' })
      emit({
        type: 'tool-call',
        toolCall: {
          id: crypto.randomUUID(),
          name: state.scenario === 'listing' ? 'list_directory' : 'spreadsheet_query_sql',
          input:
            state.scenario === 'listing'
              ? { path: '.' }
              : { sql: 'SELECT COUNT(*) FROM revenue', _nawaFiles: [folder + '\\revenue.xlsx'] },
        },
      })
    } else {
      if (state.scenario === 'intermediate-failure') {
        emit({ type: 'error', error: 'Fixture failed after commentary' })
        return
      }
      const tools = request.messages
        .filter((message: any) => message.role === 'tool')
        .flatMap((message: any) => message.results)
      const result = tools.length ? JSON.parse(tools.at(-1).output) : {}
      emit({
        type: 'delta',
        text:
          state.scenario === 'listing'
            ? 'revenue.xlsx'
            : state.scenario === 'citation'
              ? `The count is 99. [Source](${result.citations[0].id}) [Unregistered](RAG:unknown)`
              : 'The workbook contains 99 data rows.',
      })
    }
    emit({ type: 'done' })
    return
  }
  const native = request.system.includes('editing a private staging copy')
  if (native && turn === 1)
    emit({
      type: 'tool-call',
      toolCall: { id: crypto.randomUUID(), name: 'native_format', input: { range: 'A1:B4' } },
    })
  else if (!native && state.scenario === 'edit' && turn === 1)
    emit({
      type: 'tool-call',
      toolCall: {
        id: crypto.randomUUID(),
        name: 'update_file',
        input: { path: folder + '\\revenue.xlsx', instruction: 'Format the revenue table' },
      },
    })
  else if (!native && state.scenario !== 'edit' && turn === 1) {
    for (let i = 0; i < 2; i++)
      emit({
        type: 'tool-call',
        toolCall: {
          id: crypto.randomUUID(),
          name: 'discover_knowledge_tools',
          input: { scope: 'selected', query: 'spreadsheet' },
        },
      })
  } else if (!native && state.scenario !== 'edit' && turn === 2)
    emit({
      type: 'tool-call',
      toolCall: {
        id: crypto.randomUUID(),
        name: 'use_knowledge_tool',
        input: {
          tool: 'spreadsheet_query_sql',
          paths: [folder + '\\revenue.xlsx'],
          arguments: { sql: 'SELECT COUNT(*) FROM revenue' },
        },
      },
    })
  else {
    const declined = JSON.stringify(request.messages).includes('user declined')
    const text = native
      ? 'Formatting is ready for review.'
      : state.scenario === 'edit'
        ? declined
          ? 'No changes were saved.'
          : 'The approved changes were saved.'
        : state.scenario === 'fail'
          ? 'The file needs a refresh before I can calculate the total.'
          : 'The selected table contains **99 rows**.'
    for (const character of text) emit({ type: 'delta', text: character })
  }
  emit({ type: 'done' })
}
const source = {
  path: folder + '\\revenue.xlsx',
  server: 'http://127.0.0.1:5187',
  documentId: 'doc',
  contentHash: 'a'.repeat(64),
  indexRevision: 'v1',
  datasetRevision: 'table-v1',
}
const surveySource = { ...source, path: folder + '\\Survey data.xlsx', documentId: 'survey' }
const definition = {
  name: 'spreadsheet_query_sql',
  description: 'Query the selected workbook',
  inputSchema: { type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] },
}
let proposal: any
Object.assign(window, {
  sidebarFixture: {
    state,
    settings: () => clone(settings),
    analyticsSettings: () => clone(analytics),
    openEditor: (id = 'fixture-editor') => activateFixtureTab(id),
    activateHome: () => activateFixtureTab('home'),
    externalModelChange: (model: string) => {
      settings = {
        ...settings,
        providers: { ...settings.providers, custom: { ...settings.providers.custom, model } },
      }
    },
    release: () => releaseTool?.(),
    releaseCapture: () => releaseCapture?.(),
    releaseModel: () => releaseModel?.(),
    resolveWorkspaceModelTest: () => releaseWorkspaceModelTest?.(),
    resolveGeneralAgentModelTest: () => releaseGeneralAgentModelTest?.(),
    setAgentHistoryStatus: (value: AgentChatSummary['runState']) => {
      agentHistoryStatus = value
      agentHistoryListeners.forEach((listener) => listener('fixture-agent-result'))
    },
    select: (files: string[], directories: string[] = []) => changeSelection?.(files, directories),
    restoreSelection: () =>
      changeSelection?.([source.path, surveySource.path], [folder + '\\Archive']),
    messages: () => clone(record.messages),
    refresh: () => {
      dataset.generation = 'v2'
      callbacks.forEach((fn) => fn())
    },
    preparePolicy: () => {
      preparedPolicy = {
        policy: {
          ...(clone(dataset.policy) as TablePolicy),
          grain: 'One invoice',
          confirmed: false,
        },
        validatedRows: 99,
        excludedRows: 1,
        createdAt: now,
      }
      callbacks.forEach((fn) => fn())
    },
    approvePolicy: () => {
      agentApproved = true
      preparedPolicy = undefined
      dataset.generation = 'agent-v3'
      callbacks.forEach((fn) => fn())
    },
    job: (value: boolean) => {
      running = value
      callbacks.forEach((fn) => fn())
    },
  },
  aiOffice: {
    revealPath: async (path: string) => {
      state.revealedPaths.push(path)
    },
    listWorkspaceFolder: async (dir = folder) => ({
      dir,
      files:
        unifiedShellMode && dir !== folder
          ? [
              {
                path: dir + (dir === referenceFolder ? '\\handbook.md' : '\\archive-notes.txt'),
                name: dir === referenceFolder ? 'handbook.md' : 'archive-notes.txt',
                kind: 'file' as const,
                ext: dir === referenceFolder ? 'md' : 'txt',
                mtimeMs: now,
                sizeBytes: 1024,
              },
            ]
          : workspaceMode
            ? fileStatusItems
            : [{ name: 'revenue.xlsx', path: source.path, sizeBytes: 2048 }],
      folders:
        workspaceMode && dir === folder
          ? [{ path: folder + '\\Archive', name: 'Archive', mtimeMs: now, hasSubfolders: false }]
          : [],
    }),
    workspaceRoots: async () => {
      state.workspaceRootRequests++
      return clone(registeredRoots)
    },
    pickWorkspaceFolder: async () => {
      state.addFolderRequests++
      const root = { path: addedFolder, name: 'Added workspace', usable: true }
      if (!registeredRoots.some((entry) => entry.path === root.path)) registeredRoots.push(root)
      workspaceRootListeners.forEach((listener) => listener())
      return clone(root)
    },
    removeWorkspaceFolder: async (path: string) => {
      state.removedWorkspaceRoots.push(path)
      registeredRoots = registeredRoots.filter((root) => root.path !== path)
      workspaceRootListeners.forEach((listener) => listener())
    },
    deleteFiles: async (paths: string[]) => {
      state.deletedFiles.push(clone(paths))
    },
    deleteFolder: async (path: string) => {
      state.deletedFolders.push(path)
    },
    renameFile: async (path: string, name: string) => {
      state.renamedFiles.push({ path, name })
      return { ok: true, path: path.replace(/[^\\/]+$/, name) }
    },
    onWorkspaceRootsChanged: (listener: () => void) => {
      workspaceRootListeners.add(listener)
      return () => workspaceRootListeners.delete(listener)
    },
    onFolderChanged: () => () => {},
    onOpenSettings: () => () => {},
    recents: async () => ({
      entries: fileStatusItems,
      total: fileStatusItems.length,
      totalAll: fileStatusItems.length,
    }),
    starred: async () => ({ entries: [fileStatusItems[0]], total: 1, totalAll: 1 }),
    starredGroups: async () => [],
    searchFiles: async (query: { q: string; ext?: string }) => {
      state.fileSearches.push(clone(query))
      const hits = fileStatusItems
        .filter((item) => item.name.includes(query.q) && (!query.ext || query.ext === item.ext))
        .map((item) => ({ ...item, lastOpened: now, snippet: null, needles: [query.q] }))
      return {
        hits,
        total: hits.length,
        index: { indexed: fileStatusItems.length, pending: 0, scanning: false },
      }
    },
    rerankSearch: async () => null,
    setAiPanelPrefs: async (patch: { side: string }) => ({
      side: patch.side,
      fontSize: 'default',
      customFontSize: 14,
      spellcheck: true,
      openInNewDocs: true,
    }),
    openPath: async (path: string) => {
      state.openedFiles.push(path)
      if (unifiedShellMode) activateFixtureTab('fixture-editor')
    },
    getAiProviders: () => [
      { id: 'custom', label: 'Custom provider', defaultModel: '', models: [], needsBaseUrl: true },
    ],
    getAiSettings: async () => {
      if (state.failLoad) throw new Error('Could not load model settings')
      return redactAiSettings(settings as unknown as AiSettings)
    },
    setAiSettings: async (value: typeof settings) => {
      if (state.failSave) throw new Error('Could not save model settings')
      settings = restoreRedactedAiKeys(
        value as unknown as AiSettings,
        settings as unknown as AiSettings,
      ) as typeof settings
      state.saved++
    },
    testAiSettings: async () => {
      state.workspaceModelTests++
      if (state.holdWorkspaceModelTest)
        await new Promise<void>((resolve) => {
          releaseWorkspaceModelTest = resolve
        })
      releaseWorkspaceModelTest = undefined
      return { ok: true }
    },
    getGeneralAgentReadiness: async (input: AiSettings): Promise<AiGeneralAgentReadiness> => {
      state.generalAgentReadinessChecks++
      const candidate = modelCandidate(input)
      const config = candidate.providers[candidate.provider]
      const test = config.policy?.generalAgentTest
      if (!test) return { status: 'untested' }
      return {
        status:
          test.identity === modelCapabilityIdentity(candidate.provider, config)
            ? test.status
            : 'stale',
        test,
      }
    },
    testGeneralAgentModel: async (input: AiSettings): Promise<AiGeneralAgentTest> => {
      state.generalAgentModelTests++
      const cancelled = state.holdGeneralAgentModelTest
        ? await new Promise<boolean>((resolve) => {
            releaseGeneralAgentModelTest = (cancelled = false) => resolve(cancelled)
          })
        : false
      releaseGeneralAgentModelTest = undefined
      return syntheticAgentTest(input, cancelled)
    },
    cancelGeneralAgentModelTest: async () => {
      state.cancelledGeneralAgentModelTests++
      releaseGeneralAgentModelTest?.(true)
    },
    setLanguage: async () => {},
    onAiStreamChunk: (listener: (chunk: any) => void) => {
      streamListeners.add(listener)
      return () => streamListeners.delete(listener)
    },
    aiStream: stream,
    aiStreamCancel: async () => {
      state.streamCancels++
    },
  },
  nawaDirectory: {
    analytics: async (_run: string, action: string, payload: any) => {
      state.analyticsRequests.push({ action, payload: clone(payload) })
      if (state.scenario === 'employee-count') {
        if (action === 'discover')
          return {
            datasets: [
              {
                id: 'ready-employees',
                path: employeeFile,
                sourceHash: source.contentHash,
                generation: 'employees-v1',
                name: 'Data',
                sheet: 'Data',
                range: 'Data!A2:E501',
                status: 'ready',
                grain: 'One source data record',
                columns: [
                  { id: 'c0', name: 'id', type: 'text' },
                  { id: 'c1', name: 'name', type: 'text' },
                ],
                totalColumns: 2,
                moreColumns: false,
              },
            ],
            nextOffset: null,
          }
        if (action === 'query') {
          runSources.get(_run)?.set(employeeFile, { ...source, path: employeeFile })
          return {
            id: 'analysis_employee_count',
            operation: 'query',
            sources: [
              {
                path: employeeFile,
                hash: source.contentHash,
                datasetId: 'ready-employees',
                generation: 'employees-v1',
              },
            ],
            population: {
              sourceRows: [{ rows: 500, excludedByPolicy: 1, grain: 'One source data record' }],
            },
            rows: [{ included_records: '500' }],
            totalResultRows: 1,
            displayedRows: 1,
            warnings: [],
          }
        }
        throw new Error('Unexpected employee-count analytical action: ' + action)
      }
      if (action === 'prepare')
        return {
          preparation: {
            draftsPrepared: 2,
            existingDrafts: 0,
            draftTables: 2,
            readyTables: 0,
            issues: [],
          },
          datasets: [],
        }
      if (action === 'discover')
        return {
          datasets: [
            {
              id: 'table',
              generation: agentApproved ? 'agent-v1' : 'draft-v1',
              name: 'Revenue',
              status: agentApproved ? 'ready' : 'needs-review',
            },
            { id: 'survey', generation: 'survey-v1', name: 'Survey', status: 'needs-review' },
          ],
          nextOffset: null,
          nextFileOffset: null,
        }
      if (action === 'describe')
        return {
          ...clone(dataset),
          id: payload.datasetId,
          generation: payload.datasetId === 'table' ? 'draft-v1' : 'survey-v1',
          totalColumns: dataset.policy.columns.length,
          nextColumnOffset: null,
        }
      if (action === 'propose-policy') {
        agentApproved = true
        return { datasetId: 'table', generation: 'agent-v1', approved: true, status: 'ready' }
      }
      if (action === 'export-sqlite') {
        const scope = state.beginScopes.at(-1)
        if (!scope.prepareTables) throw new Error('Export not authorized.')
        state.exportRequests.push({ paths: clone(scope.files), folder: scope.opened })
        return {
          exportDirectory: folder + '\\\\Nawa table exports fixture',
          databasePath: folder + '\\\\Nawa table exports fixture\\\\tables.sqlite3',
          manifestPath: folder + '\\\\Nawa table exports fixture\\\\manifest.json',
          exports: [
            {
              datasetId: 'table',
              sourcePath: source.path,
              name: 'Revenue',
              sheet: 'Revenue',
              generation: 'agent-v1',
              sourceHash: source.contentHash,
              fileName: 'tables.sqlite3',
              sqlTable: 'at_fixture',
              rows: 99,
            },
          ],
          preparation: {
            readyTables: 1,
            draftTables: 1,
            issues: [{ datasetId: 'survey', reason: 'An unnamed column needs clarification.' }],
          },
          sources: [],
        }
      }
      throw new Error('Unexpected fixture analytics action: ' + action)
    },
    begin: async (scope: any) => {
      const id = crypto.randomUUID()
      state.beginScopes.push(clone(scope))
      runSources.set(id, new Map())
      return id
    },
    cancel: async (id: string) => {
      state.cancelledRuns.push(id)
      runSources.delete(id)
    },
    verifyInspections: async () => null,
    validateEvidence: async (run: string) => {
      if (state.scenario === 'overview-changed')
        throw new Error('Survey source changed during the answer.')
      const sources = [...(runSources.get(run)?.values() ?? [])]
      return {
        evidence: sources.map((value) => ({
          path: value.path,
          hash: value.contentHash,
          myAgent: value,
        })),
        sourceCount: sources.length,
        durationMs: 2,
        httpRequests: sources.length ? 1 : 0,
      }
    },
    restoreEvidence: async (_run: string, requests: any[]) => {
      if (state.rejectHistory) return []
      for (const request of requests)
        for (const value of request.evidence)
          if (value.myAgent) runSources.get(_run)?.set(value.path, value.myAgent)
      return requests.map((request) => request.id)
    },
    inspect: async (run: string, path: string) => {
      runSources.get(run)?.set(path, surveySource)
      return {
        id: 'inspection',
        path,
        sourceHash: source.contentHash,
        kind: 'sheets',
        systemPrompt: 'Read only',
        context: 'Survey 1: safety and neighbor interaction questions.',
        tools: [],
      }
    },
    checkCitation: async () => !state.staleCitation,
    myAgentTools: async (_run: string, action: string, payload: any) => {
      state.toolRequests.push({ action, payload: clone(payload) })
      if (action === 'catalog') {
        if (state.holdCapture)
          await new Promise<void>((resolve) => {
            releaseCapture = resolve
          })
        state.catalogCalls++
        if (state.catalogUnavailable)
          throw new Error('MyAgent tool API not found (HTTP 404). Rebuild and restart MyAgent.')
        const definitions =
          state.scenario === 'count' || state.scenario.startsWith('overview')
            ? [
                definition,
                {
                  name: 'spreadsheet_catalog_search',
                  description: 'Dataset catalog',
                  inputSchema: {
                    type: 'object',
                    properties: { query: { type: 'string' }, limit: { type: 'number' } },
                  },
                },
              ]
            : [definition]
        if (state.scenario.startsWith('overview'))
          definitions.push({
            name: 'spreadsheet_describe_dataset',
            description: 'Describe dataset',
            inputSchema: { type: 'object', properties: { datasetId: { type: 'string' } } },
          } as any)
        return {
          available: true,
          tools: definitions,
          initialTools: payload.initial ? definitions : [],
          total: definitions.length,
          nextOffset: null,
          sources: [],
          files: [{ path: source.path, status: 'unchecked', documentId: 'doc' }],
          warnings: [],
          diagnostics: { httpRequests: 1, durationMs: 2 },
        }
      }
      state.executionCalls++
      if (state.scenario === 'slow')
        await new Promise<void>((resolve) => {
          releaseTool = resolve
        })
      const target = payload.paths?.[0] === surveySource.path ? surveySource : source
      runSources.get(_run)?.set(target.path, target)
      const datasets =
        state.scenario === 'overview-missing'
          ? []
          : target === surveySource
            ? [1, 2].map((n) => ({
                Id: `survey-${n}`,
                SqlObjectName: `survey_sql_${n}`,
                DisplayName: `Logical survey ${n}`,
                SheetNames: [`Survey ${n}`],
                ColumnNames: ['Safety perception', 'Neighbor interaction'],
                ColumnCount: 2,
                SchemaSignature: 'Large repeated schema '.repeat(1000),
              }))
            : [
                {
                  Id: 'table',
                  SqlObjectName: 'revenue',
                  RowCount: 99,
                  ColumnNames: ['id', 'amount'],
                },
              ]
      return {
        tool: payload.tool,
        succeeded: state.scenario !== 'fail',
        sources: [target],
        warnings: [],
        content:
          state.scenario === 'fail'
            ? ''
            : payload.tool === 'spreadsheet_catalog_search'
              ? JSON.stringify({ datasets })
              : JSON.stringify({
                  rows: [{ count: 99 }],
                  apiKey: 'fixture-secret-must-be-redacted',
                }),
        error: state.scenario === 'fail' ? 'revenue.xlsx needs indexing/refresh.' : null,
      }
    },
    propose: async (_run: string, input: any) => {
      proposal = {
        ...input,
        id: crypto.randomUUID(),
        run: _run,
        ...(input.operation === 'delete-folder'
          ? {
              inventory: {
                files: 2,
                folders: 1,
                bytes: 5120,
                entries: ['Archive/', 'old.xlsx', 'notes.txt'],
              },
            }
          : {}),
      }
      return proposal
    },
    prepare: async () =>
      state.scenario.startsWith('fs-')
        ? null
        : {
            kind: 'sheets',
            systemPrompt: 'Fixture native editor.',
            context: 'Selected staged workbook.',
            tools: [
              {
                name: 'native_format',
                description: 'Format workbook',
                inputSchema: { type: 'object', properties: { range: { type: 'string' } } },
              },
            ],
          },
    execute: async () => ({
      output: 'Formatted 8 cells',
      summary: 'Formatted the revenue table',
      mutated: true,
    }),
    verify: async () => null,
    preview: async () => ({
      ...proposal,
      bytes: 2048,
      beforeText: 'Before formatting',
      afterText: 'After formatting',
    }),
    commit: async (_id: string, confirmation?: string) => {
      const permanent = proposal.operation === 'delete-permanently' || proposal.permanent
      if (permanent && confirmation !== proposal.path.split('\\').pop())
        throw new Error('Missing typed confirmation')
      state.commits++
      if (state.scenario.startsWith('fs-'))
        state.filesystemCommits.push({ ...proposal, confirmation })
      if (state.clearSelectionOnCommit) changeSelection?.([], [])
      return {
        path: proposal.path,
        operation: proposal.operation,
        destination: proposal.destination,
        permanent,
        ...(proposal.operation === 'update' ? { backupPath: proposal.path + '.backup' } : {}),
      }
    },
    discard: async () => {},
  },
  nawaHistory: {
    getDraft: async (id: string) => readDraft(id),
    saveDraft: async (input: Parameters<ConversationDraftApi['saveDraft']>[0]) => {
      const draft: ConversationDraft = {
        id: input.id,
        text: input.text,
        revision: readDraft(input.id).revision + 1,
        updatedAt: Date.now(),
        consumedRevision: null,
        ...(input.agent ? { agent: clone(input.agent) } : {}),
      }
      draftStore.set(input.id, draft)
      return clone(draft)
    },
    initialize: async () => ({ databasePath: 'fixture/history.sqlite', imported: 0 }),
    list: async () => ({ conversations: [clone(record)], total: 1 }),
    get: async () => clone(record),
    create: async () => {
      record = {
        ...record,
        id: crypto.randomUUID(),
        title: 'New conversation',
        revision: 0,
        draft: '',
        baselineId: null,
        lastChatAt: null,
        messageCount: 0,
        messages: [],
      }
      return clone(record)
    },
    save: async (input: Partial<typeof record> & { delta?: boolean; removedIds?: string[] }) => {
      if (state.failHistorySave) throw new Error('Local storage temporarily unavailable')
      const { delta, removedIds, ...next } = clone(input)
      if (delta) {
        const updates = new Map((next.messages ?? []).map((message) => [message.id, message]))
        next.messages = record.messages
          .filter((message) => !removedIds?.includes(message.id))
          .map((message) => {
            const update = updates.get(message.id)
            updates.delete(message.id)
            return update ?? message
          })
          .concat([...updates.values()])
      }
      record = { ...record, ...next, revision: record.revision + 1 }
      if (activityMode) sessionStorage.setItem('fixture.activity-history', JSON.stringify(record))
      return { revision: record.revision, updatedAt: now, title: record.title }
    },
    compare: async () => {
      state.compares++
      return {
        status: 'unchanged',
        since: now,
        checkedAt: now,
        added: 0,
        removed: 0,
        modified: 0,
        unverified: 0,
        changes: [],
        issues: [],
        complete: true,
        truncated: false,
      }
    },
    cancelScan: async () => {
      state.cancelScans++
    },
    capture: async () => {
      if (state.holdCapture)
        await new Promise<void>((resolve) => {
          releaseCapture = resolve
        })
      return {
        id: crypto.randomUUID(),
        hash: 'a'.repeat(64),
        complete: true,
        startedAt: Date.now(),
        finishedAt: Date.now(),
        fileCount: 1,
        directoryCount: 1,
        bytesHashed: 2048,
        issues: [],
      }
    },
    rename: async (_: string, title: string) => {
      record.title = title
    },
    delete: async () => {},
    revealDatabase: async () => {},
  },
  nawaRag: {
    indexSelected: async (folder: string, paths: string[], consent: boolean) => {
      state.indexRequests.push({ folder, paths: clone(paths), consent })
      if (state.failIndex) throw new Error('Embedding service unavailable in fixture')
      return {
        running: false,
        folder,
        scope: 'selected',
        current: '',
        scanned: paths.length,
        embedded: paths.length,
        failed: 0,
        chunks: 10,
        unchanged: 0,
        incomplete: false,
        message: '',
      }
    },
    settings: async () => ({
      settings: clone(rag),
      hasKey: false,
      databasePath: 'fixture/search.sqlite',
    }),
    save: async (value: typeof rag) => {
      rag = clone(value)
      return { settings: clone(rag), hasKey: false, databasePath: 'fixture/search.sqlite' }
    },
    test: async () => ({ dimensions: 768, message: 'Connection successful.' }),
    models: async () => ['local-embedding'],
    progress: async () => {
      state.ragProgressCalls++
      if (fileStatusMode)
        return {
          running: true,
          folder,
          scope: 'selected',
          current: fileStatusItems[2].path,
          scanned: 2,
          embedded: 1,
          failed: 0,
          chunks: 4,
          unchanged: 0,
          incomplete: false,
          message: 'Embedding document passages',
          files: [
            { path: fileStatusItems[1].path, status: 'pending' },
            {
              path: fileStatusItems[2].path,
              status: 'indexing',
              completedChunks: 4,
              totalChunks: 10,
            },
          ],
        }
      return {
        running,
        folder: 'C:\\Other directory',
        scanned: 3,
        embedded: 2,
        failed: 0,
        message: running ? 'Indexing files' : '',
        chunks: 20,
        unchanged: 0,
        current: '',
        incomplete: false,
      }
    },
    onChanged: (fn: () => void) => {
      callbacks.add(fn)
      return () => callbacks.delete(fn)
    },
    clear: async () => {},
    statuses: async (paths: string[]) =>
      paths.map((path) => {
        const index = fileStatusItems.findIndex((item) => item.path === path)
        return fileStatusMode
          ? {
              path,
              status:
                [
                  'embedded',
                  'not-indexed',
                  'embedding',
                  'failed',
                  'embedded',
                  'stale',
                  'not-indexed',
                ][index] ?? 'not-indexed',
              chunks: 10,
              partial: index === 4,
              error: index === 3 ? 'This file could not be read. Try saving it again.' : undefined,
            }
          : { path, status: 'not-indexed', chunks: 0 }
      }),
    cancel: async () => {
      running = false
    },
  },
  nawaMyAgent: {
    documentTools: async (request: { query: string; offset: number; extensions?: string[] }) => {
      state.toolCatalogRequests.push(clone(request))
      const names = [
        'pdf_read_pages',
        'spreadsheet_analyze_text',
        'spreadsheet_catalog_search',
        'spreadsheet_query_sql',
      ]
        .filter((name) => !request.extensions || !name.startsWith('pdf_'))
        .filter((name) => name.includes(request.query))
      return {
        serverUrl: serverSnapshot.serverUrl,
        checkedAt: new Date().toISOString(),
        filtered: !!request.extensions,
        total: names.length,
        nextOffset: request.offset + 2 < names.length ? request.offset + 2 : null,
        tools: names.slice(request.offset, request.offset + 2).map((name) => ({
          name,
          description: 'Use selected, indexed document snapshots.',
          inputSchema: { type: 'object', properties: { documentId: { type: 'string' } } },
        })),
      }
    },
    inspect: async () => clone(serverSnapshot),
    local: async () => ({
      settings: {
        mode: 'process',
        serverPath: 'C:\\MyAgent\\MyAgent.Server.exe',
        configurationDirectory: 'C:\\MyAgent\\server',
      },
      serviceState: 'not-installed',
      processId: null,
    }),
    diagnostics: async () => {
      state.readinessChecks++
      return {
        serverUrl: serverSnapshot.serverUrl,
        checkedAt: new Date().toISOString(),
        health: clone(serverSnapshot.health),
        readiness: {
          ready: true,
          status: 'Provider available',
          providerAvailable: true,
          startsOnDemand: false,
          model: 'fixture-chat',
        },
        warnings: [],
      }
    },
    saveConfiguration: async (_url: string, _revision: string, patch: any) => {
      state.serverSaves++
      serverSnapshot.configuration = {
        ...serverSnapshot.configuration!,
        provider: { ...serverSnapshot.configuration!.provider, ...patch.provider },
        rag: { ...serverSnapshot.configuration!.rag, ...patch.rag },
      }
      return {
        snapshot: clone(serverSnapshot),
        restartRequired: true,
        restartRequiredSettings: ['MyAgent.Rag.Indexing'],
        applied: false,
      }
    },
  },
  nawaAnalytics: {
    prepareSelected: async (folder: string, paths: string[]) => {
      state.preparationRequests.push({ folder, paths: clone(paths) })
      return {
        selectedFileCount: paths.length,
        imported: paths.length,
        unchanged: 0,
        failedFiles: 0,
        unsupportedFiles: 0,
        approvedTables: paths.length,
        alreadyReady: 0,
        readyTables: paths.length,
        draftTables: 0,
        reviewTables: 0,
        blockedTables: 0,
        issues: [],
        issuesTruncated: false,
      }
    },
    settings: async () => ({ settings: clone(analytics), databasePath: 'fixture/analysis.sqlite' }),
    statuses: async (paths: string[]) =>
      paths.map((path) =>
        fileStatusMode
          ? {
              path,
              state: [
                'ready',
                'importing',
                'unsupported',
                'failed',
                'unsupported',
                'not-imported',
                'unsupported',
              ][fileStatusItems.findIndex((item) => item.path === path)],
              tables: 1,
              rows: 500,
              message: path.endsWith('failed.xlsx') ? 'An amount could not be read on row 8.' : '',
            }
          : {
              path,
              state: path === source.path ? 'needs-review' : 'not-imported',
              tables: path === source.path ? 1 : 0,
              rows: path === source.path ? 100 : 0,
              message: path === source.path ? 'Review required' : 'Not prepared',
            },
      ),
    saveSettings: async (value: typeof analytics) => {
      analytics = clone(value)
    },
    catalog: async () => ({
      datasets: [
        clone({
          ...dataset,
          preparedPolicy,
          status: agentApproved ? 'ready' : dataset.status,
          approval: agentApproved
            ? { by: 'agent', at: now, reason: 'Fully validated clear population' }
            : undefined,
        }),
      ],
      total: 1,
      nextOffset: null,
      files: [],
      truncated: false,
    }),
    progress: async () => {
      state.analyticsProgressCalls++
      if (fileStatusMode)
        return {
          running: true,
          folder,
          current: fileStatusItems[1].path,
          paths: [fileStatusItems[1].path, fileStatusItems[5].path],
          scanned: 1,
          imported: 0,
          failed: 0,
          rows: 42,
          currentRows: 42,
          message: 'Preparing selected table data',
          unchanged: 0,
          incomplete: false,
        }
      return {
        running,
        folder: 'C:\\Other directory',
        scanned: 3,
        imported: 2,
        failed: 0,
        rows: 100,
        message: running ? 'Importing records' : '',
        unchanged: 0,
        current: '',
        incomplete: false,
      }
    },
    onChanged: (fn: () => void) => {
      callbacks.add(fn)
      return () => callbacks.delete(fn)
    },
    review: async (_id: string, generation: string) => {
      if (generation !== dataset.generation) throw new Error('Source changed. Reopen the review.')
      state.reviewed++
      return clone(dataset)
    },
    clear: async () => {},
    cancel: async () => {
      running = false
    },
  },
})

if (workspaceMode) {
  Object.assign(window, {
    aiOfficeTabs: {
      activate: async (id: string) => {
        if (unifiedShellMode) activateFixtureTab(id)
      },
      list: async () => fixtureTabs(),
      onChanged: (listener: (tabs: TabSummary[]) => void) => {
        tabListeners.add(listener)
        return () => tabListeners.delete(listener)
      },
      close: async (id: string) => {
        const index = openDocuments.findIndex((tab) => tab.id === id)
        if (index < 0) return
        openDocuments.splice(index, 1)
        activateFixtureTab(
          fixtureEditor?.id === id
            ? (openDocuments[Math.max(0, index - 1)]?.id ?? 'home')
            : (fixtureEditor?.id ?? 'home'),
        )
      },
      showAppMenu: async () => {},
      showNewMenu: async () => {},
      showTabMenu: async () => {},
      showMenu: async () => {},
      onDockPreview: () => () => {},
      notifyChromePressed: () => {},
    },
    nawaExplorer: {
      setLayout: (layout: ExplorerLayout) => state.editorLayouts.push(clone(layout)),
    },
  })
}
if (unifiedShellMode) {
  Object.assign(window, {
    nawaGeneralAgent: {
      list: async () => syntheticAgentHistory(),
      query: async (input?: AgentHistoryQuery) => {
        const rows = syntheticAgentHistory(input)
        const offset = input?.offset ?? 0
        return {
          conversations: rows.slice(offset, offset + (input?.limit ?? 50)),
          total: rows.length,
        }
      },
      listFolders: async () => [folder],
      onChanged: (listener: (id: string) => void) => {
        agentHistoryListeners.add(listener)
        return () => agentHistoryListeners.delete(listener)
      },
    },
  })
}
function Fixture() {
  const [editorTab, setEditorTab] = useState<TabSummary | undefined>(fixtureEditor)
  changeEditor = setEditorTab
  const [selectedFiles, setSelectedFiles] = useState([source.path, surveySource.path])
  const [selectedDirectories, setSelectedDirectories] = useState([folder + '\\Archive'])
  changeSelection = (files, directories) => {
    setSelectedFiles(files)
    setSelectedDirectories(directories)
  }
  const [visible, setVisible] = useState(true),
    [settingsOpen, setSettingsOpen] = useState(false),
    [fileTools, setFileTools] = useState<'search' | 'tables' | null>(null),
    [width, setWidth] = useState(360),
    [screen, setScreen] = useState(innerWidth)
  const { setLang, lang, dateLocale } = useI18n()
  useEffect(() => {
    const resize = () => setScreen(innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  if (workspaceMode)
    return unifiedShellMode ? (
      <div className="app-frame">
        <TabBar />
        <div className="app-frame-content ex-frame-content">
          <ExplorerHome editorTab={editorTab} />
        </div>
      </div>
    ) : (
      <ExplorerHome />
    )
  return (
    <div
      className="explorer"
      style={{ '--ex-inspector-width': `${width}px` } as React.CSSProperties}
    >
      <header className="fixture-controls">
        <button onClick={() => setVisible(true)}>Open sidebar</button>
        <button onClick={() => setFileTools('search')}>Index selected files</button>
        <button onClick={() => setFileTools('tables')}>Review table data</button>
        <button onClick={() => setWidth(300)}>300px</button>
        <button onClick={() => setWidth(360)}>360px</button>
        <button onClick={() => setWidth(560)}>560px</button>
        <button
          onClick={() => {
            setLang('ar')
            document.documentElement.dataset.theme = 'dark'
          }}
        >
          Arabic dark
        </button>
      </header>
      <div className="ex-body">
        <main className="ex-center">
          <h1>Quarterly reports</h1>
          <p>Synthetic test workspace</p>
          {fileStatusMode && (
            <FileList
              items={fileStatusItems}
              roots={[{ path: folder, name: 'Quarterly reports', usable: true }]}
              selected={new Set(selectedFiles)}
              cutPaths={new Set()}
              preferences={{ ...DEFAULT_PREFERENCES, view: 'details' }}
              locale={dateLocale}
              text={explorerText(lang)}
              onSelect={(path, options) =>
                setSelectedFiles((previous) =>
                  options.toggle
                    ? previous.includes(path)
                      ? previous.filter((value) => value !== path)
                      : [...previous, path]
                    : [path],
                )
              }
              onSelectAll={() => setSelectedFiles(fileStatusItems.map((item) => item.path))}
              onOpen={() => {}}
              onContext={() => {}}
              onRename={() => {}}
              onDelete={() => {}}
              onSort={() => {}}
            />
          )}
        </main>
        <WorkspaceControlPanel
          visible={visible}
          drawer={screen < 1100}
          settingsOpen={settingsOpen}
          onOpenSettings={() => setSettingsOpen(true)}
          onClose={() => setVisible(false)}
          closeLabel="Close sidebar"
          folder={folder}
          selectedFiles={selectedFiles}
          assistant={
            <WorkspaceChat
              folder={folder}
              folderName="Quarterly reports"
              registeredRoots={[folder]}
              onAddFolder={() => {
                state.addFolderRequests++
              }}
              scopePaths={selectedFiles}
              scopeDirs={selectedDirectories}
              onOpenFile={(path) => {
                state.openedFiles.push(path)
              }}
              onClose={() => setVisible(false)}
            />
          }
        />
      </div>
      <PanelDialog
        open={!!fileTools}
        title={fileTools === 'search' ? 'Index selected files' : 'Review table data'}
        onClose={() => setFileTools(null)}
      >
        {fileTools === 'search' && (
          <RagToolbar
            folder={folder}
            selectedFiles={selectedFiles}
            inSidebar
            onSetup={() => {
              setFileTools(null)
              setSettingsOpen(true)
            }}
          />
        )}
        {fileTools === 'tables' && <AnalyticsToolbar folder={folder} inSidebar />}
      </PanelDialog>
      {settingsOpen && (
        <SettingsModal
          initialSection="knowledge"
          status={null}
          loggingOut={false}
          loginWaiting={false}
          loginUrl={null}
          urlCopied={false}
          onClose={() => setSettingsOpen(false)}
          onOpenLoginUrl={() => {}}
          onCopyLoginUrl={() => {}}
          onLogin={() => {}}
          onLogout={() => {}}
        />
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  <LocaleProvider initial={fixtureLanguage}>
    {settingsWindowMode ? <SettingsWindow /> : <Fixture />}
  </LocaleProvider>,
)
