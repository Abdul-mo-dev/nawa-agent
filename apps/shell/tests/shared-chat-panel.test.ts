/** @vitest-environment jsdom */
import { act, createElement, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDraftApi } from './helpers/draft-api'
import { defaultAiSettings } from '@nawa/ai-provider'
import { WorkspaceChat } from '../src/renderer/src/WorkspaceChat'
import { GeneralAgentChat } from '../src/renderer/src/general-agent/GeneralAgentChat'
import { WorkspaceControlPanel } from '../src/renderer/src/explorer/WorkspaceControlPanel'
import type { ChatMode } from '../src/renderer/src/explorer/chat-mode'
import type { ConversationRecord, HistorySave } from '../src/shared/conversation-api'
import type { WorkspaceRunSnapshot, WorkspaceRunStart } from '../src/shared/workspace-run-api'

let host: HTMLDivElement, root: ReturnType<typeof createRoot>
const records = new Map<string, ConversationRecord>()
const createAgent = vi.fn()
const closePanel = vi.fn()
const openEditor = vi.fn()
const showChat = vi.fn()
const openSettings = vi.fn()
const noSubscription = () => () => {}
let remoteSnapshot: WorkspaceRunSnapshot | null = null

function App({
  navigationReady = true,
  initialFolder = '/work/Reports',
  drawer = false,
}: { navigationReady?: boolean; initialFolder?: string | null; drawer?: boolean } = {}) {
  const [mode, setMode] = useState<ChatMode>('workspace')
  const [folder, setFolder] = useState(initialFolder)
  const [section, setSection] = useState<string | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const historyAnchor = useRef<HTMLButtonElement>(null)
  return createElement(
    'div',
    {},
    createElement(
      'aside',
      { className: 'fixture-navigation' },
      createElement(
        'nav',
        { className: 'ex-quick-nav ex-shell-rail nawa-shell-rail' },
        createElement(
          'button',
          {
            type: 'button',
            'data-testid': 'shell-destination-files',
            'aria-label': 'Files',
            'aria-expanded': section === 'files',
            'aria-controls': 'shell-section-panel',
            onClick: () => {
              setHistoryOpen(false)
              setSection((previous) => (previous === 'files' ? null : 'files'))
            },
          },
          'Files',
        ),
        createElement(
          'button',
          {
            type: 'button',
            'data-testid': 'shell-show-chat',
            'aria-label': 'Chat',
            'aria-pressed': true,
            onClick: () => {
              setSection(null)
              setHistoryOpen(false)
            },
          },
          'Chat',
        ),
        createElement(
          'button',
          {
            type: 'button',
            'data-testid': 'shell-destination-history',
            'aria-label': 'Conversation history',
            'aria-haspopup': 'dialog',
            'aria-expanded': historyOpen,
            ref: historyAnchor,
            onClick: () => setHistoryOpen((previous) => !previous),
          },
          'Conversation history',
        ),
        createElement(
          'button',
          { type: 'button', 'aria-label': 'Settings', onClick: openSettings },
          'Settings',
        ),
      ),
      createElement('aside', { id: 'shell-section-panel', hidden: section === null }, section),
      createElement('button', { onClick: () => setMode('workspace') }, 'Workspace Agent'),
      createElement('button', { onClick: () => setMode('agent') }, 'General Agent'),
      ...['Reports', 'Archive'].map((name) =>
        createElement(
          'button',
          { key: name, onClick: () => setFolder('/work/' + name) },
          'Open ' + name,
        ),
      ),
    ),
    createElement('main', { 'data-testid': 'opened-directory' }, folder),
    createElement(WorkspaceControlPanel, {
      presentation: drawer ? 'inspector' : 'main',
      mode,
      historyAnchor,
      historyOpen,
      onHistoryOpenChange: setHistoryOpen,
      folder,
      closeLabel: 'Hide chat',
      drawer,
      onClose: closePanel,
      onOpenSettings: vi.fn(),
      onShowChat: showChat,
      assistant: createElement(WorkspaceChat, {
        folder,
        folderName: folder?.split('/').at(-1) || 'Workspace selection',
        navigationReady,
        registeredRoots: ['/work'],
        scopePaths: [folder + '/selected.txt'],
        scopeDirs: [folder + '/Child'],
        onOpenAgentHistory: () => setMode('agent'),
        onActivateWorkspaceMode: () => setMode('workspace'),
        onOpenFile: openEditor,
        onSelectFiles: vi.fn(),
        onAddFolder: vi.fn(),
        onClose: vi.fn(),
      }),
      agent: createElement(GeneralAgentChat, {
        visible: mode === 'agent',
        workspaceFolder: folder,
        scopePaths: [folder + '/selected.txt'],
        scopeDirs: [folder + '/Child'],
      }),
    }),
  )
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() })
  localStorage.clear()
  records.clear()
  createAgent.mockReset()
  closePanel.mockReset()
  openEditor.mockReset()
  showChat.mockReset()
  openSettings.mockReset()
  remoteSnapshot = null
  const drafts = createDraftApi()
  const settings = defaultAiSettings()
  settings.chatModels = [
    { id: 'local', name: 'Local model', provider: 'custom', config: settings.providers.custom },
  ]
  const record = (id: string) => {
    const value = records.get(id)
    if (!value) throw new Error('Missing fixture conversation')
    return value
  }
  const progress = async () => ({ running: false })
  Object.assign(window, {
    aiOffice: { getAiSettings: async () => settings, onAiStreamChunk: noSubscription },
    nawaDirectory: {},
    nawaWorkspaceRuns: {
      get: vi.fn(async (id: string) =>
        remoteSnapshot?.record.id === id ? structuredClone(remoteSnapshot) : null,
      ),
      list: vi.fn(async () =>
        remoteSnapshot && !remoteSnapshot.terminal
          ? [
              {
                id: remoteSnapshot.record.id,
                token: remoteSnapshot.token,
                requestId: remoteSnapshot.requestId,
                phase: remoteSnapshot.view.phase,
                status: 'running',
                title: remoteSnapshot.record.title,
                updatedAt: remoteSnapshot.record.updatedAt,
              },
            ]
          : [],
      ),
      start: vi.fn(async (input: WorkspaceRunStart) => {
        const next = {
          ...record(input.id),
          draft: '',
          revision: record(input.id).revision + 1,
          messages: [
            {
              id: 'question',
              role: 'user' as const,
              text: input.options!.question,
              createdAt: Date.now(),
            },
          ],
        }
        records.set(input.id, next)
        remoteSnapshot = {
          token: 'remote-run',
          requestId: input.requestId,
          sequence: 1,
          record: next,
          view: {
            phase: 'responding',
            busy: true,
            selection: input.scope,
            activityMessageId: null,
            explanationOnly: false,
          },
          approval: null,
          workflow: null,
          notice: null,
          saving: false,
          saveError: null,
          submitted: true,
          terminal: false,
        }
        return structuredClone(remoteSnapshot)
      }),
      stop: vi.fn(async () => {}),
      approve: vi.fn(async () => {}),
      respond: vi.fn(async () => {}),
      retrySave: vi.fn(async () => {}),
      onChanged: noSubscription,
    },
    nawaRag: { progress, onChanged: noSubscription },
    nawaAnalytics: { progress, onChanged: noSubscription },
    nawaGeneralAgent: {
      list: async () => [],
      create: createAgent,
      onChanged: noSubscription,
    },
    nawaHistory: {
      ...drafts,
      listFolders: async () => [],
      initialize: async () => ({ databasePath: 'test.sqlite', imported: 0 }),
      list: async (input: { folder?: string | null }) => {
        const conversations = [...records.values()].filter(
          (item) => input.folder === undefined || item.folder === input.folder,
        )
        return { conversations: structuredClone(conversations), total: conversations.length }
      },
      get: async (id: string) => {
        const draft = await drafts.getDraft(id)
        return { ...structuredClone(record(id)), draft: draft.text, draftRevision: draft.revision }
      },
      create: async (input: { folder: string | null; folderName: string; modelId?: string }) => {
        const value: ConversationRecord = {
          ...input,
          id: crypto.randomUUID(),
          title: 'New workspace chat',
          modelId: input.modelId ?? '',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messageCount: 0,
          revision: 0,
          draft: '',
          messages: [],
          baselineId: null,
          lastChatAt: null,
        }
        records.set(value.id, value)
        return structuredClone(value)
      },
      save: async (input: HistorySave) => {
        const value = record(input.id)
        Object.assign(value, input, { revision: value.revision + 1, updatedAt: Date.now() })
        return { revision: value.revision, updatedAt: value.updatedAt, title: value.title }
      },
      cancelScan: async () => {},
    },
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(App)))
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

