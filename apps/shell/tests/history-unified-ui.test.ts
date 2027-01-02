/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HistoryPanel } from '../src/renderer/src/history/HistoryPanel'
import type { ConversationSummary } from '../src/shared/conversation-api'
import type { AgentChatSummary } from '../src/shared/general-agent-api'
import { LocaleProvider } from '../src/renderer/src/locale'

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
const openFilters = () =>
  act(async () => {
    const trigger = document.querySelector<HTMLButtonElement>('.nawa-history-filter-trigger')!
    trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    trigger.click()
  })
const filterOptions = (group: string) => [
  ...document.querySelectorAll<HTMLButtonElement>(`[data-filter-group="${group}"]`),
]
const selectFilter = (group: string, value: string) =>
  act(async () =>
    filterOptions(group)
      .find((option) => option.dataset.filterValue === value)!
      .click(),
  )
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
  localStorage.removeItem('nawa.history.pinned')
  vi.unstubAllGlobals()
})

it('keeps embedded history beside chat without popup chrome or outside-click dismissal', async () => {
  const panelTarget = document.createElement('aside')
  const composer = document.createElement('textarea')
  document.body.append(panelTarget, composer)
  const onClose = vi.fn()
  try {
    await act(async () =>
      root.render(createElement(HistoryPanel, { ...props(), panelTarget, onClose })),
    )
    await settle()
    const panel = panelTarget.querySelector<HTMLElement>('.nawa-history-panel')!
    expect(panel).not.toBeNull()
    expect(panel.getAttribute('role')).toBe('region')
    expect(panel.classList.contains('is-embedded')).toBe(true)
    expect(panel.style.position).toBe('')
    expect(panel.querySelector('.nawa-history-heading')).toBeNull()
    expect(panel.querySelector('[data-conversation-id="a1"]')).not.toBeNull()
    await act(async () => {
      composer.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      composer.focus()
    })
    expect(onClose).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(composer)
    expect(panelTarget.contains(panel)).toBe(true)
  } finally {
    await act(async () => root.render(null))
    panelTarget.remove()
    composer.remove()
  }
})

it('orders both modes together, marks their active run, and normalizes duplicate Windows folders', async () => {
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
  await openFilters()
  const folders = filterOptions('folder')
  expect(
    folders.filter(
      (option) =>
        option.dataset.filterValue!.toLowerCase().replaceAll('\\', '/').replace(/\/$/, '') ===
        'c:/work',
    ),
  ).toHaveLength(1)
  expect(folders.some((option) => option.dataset.filterValue === 'D:\\AgentOnly')).toBe(true)
})

it('keeps dates in the tooltip and shows plain conversation titles with a mode icon', () => {
  const workspaceRow = document.querySelector<HTMLButtonElement>('[data-conversation-id="w"]')!
  const agentRow = document.querySelector<HTMLButtonElement>('[data-conversation-id="a1"]')!
  for (const row of [workspaceRow, agentRow]) {
    const [title, timestamp] = row.title.split('\n')
    expect(row.querySelector('.nawa-history-row-title > bdi')?.textContent).toBe(title)
    expect(timestamp).toBeTruthy()
    expect(row.textContent).not.toContain(timestamp)
    expect(row.querySelector('strong')).toBeNull()
    expect(row.textContent).not.toContain('messages')
    expect(row.querySelector('.nawa-history-mode-icon')).not.toBeNull()
  }
  expect(workspaceRow.querySelector('.nawa-history-mode-icon [data-icon="folder"]')).not.toBeNull()
  expect(workspaceRow.textContent).not.toContain('C:\\Work')
  expect(agentRow.textContent).not.toContain('c:/work')
  expect(workspaceRow.title).toContain('Workspace result')
  expect(workspaceRow.title).toContain('C:\\Work')
  expect(agentRow.title).toContain('Latest agent result')
  expect(agentRow.title).toContain('c:/work/')
  expect(workspaceRow.querySelector('.nawa-history-mode-icon')?.getAttribute('aria-label')).toBe(
    'Workspace chat',
  )
  expect(agentRow.querySelector('.nawa-history-mode-icon')?.getAttribute('aria-label')).toBe(
    'General agent',
  )
})

it('keeps pins across remounts and restores chronological order on unpin', async () => {
  const first = () =>
    document.querySelector<HTMLElement>('[data-conversation-id]')?.dataset.conversationId
  await clickMenu('w', 'Pin')
  expect(first()).toBe('w')
  await act(async () => root.render(null))
  await act(async () => root.render(createElement(HistoryPanel, props())))
  await settle()
  expect(first()).toBe('w')
  await clickMenu('w', 'Unpin')
  expect(first()).toBe('a1')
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
  expect(document.body.textContent).toContain('Could not load the conversation. Try again.')
})

it('refreshes folder metadata for archived and trashed views', async () => {
  await openFilters()
  await selectFilter('status', 'archived')
  await settle()
  expect(window.nawaHistory.listFolders).toHaveBeenLastCalledWith({ view: 'archived' })
  expect(window.nawaGeneralAgent.query).toHaveBeenLastCalledWith(
    expect.objectContaining({ view: 'archived' }),
  )
  await selectFilter('status', 'trash')
  await settle()
  expect(window.nawaHistory.listFolders).toHaveBeenLastCalledWith({ view: 'trash' })
})

