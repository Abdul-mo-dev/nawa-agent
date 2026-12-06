/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HistoryPanel } from '../src/renderer/src/history/HistoryPanel'
import type { ConversationSummary } from '../src/shared/conversation-api'
import type { AgentChatSummary } from '../src/shared/general-agent-api'

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, anchor: HTMLButtonElement
const workspace: ConversationSummary = {
  id: 'w',
  title: 'Workspace result',
  folder: 'C:\\Work',
  folderName: 'Work',
  createdAt: 1,
  updatedAt: 200,
  messageCount: 2,
  modelId: '',
}
const agents: AgentChatSummary[] = [
  { id: 'a1', title: 'Latest agent result', cwd: 'c:/work/', updatedAt: 300, modelId: '' },
  { id: 'a2', title: 'Earlier agent result', cwd: 'D:\\AgentOnly', updatedAt: 100, modelId: '' },
]
const workspaceArchive = vi.fn(async () => {})
const openAgent = vi.fn()
const props = () => ({
  folder: workspace.folder,
  currentId: workspace.id,
  currentAgentId: 'a1',
  workspaceActive: false,
  anchorRef: { current: anchor },
  version: 0,
  onOpen: vi.fn(async () => {}),
  onOpenAgent: openAgent,
  onRename: vi.fn(async () => {}),
  onDelete: vi.fn(async () => {}),
  onArchive: workspaceArchive,
  onRestore: vi.fn(async () => {}),
  onPurge: vi.fn(async () => {}),
  onClose: vi.fn(),
})
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25))
  })
const clickMenu = async (rowId: string, label: string) => {
  const row = document
    .querySelector(`[data-conversation-id="${rowId}"]`)!
    .closest('.nawa-history-row')!
  await act(async () =>
    row.querySelector<HTMLButtonElement>('[aria-label="Conversation actions"]')!.click(),
  )
  await act(async () =>
    [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
      .find((button) => button.textContent?.trim() === label)!
      .click(),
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
  localStorage.clear()
  workspaceArchive.mockClear()
  openAgent.mockClear()
  Object.assign(window, {
    nawaWorkspaceRuns: {
      list: async () => [
        {
          id: 'w',
          token: 't',
          requestId: 'request',
          phase: 'responding',
          status: 'waiting',
          title: workspace.title,
          updatedAt: 200,
        },
      ],
      onChanged: () => () => {},
    },
    nawaHistory: {
      list: vi.fn(async () => ({ conversations: [workspace], total: 1 })),
      listFolders: vi.fn(async () => [
        { folder: workspace.folder, folderName: workspace.folderName },
      ]),
    },
    nawaGeneralAgent: {
      query: vi.fn(async () => ({ conversations: agents, total: agents.length })),
      listFolders: vi.fn(async () => agents.map((row) => row.cwd)),
      archive: vi.fn(async () => {}),
      rename: vi.fn(async () => {}),
      delete: vi.fn(async () => {}),
      restore: vi.fn(async () => {}),
      purge: vi.fn(async () => {}),
      export: vi.fn(async () => ({
        chat: agents[0],
        entries: [
          { id: 'u', role: 'user', text: 'Prompt' },
          { id: 'tool', role: 'tool', text: 'Full receipt', input: 'Reviewed input' },
        ],
      })),
      onChanged: () => () => {},
    },
  })
  host = document.createElement('div')
  anchor = document.createElement('button')
  document.body.append(host, anchor)
  root = createRoot(host)
  await act(async () => root.render(createElement(HistoryPanel, props())))
  await settle()
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  anchor.remove()
  vi.unstubAllGlobals()
})

it('orders both modes together, marks their active run, and normalizes duplicate Windows folders', () => {
  expect(
    [...document.querySelectorAll<HTMLElement>('[data-conversation-id]')].map(
      (row) => row.dataset.conversationId,
    ),
  ).toEqual(['a1', 'w', 'a2'])
  expect(document.querySelector('[data-conversation-id="a1"]')!.getAttribute('aria-current')).toBe(
    'true',
  )
  expect(document.querySelector('[data-conversation-id="w"]')!.textContent).toContain(
    'Approval needed',
  )
  const folders = [
    ...document.querySelectorAll<HTMLOptionElement>(
      'select[aria-label="Conversation folder"] option',
    ),
  ]
  expect(
    folders.filter(
      (option) => option.value.toLowerCase().replaceAll('\\', '/').replace(/\/$/, '') === 'c:/work',
    ),
  ).toHaveLength(1)
  expect(folders.some((option) => option.value === 'D:\\AgentOnly')).toBe(true)
})

it('routes agent management actions through its guarded backend API', async () => {
  await clickMenu('a1', 'Archive')
  expect(window.nawaGeneralAgent.archive).toHaveBeenCalledWith('a1', true)
  expect(workspaceArchive).not.toHaveBeenCalled()
})

it('keeps healthy General Agent history available when workspace history fails', async () => {
  vi.mocked(window.nawaHistory.list).mockRejectedValue(new Error('Workspace history unavailable'))
  vi.mocked(window.nawaHistory.listFolders).mockRejectedValue(
    new Error('Workspace metadata unavailable'),
  )
  await act(async () => root.render(createElement(HistoryPanel, { ...props(), version: 1 })))
  await settle()
  expect(document.querySelector('[data-conversation-id="a1"]')).not.toBeNull()
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[data-conversation-id="a1"]')!.click(),
  )
  expect(openAgent).toHaveBeenCalledWith('a1')
  expect(document.body.textContent).toContain('Workspace history unavailable')
})

it('refreshes folder metadata for archived and trashed views', async () => {
  const view = document.querySelector<HTMLSelectElement>(
    'select[aria-label="Conversation history"]',
  )!
  await act(async () => {
    view.value = 'archived'
    view.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await settle()
  expect(window.nawaHistory.listFolders).toHaveBeenLastCalledWith({ view: 'archived' })
  expect(window.nawaGeneralAgent.query).toHaveBeenLastCalledWith(
    expect.objectContaining({ view: 'archived' }),
  )
})