const active = () => host.querySelector<HTMLElement>('.nawa-workspace-panel:not([hidden])')!
const switchMode = async (mode: ChatMode) =>
  click(mode === 'workspace' ? 'Workspace Agent' : 'General Agent')
const typeDraft = async (text: string) =>
  act(async () => {
    const textarea = active().querySelector('textarea')!
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      textarea,
      text,
    )
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
const click = async (label: string) =>
  act(async () =>
    [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find(
        (button) => button.textContent === label || button.getAttribute('aria-label') === label,
      )!
      .click(),
  )

it('shares the main panel while preserving drafts and a rail-owned history popup over the current section', async () => {
  const panel = host.querySelector('.nawa-workspace-control-panel')!
  const directory = host.querySelector('[data-testid="opened-directory"]')!
  const nav = host.querySelector('.ex-quick-nav')!
  const section = host.querySelector<HTMLElement>('#shell-section-panel')!
  expect(nav.querySelector('[data-testid="shell-destination-files"]')).not.toBeNull()
  expect(nav.querySelector('[data-testid="shell-destination-history"]')).not.toBeNull()
  expect(host.querySelector('[data-testid="shell-destination-agent"]')).toBeNull()
  expect(host.querySelector('[data-testid="shell-destination-search"]')).toBeNull()
  expect(host.querySelectorAll('.nawa-workspace-panel')).toHaveLength(2)
  expect(host.querySelectorAll('.nawa-workspace-chat-header .nawa-chat-new')).toHaveLength(1)
  const headerActions = host.querySelector('.nawa-workspace-chat-header .nawa-chat-header-actions')!
  expect(headerActions.querySelector('.nawa-chat-new')).not.toBeNull()
  expect(headerActions.querySelector('.nawa-workspace-chat-options')).not.toBeNull()
  expect(host.querySelectorAll('.nawa-chat-history')).toHaveLength(0)
  expect(host.querySelector('.nawa-workspace-chat-header .nawa-chat-history')).toBeNull()
  await typeDraft('Workspace draft remains here')

  await switchMode('agent')
  const agent = host.querySelector('.pi-chat')!
  expect(host.querySelector('.nawa-workspace-control-panel')).toBe(panel)
  expect(host.querySelector('[data-testid="opened-directory"]')).toBe(directory)
  expect(directory.textContent).toBe('/work/Reports')
  expect(active().contains(agent)).toBe(true)
  expect(host.querySelectorAll('.nawa-workspace-chat-header .nawa-chat-new')).toHaveLength(1)
  expect(host.querySelectorAll('.nawa-chat-history')).toHaveLength(0)
  expect(host.querySelector('.nawa-composer-toolbar')).toBeNull()
  expect(host.querySelector('.nawa-chat-mode')).toBeNull()
  expect(
    host.querySelector(
      '.nawa-workspace-chat-header .nawa-chat-header-controls select[aria-label="Chat model"]',
    ),
  ).not.toBeNull()
  await typeDraft('General agent draft remains here')
  await click('Files')
  expect(section.hidden).toBe(false)
  expect(section.textContent).toBe('files')
  await click('Settings')
  expect(openSettings).toHaveBeenCalledOnce()
  expect(section.hidden).toBe(false)
  expect(section.textContent).toBe('files')
  expect(host.querySelector('.nawa-workspace-control-panel')).toBe(panel)
  expect(active().querySelector('textarea')!.value).toBe('General agent draft remains here')
  await click('Conversation history')
  expect(document.querySelector('.nawa-history-panel[role="dialog"]')).not.toBeNull()
  expect(document.querySelector('.nawa-history-panel.is-embedded')).toBeNull()
  expect(section.textContent).toBe('files')
  expect(
    host.querySelector('[data-testid="shell-destination-history"]')!.getAttribute('aria-expanded'),
  ).toBe('true')
  expect(
    host.querySelector('[data-testid="shell-destination-files"]')!.getAttribute('aria-expanded'),
  ).toBe('true')

  await switchMode('workspace')
  expect(document.querySelector('.nawa-history-panel')).not.toBeNull()
  expect(active().querySelector('textarea')!.value).toBe('Workspace draft remains here')
  expect(host.querySelector('.pi-chat')).toBe(agent)
  expect(host.querySelectorAll('.nawa-chat-history')).toHaveLength(0)
  await switchMode('agent')
  expect(active().querySelector('textarea')!.value).toBe('General agent draft remains here')
  await act(async () =>
    document
      .querySelector<HTMLElement>('.nawa-history-panel')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  )
  expect(document.querySelector('.nawa-history-panel')).toBeNull()
  expect(document.activeElement).toBe(
    host.querySelector('[data-testid="shell-destination-history"]'),
  )
  expect(section.textContent).toBe('files')
  await click('Chat')
  expect(section.hidden).toBe(true)
  expect(active().querySelector('textarea')!.value).toBe('General agent draft remains here')
  await switchMode('workspace')
  expect(active().querySelector('textarea')!.value).toBe('Workspace draft remains here')
  expect(createAgent).not.toHaveBeenCalled()
})

it('keeps the general draft when a folder opens and restores the workspace draft on returning to its folder', async () => {
  await typeDraft('Reports workspace draft')
  await switchMode('agent')
  await typeDraft('General task draft')
  await click('Open Archive')
  expect(host.querySelector('[data-testid="opened-directory"]')!.textContent).toBe('/work/Archive')
  const addContext = host.querySelector<HTMLButtonElement>(
    '.nawa-workspace-chat-header .nawa-chat-header-controls .nawa-composer-add',
  )!
  expect(addContext.getAttribute('aria-description')).toContain('Sources: 3')
  await act(async () => addContext.click())
  expect(host.querySelector('.nawa-chat-context-menu')).not.toBeNull()
  expect(active().querySelector('.nawa-context-chips')).toBeNull()
  await act(async () => addContext.click())
  expect(host.querySelector('.nawa-chat-context-menu')).toBeNull()
  expect(active().querySelector('textarea')!.value).toBe('General task draft')
  await switchMode('workspace')
  expect(active().querySelector('textarea')!.value).toBe('')
  await typeDraft('Archive workspace draft')
  await click('Open Reports')
  expect(active().querySelector('textarea')!.value).toBe('Reports workspace draft')
  await click('Open Archive')
  expect(active().querySelector('textarea')!.value).toBe('Archive workspace draft')
  expect(records.size).toBe(2)
  expect(createAgent).not.toHaveBeenCalled()
})

it('uses the production workspace bridge and preserves the next draft after leaving an active conversation', async () => {
  await typeDraft('Remote workspace request')
  await click('Send')
  expect(window.nawaWorkspaceRuns!.start).toHaveBeenCalledOnce()
  const id = remoteSnapshot!.record.id
  expect(host.querySelector('.nawa-chat-title-value')?.textContent).toBe(
    remoteSnapshot!.record.title,
  )
  await typeDraft('Next message survives navigation')
  await act(async () =>
    host.querySelector<HTMLButtonElement>('.nawa-workspace-chat-header .nawa-chat-new')!.click(),
  )
  expect(window.nawaWorkspaceRuns!.stop).not.toHaveBeenCalled()
  expect(active().querySelector('textarea')!.value).toBe('')
  await click('Conversation history')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  await act(async () =>
    document.querySelector<HTMLButtonElement>(`[data-conversation-id="${id}"]`)!.click(),
  )
  expect(active().querySelector('textarea')!.value).toBe('Next message survives navigation')
  expect(active().textContent).toContain('Remote workspace request')
})

it('ignores stale global and cross-folder preferences when restoring a workspace', async () => {
  const originalId = [...records.keys()][0]!
  await typeDraft('Persisted conversation draft')
  await act(async () => root.unmount())
  localStorage.setItem('nawa.workspace-active-conversation.v1', originalId)
  localStorage.setItem('nawa.history-active:/work/Archive', originalId)
  root = createRoot(host)
  await act(async () => root.render(createElement(App, { initialFolder: '/work/Archive' })))
  expect(localStorage.getItem('nawa.history-active:/work/Archive')).not.toBe(originalId)
  expect(active().querySelector('textarea')!.value).toBe('')
  expect(host.querySelector('[data-testid="opened-directory"]')!.textContent).toBe('/work/Archive')
  await click('Open Reports')
  expect(active().querySelector('textarea')!.value).toBe('Persisted conversation draft')
})

it('ignores a slow folder lookup after the user has navigated back', async () => {
  await typeDraft('Reports draft')
  const list = window.nawaHistory.list
  let release!: () => void
  const waiting = new Promise<void>((resolve) => {
    release = resolve
  })
  window.nawaHistory.list = async (input) => {
    if (input?.folder === '/work/Archive') await waiting
    return list(input)
  }
  await click('Open Archive')
  await click('Open Reports')
  await act(async () => release())
  expect(records.size).toBe(1)
  expect(active().querySelector('textarea')!.value).toBe('Reports draft')
})

it('waits for initial folder navigation before restoring a folder preference', async () => {
  await act(async () => root.unmount())
  records.clear()
  localStorage.clear()
  const saved = await window.nawaHistory.create({ folder: '/work/Archive', folderName: 'Archive' })
  await window.nawaHistory.saveDraft({
    id: saved.id,
    revision: 0,
    text: 'Legacy archive conversation',
  })
  localStorage.setItem('nawa.history-active:/work/Archive', saved.id)
  root = createRoot(host)
  await act(async () =>
    root.render(createElement(App, { initialFolder: null, navigationReady: false })),
  )
  expect(records.size).toBe(1)
  await click('Open Archive')
  await act(async () => root.render(createElement(App, { navigationReady: true })))
  expect(active().querySelector('textarea')!.value).toBe('Legacy archive conversation')
  expect(records.size).toBe(1)
})

it('dismisses only the resource menu on Escape and returns focus inside the drawer', async () => {
  await act(async () => root.render(createElement(App, { drawer: true })))
  const trigger = host.querySelector<HTMLButtonElement>(
    '.nawa-workspace-chat-header .nawa-chat-header-controls .nawa-composer-add',
  )!
  await act(async () => trigger.click())
  const menu = host.querySelector<HTMLElement>('.nawa-chat-context-menu')!
  const items = [
    ...menu.querySelectorAll<HTMLElement>(
      '.nawa-context-actions > details > summary, .nawa-context-actions > button',
    ),
  ]
  expect(document.activeElement).toBe(items[0])
  await act(async () => items[1].focus())
  expect(document.activeElement).toBe(items[1])
  await act(async () =>
    items[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  )
  expect(host.querySelector('.nawa-chat-context-menu')).toBeNull()
  expect(closePanel).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(trigger)
})

it('keeps shared history usable in agent mode when workspace initialization fails', async () => {
  await act(async () => root.unmount())
  Object.assign(window.nawaHistory, {
    list: async () => {
      throw new Error('Workspace database unavailable')
    },
  })
  Object.assign(window.nawaGeneralAgent, {
    query: async () => ({
      conversations: [
        {
          id: 'healthy-agent',
          title: 'Healthy agent conversation',
          cwd: '/work',
          updatedAt: 1,
          modelId: '',
        },
      ],
      total: 1,
    }),
  })
  root = createRoot(host)
  await act(async () => root.render(createElement(App)))
  const history = host.querySelector<HTMLButtonElement>(
    '[data-testid="shell-destination-history"]',
  )!
  expect(history.disabled).toBe(false)
  await act(async () => history.click())
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25))
  })
  expect(document.querySelector('[data-conversation-id="healthy-agent"]')).not.toBeNull()
})

it('opens a file conversation without navigating back over its editor', async () => {
  const saved = await window.nawaHistory.create({
    folder: '/work/report.docx',
    folderName: 'report.docx',
  })
  records.set(saved.id, { ...saved, chatKind: 'file', title: 'Saved file chat' })
  Object.assign(window, {
    nawaSources: { statuses: async () => [{ source: { availability: 'available' } }] },
  })
  await click('Conversation history')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25))
  })
  await act(async () =>
    document.querySelector<HTMLButtonElement>(`[data-conversation-id="${saved.id}"]`)!.click(),
  )
  expect(openEditor).toHaveBeenCalledWith('/work/report.docx')
  expect(showChat).not.toHaveBeenCalled()
})