it('combines independent category selections in one dropdown and resets filters without clearing search', async () => {
  expect(document.querySelectorAll('.nawa-history-panel select')).toHaveLength(0)
  expect(
    document.querySelectorAll('.nawa-history-heading .nawa-history-filter-trigger'),
  ).toHaveLength(1)
  expect(document.querySelector('.nawa-history-panel input[type="search"]')).toBeNull()
  await act(async () =>
    document.querySelector<HTMLButtonElement>('.nawa-history-search-toggle')!.click(),
  )
  expect(document.activeElement).toBe(
    document.querySelector('.nawa-history-panel input[type="search"]'),
  )
  await openFilters()
  expect(
    [...document.querySelectorAll('.nawa-history-filter-menu [role="group"]')].map((group) =>
      group.getAttribute('aria-label'),
    ),
  ).toEqual(['Mode', 'Status', 'Folder'])
  await selectFilter('mode', 'agent')
  await selectFilter('status', 'archived')
  await selectFilter('folder', 'D:\\AgentOnly')
  await settle()
  expect(window.nawaGeneralAgent.query).toHaveBeenLastCalledWith(
    expect.objectContaining({ view: 'archived', folder: 'D:\\AgentOnly' }),
  )
  expect(
    [
      ...document.querySelectorAll<HTMLButtonElement>(
        '.nawa-history-filter-menu [aria-checked="true"]',
      ),
    ].map((button) => button.dataset.filterValue),
  ).toEqual(['agent', 'archived', 'D:\\AgentOnly'])
  const search = document.querySelector<HTMLInputElement>(
    '.nawa-history-panel input[type="search"]',
  )!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      search,
      'latest',
    )
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () =>
    document.querySelector<HTMLButtonElement>('.nawa-history-filter-reset')!.click(),
  )
  await act(async () => new Promise((resolve) => setTimeout(resolve, 180)))
  expect(search.value).toBe('latest')
  expect(window.nawaGeneralAgent.query).toHaveBeenLastCalledWith({
    query: 'latest',
    view: 'active',
    offset: 0,
    limit: 50,
  })
  expect(window.nawaHistory.list).toHaveBeenLastCalledWith({
    query: 'latest',
    view: 'active',
    offset: 0,
  })
  expect(
    [
      ...document.querySelectorAll<HTMLButtonElement>(
        '.nawa-history-filter-menu [aria-checked="true"]',
      ),
    ].map((button) => button.dataset.filterValue),
  ).toEqual(['all', 'active', '__all__'])
})

it('dismisses only the filter dropdown on its first Escape and returns focus through both triggers', async () => {
  const onClose = vi.fn()
  await act(async () => root.render(createElement(HistoryPanel, { ...props(), onClose })))
  await openFilters()
  expect(document.activeElement?.getAttribute('role')).toBe('menuitemradio')
  await act(async () =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    ),
  )
  expect((document.activeElement as HTMLButtonElement).dataset.filterValue).toBe('workspace')
  await selectFilter('mode', 'agent')
  const reset = document.querySelector<HTMLButtonElement>('.nawa-history-filter-reset')!
  await act(async () => {
    reset.focus()
    reset.click()
  })
  // Disabling this focused button after reset sends Chromium focus to <body>,
  // causing Escape to bypass the nested menu and dismiss history as well.
  expect(reset.disabled).toBe(false)
  expect(document.activeElement).toBe(reset)
  await act(async () =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    ),
  )
  expect(document.querySelector('.nawa-history-filter-menu')).toBeNull()
  expect(onClose).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(document.querySelector('.nawa-history-filter-trigger'))
  await act(async () =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    ),
  )
  expect(onClose).toHaveBeenCalledOnce()
  expect(document.activeElement).toBe(anchor)
})

it('keeps rows and avoids refetching when default Reset or an already-selected filter is clicked', async () => {
  const before = [...document.querySelectorAll<HTMLElement>('[data-conversation-id]')].map(
    (row) => row.dataset.conversationId,
  )
  const workspaceRequests = vi.mocked(window.nawaHistory.list).mock.calls.length
  const agentRequests = vi.mocked(window.nawaGeneralAgent.query).mock.calls.length
  await openFilters()
  await act(async () =>
    document.querySelector<HTMLButtonElement>('.nawa-history-filter-reset')!.click(),
  )
  await selectFilter('mode', 'all')
  await selectFilter('status', 'active')
  await selectFilter('folder', '__all__')
  await settle()
  expect(
    [...document.querySelectorAll<HTMLElement>('[data-conversation-id]')].map(
      (row) => row.dataset.conversationId,
    ),
  ).toEqual(before)
  expect(window.nawaHistory.list).toHaveBeenCalledTimes(workspaceRequests)
  expect(window.nawaGeneralAgent.query).toHaveBeenCalledTimes(agentRequests)
})

it.each([
  ['ja', '履歴の絞り込み', ['モード', '状態', 'フォルダー']],
  ['ar', 'عوامل تصفية السجل', ['الوضع', 'الحالة', 'المجلد']],
] as const)('localizes every filter category in %s', async (lang, label, categories) => {
  await act(async () =>
    root.render(
      createElement(LocaleProvider, {
        initial: lang,
        children: createElement(HistoryPanel, props()),
      }),
    ),
  )
  await settle()
  const trigger = document.querySelector<HTMLButtonElement>('.nawa-history-filter-trigger')!
  expect(trigger.getAttribute('aria-label')).toBe(label)
  await openFilters()
  expect(
    [...document.querySelectorAll('.nawa-history-filter-menu [role="group"]')].map((group) =>
      group.getAttribute('aria-label'),
    ),
  ).toEqual(categories)
  expect(document.querySelector('.nawa-history-panel')?.getAttribute('dir')).toBe(
    lang === 'ar' ? 'rtl' : 'ltr',
  )
})
