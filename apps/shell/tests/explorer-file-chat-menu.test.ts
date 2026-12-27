// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ExplorerHome } from '../src/renderer/src/explorer/ExplorerHome'
import { LocaleProvider } from '../src/renderer/src/locale'
import { LAST_LOCATION_KEY, type Item } from '../src/renderer/src/explorer/model'
import { DEFAULT_RAG_SETTINGS, type RagFileStatus } from '../src/shared/rag-api'
import type { AnalyticsFileStatus } from '../src/shared/analytics-api'
import { fileCapabilities } from '../src/shared/file-capabilities'
import type { SettingsTarget } from '../src/shared/settings-window-api'
import type { TabSummary } from '../src/shared/tabs-api'

vi.mock('../src/renderer/src/TabBar', () => ({
  TabBar: ({
    folderTabsRef,
    agentTab,
    schedulerTab,
    settingsTab,
  }: {
    folderTabsRef: (element: HTMLDivElement | null) => void
    agentTab?: { active: boolean; label: string; onActivate(): void; onClose(): void }
    schedulerTab?: { active: boolean; label: string; onActivate(): void; onClose(): void }
    settingsTab?: { active: boolean; onActivate(): void; onClose(): void }
  }) =>
    createElement(
      'header',
      { className: 'tab-bar' },
      createElement('div', { ref: folderTabsRef }),
      agentTab
        ? createElement(
            'button',
            {
              type: 'button',
              'data-testid': 'fixture-agent-tab',
              'aria-selected': agentTab.active,
              onClick: agentTab.onActivate,
            },
            agentTab.label,
          )
        : null,
      agentTab
        ? createElement(
            'button',
            {
              type: 'button',
              'data-testid': 'fixture-close-agent',
              onClick: agentTab.onClose,
            },
            'Close Agent',
          )
        : null,
      schedulerTab
        ? createElement(
            'button',
            {
              type: 'button',
              'data-testid': 'fixture-scheduler-tab',
              'aria-selected': schedulerTab.active,
              onClick: schedulerTab.onActivate,
            },
            schedulerTab.label,
          )
        : null,
      schedulerTab
        ? createElement(
            'button',
            {
              type: 'button',
              'data-testid': 'fixture-close-scheduler',
              onClick: schedulerTab.onClose,
            },
            'Close Scheduler',
          )
        : null,
      settingsTab
        ? createElement(
            'button',
            {
              type: 'button',
              'data-testid': 'fixture-settings-tab',
              'aria-selected': settingsTab.active,
              onClick: settingsTab.onActivate,
            },
            'Settings',
          )
        : null,
      settingsTab
        ? createElement(
            'button',
            {
              type: 'button',
              'data-testid': 'fixture-close-settings',
              onClick: settingsTab.onClose,
            },
            'Close Settings Tab',
          )
        : null,
    ),
}))

vi.mock('../src/renderer/src/WorkspaceChat', () => ({
  WorkspaceChat: (props: {
    scopePaths: string[]
    folder: string | null
    onOpenModels?: () => void
    onNavigateToFolder?: (path: string | null) => boolean
  }) =>
    createElement(
      'div',
      {
        'data-chat-paths': JSON.stringify(props.scopePaths),
        'data-chat-folder': props.folder ?? '',
      },
      createElement('textarea', { 'aria-label': 'Fixture chat draft', defaultValue: '' }),
      createElement('button', { onClick: props.onOpenModels }, 'Manage models'),
      createElement(
        'button',
        { onClick: () => props.onNavigateToFolder?.(null) },
        'Clear chat folder',
      ),
    ),
}))

vi.mock('../src/renderer/src/SettingsModal', () => ({
  SettingsModal: (props: {
    visible: boolean
    target?: SettingsTarget | null
    closeRequestRef?: { current: (() => void) | null }
    onClose(): void
  }) => {
    if (props.closeRequestRef) props.closeRequestRef.current = props.onClose
    return createElement(
      'div',
      {
        className: 'set-panel-host',
        hidden: !props.visible,
        'data-target': JSON.stringify(props.target),
      },
      createElement('button', { onClick: props.onClose }, 'Close Settings'),
    )
  },
}))
vi.mock('../src/renderer/src/general-agent/GeneralAgentChat', () => ({
  GeneralAgentChat: (props: { onSelectFiles(): void }) =>
    createElement(
      'div',
      { 'data-agent-draft': true },
      createElement('textarea', {
        'aria-label': 'Fixture agent draft',
        defaultValue: 'Retain the task',
      }),
      createElement('button', { onClick: props.onSelectFiles }, 'Choose agent sources'),
    ),
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const folder = 'C:\\Workspace'
const file = (name: string): Item => ({
  path: folder + '\\' + name,
  name,
  kind: 'file',
  ext: name.split('.').at(-1)!,
  mtimeMs: 1,
  sizeBytes: 50,
})
const sales = file('sales.xlsx'),
  notes = file('notes.docx'),
  other = file('other.csv')
let host: HTMLDivElement, root: Root
let ragValues: Record<string, RagFileStatus>, dataValues: Record<string, AnalyticsFileStatus>
let indexSelected: ReturnType<typeof vi.fn>,
  prepareSelected: ReturnType<typeof vi.fn>,
  settings: ReturnType<typeof vi.fn>
let ragStatuses: ReturnType<typeof vi.fn>, analyticsStatuses: ReturnType<typeof vi.fn>
let sourceStatuses: ReturnType<typeof vi.fn>
let changed: Set<() => void>
let openSettings: ReturnType<typeof vi.fn>
let requestedSettings: ((target: SettingsTarget) => void) | undefined

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(LAST_LOCATION_KEY, JSON.stringify({ kind: 'folder', path: folder }))
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1400 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 600,
  })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 800,
  })
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  ragValues = {}
  dataValues = {}
  changed = new Set()
  openSettings = vi.fn(async () => {})
  requestedSettings = undefined
  vi.stubGlobal('nawaSettingsWindow', {
    open: openSettings,
    onCloseRequested: () => () => {},
    updateState: vi.fn(async () => {}),
  })
  const onChanged = (callback: () => void) => {
    changed.add(callback)
    return () => {
      changed.delete(callback)
    }
  }
  indexSelected = vi.fn(async () => ({ running: false }))
  prepareSelected = vi.fn(async () => ({ failedFiles: 0, blockedTables: 0 }))
  settings = vi.fn(async () => ({
    settings: { ...DEFAULT_RAG_SETTINGS, enabled: true, model: 'local-embed' },
  }))
  ragStatuses = vi.fn(async (paths: string[]) =>
    paths.map(
      (path) =>
        ragValues[path] ?? {
          path,
          status: 'not-indexed',
          chunks: 0,
          unsupported: !fileCapabilities(path).search,
        },
    ),
  )
  analyticsStatuses = vi.fn(async (paths: string[]) =>
    paths.map(
      (path) =>
        dataValues[path] ?? {
          path,
          state: fileCapabilities(path).analysis ? 'not-imported' : 'unsupported',
          tables: 0,
          rows: 0,
        },
    ),
  )
  sourceStatuses = vi.fn(async (paths: string[]) =>
    paths.map((path) => ({
      path,
      source: {
        kind: 'file',
        availability: 'available',
        verificationBasis: 'metadata',
        checkedAt: 1,
      },
      access: 'attached',
      errors: [],
    })),
  )
  Object.assign(window, {
    aiOffice: {
      workspaceRoots: async () => [{ path: folder, name: 'Workspace', usable: true }],
      onWorkspaceRootsChanged: () => () => {},
      onFolderChanged: () => () => {},
      onOpenSettings: (callback: (target: SettingsTarget) => void) => {
        requestedSettings = callback
        return () => {
          requestedSettings = undefined
        }
      },
      openPath: vi.fn(async () => {}),
      recents: async () => ({ entries: [], total: 0, totalAll: 0 }),
      starred: async () => ({ entries: [], total: 0, totalAll: 0 }),
      starredGroups: async () => [],
      listWorkspaceFolder: async () => ({
        dir: folder,
        folders: [{ path: folder + '\\Subfolder', name: 'Subfolder', mtimeMs: 1 }],
        files: [sales, notes, other],
      }),
    },
    aiOfficeTabs: { activate: vi.fn(async () => {}) },
    nawaRag: {
      settings,
      statuses: ragStatuses,
      indexSelected,
      progress: async () => ({ running: false }),
      onChanged,
    },
    nawaAnalytics: {
      statuses: analyticsStatuses,
      prepareSelected,
      progress: async () => ({ running: false }),
      onChanged,
    },
    nawaSources: {
      statuses: sourceStatuses,
      receipts: vi.fn(async () => []),
      locate: vi.fn(),
      forgetReceipts: vi.fn(),
    },
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

async function render(editorTab?: TabSummary) {
  await act(async () =>
    root.render(
      createElement(LocaleProvider, { initial: 'en' }, createElement(ExplorerHome, { editorTab })),
    ),
  )
}
const row = (item: Item) =>
  [
    ...host.querySelectorAll<HTMLElement>('.ex-file-row'),
    ...host.querySelectorAll<HTMLElement>('.ex-tree-row'),
  ].find((node) => node.dataset.path === item.path)!
const action = (name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
    (button) => button.children[1]?.textContent === name,
  )!
const rightClick = (item: Item) =>
  act(async () =>
    row(item).dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, clientX: 200, clientY: 150 }),
    ),
  )
const select = (item: Item, additive = false) =>
  act(async () => {
    if (!additive)
      for (const checked of host.querySelectorAll<HTMLInputElement>('.ex-file-row input:checked'))
        checked.click()
    row(item).querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()
  })
const click = (name: string) => act(async () => action(name).click())

it('reopens Workspace Chat from navigation while retaining its draft and sources', async () => {
  await render()
  await select(notes)
  const chat = host.querySelector<HTMLTextAreaElement>('textarea')!
  chat.value = 'Continue this conversation'
  await act(async () => host.querySelector<HTMLButtonElement>('.ai-panel-collapse')!.click())
  expect(host.querySelector<HTMLElement>('.nawa-workspace-control-panel')!.hidden).toBe(true)
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-testid="shell-show-chat"]')!.click(),
  )
  expect(host.querySelector<HTMLElement>('.nawa-workspace-control-panel')!.hidden).toBe(false)
  expect(host.querySelector('textarea')).toBe(chat)
  expect(chat.value).toBe('Continue this conversation')
  expect(host.querySelector('[data-chat-paths]')!.getAttribute('data-chat-paths')).toBe(
    JSON.stringify([notes.path]),
  )
  expect(window.aiOfficeTabs.activate).toHaveBeenCalledWith('home')
})

it('opens the scheduler from the sidebar and manages a task without losing a draft', async () => {
  const chat = { id: 'review', title: 'Project', cwd: 'C:/Project', modelId: '', updatedAt: 1 }
  const rows: Record<string, unknown>[] = []
  const saveSchedule = vi.fn(async (input) => {
    rows.push({
      ...input,
      id: 'task',
      enabled: true,
      nextRun: Date.now() + 60000,
      runs: [],
      chatTitle: chat.title,
      cwd: chat.cwd,
    })
    return 'task'
  })
  const runSchedule = vi.fn()
  const setScheduleEnabled = vi.fn(async (_id, enabled) => {
    rows[0].enabled = enabled
  })
  const deleteSchedule = vi.fn(async () => {
    rows.length = 0
  })
  vi.stubGlobal('nawaGeneralAgent', {
    list: async () => [chat],
    onChanged: () => () => {},
    schedules: async () => structuredClone(rows),
    saveSchedule,
    runSchedule,
    setScheduleEnabled,
    deleteSchedule,
  })
  await render()
  const open = host.querySelector<HTMLButtonElement>('[data-testid="shell-destination-scheduler"]')!
  await act(async () => open.click())
  expect(open.getAttribute('aria-current')).toBe('page')
  const page = host.querySelector<HTMLElement>('#shell-scheduler-page')!
  const click = async (text: string) =>
    act(async () => {
      ;[...page.querySelectorAll('button')].find((btn) => btn.textContent === text)!.click()
    })
  expect(page.textContent).toContain('No scheduled tasks')
  await click('New task')
  function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }
  await act(async () => type(page.querySelector('input')!, 'Morning review'))
  await act(async () => type(page.querySelector('textarea')!, 'Review notes'))
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-testid="shell-show-chat"]')!.click(),
  )
  expect(page.hidden).toBe(true)
  await act(async () => open.click())
  expect(page.querySelector('textarea')!.value).toBe('Review notes')
  await click('Save task')
  expect(saveSchedule).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'Morning review', chatId: 'review', prompt: 'Review notes' }),
  )
  await click('Pause')
  expect(setScheduleEnabled).toHaveBeenCalledWith('task', false)
  await click('Resume')
  await click('Run now')
  expect(runSchedule).toHaveBeenCalledWith('task')
  await click('Delete')
  expect(deleteSchedule).not.toHaveBeenCalled()
  await click('Delete')
  expect(page.textContent).toContain('No scheduled tasks')
})

it('restores the Home landing dashboard when navigating back from a folder', async () => {
  localStorage.removeItem(LAST_LOCATION_KEY)
  await render()
  const home = host.querySelector<HTMLButtonElement>('[data-testid="shell-destination-home"]')!
  const workspace = host.querySelector<HTMLButtonElement>('[data-testid="shell-show-chat"]')!
  const panel = host.querySelector<HTMLElement>('.nawa-workspace-control-panel')!
  expect(home.getAttribute('aria-current')).toBe('page')
  expect(workspace.hasAttribute('aria-current')).toBe(false)
  expect(host.querySelector('.ex-home-dashboard')).not.toBeNull()
  expect(panel.hidden).toBe(true)
  const rootRow = [...host.querySelectorAll<HTMLElement>('.ex-tree-row')].find(
    (node) => node.dataset.path === folder,
  )!
  await act(async () => rootRow.click())
  expect(host.querySelector('.ex-home-dashboard')).toBeNull()
  expect(panel.hidden).toBe(false)
  const back = host.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!
  expect(back.disabled).toBe(false)
  await act(async () => back.click())
  expect(home.getAttribute('aria-current')).toBe('page')
  expect(workspace.hasAttribute('aria-current')).toBe(false)
  expect(host.querySelector('.ex-home-dashboard')).not.toBeNull()
  expect(panel.hidden).toBe(true)
})

it('marks Workspace Agent current only while its inspector is open', async () => {
  await render()
  const workspace = host.querySelector<HTMLButtonElement>('[data-testid="shell-show-chat"]')!
  const panel = host.querySelector<HTMLElement>('.nawa-workspace-control-panel')!
  expect(workspace.getAttribute('aria-current')).toBe('page')
  await act(async () => host.querySelector<HTMLButtonElement>('.ai-panel-collapse')!.click())
  expect(panel.hidden).toBe(true)
  expect(workspace.hasAttribute('aria-current')).toBe(false)
  await act(async () => workspace.click())
  expect(panel.hidden).toBe(false)
  expect(workspace.getAttribute('aria-current')).toBe('page')
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-testid="shell-destination-recent"]')!.click(),
  )
  expect(panel.hidden).toBe(false)
  expect(workspace.hasAttribute('aria-current')).toBe(false)
})

it('keeps workspace chat visible when a folderless conversation opens Home', async () => {
  await render()
  const panel = host.querySelector<HTMLElement>('.nawa-workspace-control-panel')!
  expect(panel.hidden).toBe(false)
  await act(async () =>
    [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Clear chat folder')!
      .click(),
  )
  const home = host.querySelector<HTMLButtonElement>('[data-testid="shell-destination-home"]')!
  const workspace = host.querySelector<HTMLButtonElement>('[data-testid="shell-show-chat"]')!
  expect(panel.hidden).toBe(false)
  expect(home.hasAttribute('aria-current')).toBe(false)
  expect(workspace.getAttribute('aria-current')).toBe('page')
  await act(async () => host.querySelector<HTMLButtonElement>('.ai-panel-collapse')!.click())
  expect(panel.hidden).toBe(true)
  expect(home.getAttribute('aria-current')).toBe('page')
  expect(workspace.hasAttribute('aria-current')).toBe(false)
})

it('returns from Scheduler to Settings and falls back to Files after Settings closes', async () => {
  vi.stubGlobal('nawaGeneralAgent', {
    list: async () => [],
    onChanged: () => () => {},
    schedules: async () => [],
  })
  await render()
  const clickTestId = (id: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click())
  await clickTestId('shell-destination-settings')
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('settings')
  await clickTestId('shell-destination-scheduler')
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('scheduler')
  await clickTestId('fixture-close-scheduler')
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('settings')
  expect(host.querySelector('#shell-scheduler-page')).toBeNull()
  expect(host.querySelector<HTMLElement>('#shell-settings-page')!.hidden).toBe(false)
  await clickTestId('shell-destination-scheduler')
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('scheduler')
  await clickTestId('fixture-close-settings')
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('scheduler')
  expect(host.querySelector('#shell-settings-page')).toBeNull()
  await clickTestId('fixture-close-scheduler')
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('files')
  expect(host.querySelector('#shell-scheduler-page')).toBeNull()
  expect(host.querySelector('[data-testid="fixture-scheduler-tab"]')).toBeNull()
  expect(host.querySelector('[data-testid="fixture-settings-tab"]')).toBeNull()
})

it('keeps Settings closable after its underlying Scheduler tab closes', async () => {
  vi.stubGlobal('nawaGeneralAgent', {
    list: async () => [],
    onChanged: () => () => {},
    schedules: async () => [],
  })
  await render()
  const clickTestId = (id: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click())
  await clickTestId('shell-destination-scheduler')
  await clickTestId('shell-destination-settings')
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('settings')
  await clickTestId('fixture-close-scheduler')
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('settings')
  expect(host.querySelector('#shell-scheduler-page')).toBeNull()
  await clickTestId('fixture-close-settings')
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('files')
  expect(host.querySelector('#shell-settings-page')).toBeNull()
})

it('opens Workspace Agent beside its folder instead of a full-window panel', async () => {
  localStorage.removeItem(LAST_LOCATION_KEY)
  vi.stubGlobal('nawaGeneralAgent', { list: async () => [], onChanged: () => () => {} })
  await render()
  const body = host.querySelector<HTMLElement>('.ex-desktop-body')!
  const panel = host.querySelector<HTMLElement>('.nawa-workspace-control-panel')!
  expect(host.querySelector('.ex-home-dashboard')).not.toBeNull()
  expect(panel.hidden).toBe(true)
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-testid="shell-show-chat"]')!.click(),
  )
  expect(host.querySelector('.ex-home-dashboard')).toBeNull()
  expect(host.querySelector<HTMLElement>('.ex-desktop-center')!.hidden).toBe(false)
  expect(panel.hidden).toBe(false)
  expect(panel.classList.contains('nawa-main-chat')).toBe(false)
  expect(panel.classList.contains('is-expanded')).toBe(false)
  expect(panel.querySelector('.nawa-workspace-expand')).toBeNull()
  expect(body.classList.contains('showing-chat')).toBe(true)
  expect(body.classList.contains('showing-agent')).toBe(false)
})

it('keeps Workspace Agent docked after returning from General Agent', async () => {
  vi.stubGlobal('nawaGeneralAgent', { list: async () => [], onChanged: () => () => {} })
  await render()
  const body = host.querySelector<HTMLElement>('.ex-desktop-body')!
  const panel = host.querySelector<HTMLElement>('.nawa-workspace-control-panel')!
  const clickTestId = (id: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click())
  expect(panel.classList.contains('nawa-main-chat')).toBe(false)
  expect(body.classList.contains('showing-chat')).toBe(true)
  await clickTestId('shell-destination-chat')
  expect(panel.classList.contains('nawa-main-chat')).toBe(true)
  expect(body.classList.contains('showing-agent')).toBe(true)
  expect(panel.querySelector('.nawa-workspace-expand')).toBeNull()
  await clickTestId('shell-agent-back')
  expect(panel.hidden).toBe(false)
  expect(panel.classList.contains('nawa-main-chat')).toBe(false)
  expect(panel.classList.contains('is-expanded')).toBe(false)
  expect(body.classList.contains('showing-chat')).toBe(true)
  expect(body.classList.contains('showing-agent')).toBe(false)
  expect(host.querySelector<HTMLElement>('.ex-desktop-center')!.hidden).toBe(false)
})

it('keeps both sidebar logo variants mounted across collapse and expand', async () => {
  await render()
  const brand = host.querySelector<HTMLElement>('[data-testid="shell-window-brand"]')!
  const variants = () =>
    [...brand.querySelectorAll<HTMLImageElement>('img.nawa-brand-logo')].map((image) => ({
      className: image.className,
      src: image.getAttribute('src'),
    }))
  const initial = variants()
  expect(initial).toHaveLength(2)
  expect(initial[0].className).toContain('is-wide')
  expect(initial[0].className).not.toContain('is-inactive')
  expect(initial[1].className).toContain('is-mark')
  expect(initial[1].className).toContain('is-inactive')
  await act(async () => host.querySelector<HTMLButtonElement>('.ex-sidebar-toggle')!.click())
  expect(host.querySelector('.explorer')!.classList.contains('navigation-collapsed')).toBe(true)
  const collapsed = variants()
  expect(collapsed[0].className).toContain('is-inactive')
  expect(collapsed[1].className).not.toContain('is-inactive')
  expect(collapsed[0].src).toBe(initial[0].src)
  expect(collapsed[1].src).toBe(initial[1].src)
})

it('uses adjacent Workspace Agent and General Agent destinations and preserves both drafts', async () => {
  vi.stubGlobal('nawaGeneralAgent', { list: async () => [], onChanged: () => () => {} })
  await render()
  await select(notes)
  const workspace = host.querySelector<HTMLButtonElement>('[data-testid="shell-show-chat"]')!
  const agent = host.querySelector<HTMLButtonElement>('[data-testid="shell-destination-chat"]')!
  expect(workspace.textContent).toBe('Workspace Agent')
  expect(workspace.nextElementSibling).toBe(agent)
  expect(host.querySelector('[data-testid="shell-destination-files"]')).toBeNull()
  const workspaceDraft = host.querySelector<HTMLTextAreaElement>(
    '[aria-label="Fixture chat draft"]',
  )!
  workspaceDraft.value = 'Workspace draft'
  await act(async () => agent.click())
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('agent')
  expect(agent.getAttribute('aria-current')).toBe('page')
  const agentDraft = host.querySelector<HTMLTextAreaElement>('[aria-label="Fixture agent draft"]')!
  agentDraft.value = 'General draft'
  await act(async () => workspace.click())
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('files')
  expect(workspace.getAttribute('aria-current')).toBe('page')
  expect(agent.hasAttribute('aria-current')).toBe(false)
  expect(host.querySelector<HTMLElement>('.nawa-workspace-control-panel')!.hidden).toBe(false)
  expect(workspaceDraft.value).toBe('Workspace draft')
  expect(host.querySelector('[data-chat-paths]')!.getAttribute('data-chat-paths')).toBe(
    JSON.stringify([notes.path]),
  )
  await act(async () => agent.click())
  expect(agentDraft.value).toBe('General draft')
})

it('shows a closable General Agent header tab and Back ribbon while preserving its draft', async () => {
  vi.stubGlobal('nawaGeneralAgent', { list: async () => [], onChanged: () => () => {} })
  await render()
  const clickTestId = (id: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click())
  const page = () => host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')
  const ribbon = host.querySelector<HTMLElement>('.ex-agent-ribbon')!
  expect(ribbon.hidden).toBe(true)
  expect(host.querySelector('[data-testid="fixture-agent-tab"]')).toBeNull()
  await clickTestId('shell-destination-chat')
  const tab = host.querySelector<HTMLButtonElement>('[data-testid="fixture-agent-tab"]')!
  expect(tab.textContent).toBe('General agent')
  expect(tab.getAttribute('aria-selected')).toBe('true')
  expect(ribbon.hidden).toBe(false)
  expect(host.querySelector('#shell-agent-page')).not.toBeNull()
  expect(host.querySelector('[data-testid="shell-agent-back"]')!.textContent).toBe('Back')
  const draft = host.querySelector<HTMLTextAreaElement>('[aria-label="Fixture agent draft"]')!
  draft.value = 'Keep through back'
  await clickTestId('shell-agent-back')
  expect(page()).toBe('files')
  expect(ribbon.hidden).toBe(true)
  expect(tab.getAttribute('aria-selected')).toBe('false')
  expect(host.querySelector('#shell-agent-page')).toBeNull()
  expect(draft.value).toBe('Keep through back')
  await clickTestId('fixture-agent-tab')
  expect(page()).toBe('agent')
  expect(ribbon.hidden).toBe(false)
  expect(tab.getAttribute('aria-selected')).toBe('true')
  expect(host.querySelector('[aria-label="Fixture agent draft"]')).toBe(draft)
  await clickTestId('fixture-close-agent')
  expect(page()).toBe('files')
  expect(host.querySelector('[data-testid="fixture-agent-tab"]')).toBeNull()
})

it('rewires page returns when the General Agent tab closes beneath Settings', async () => {
  vi.stubGlobal('nawaGeneralAgent', { list: async () => [], onChanged: () => () => {} })
  await render()
  const clickTestId = (id: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click())
  const page = () => host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')
  await clickTestId('shell-destination-chat')
  await clickTestId('shell-destination-settings')
  expect(page()).toBe('settings')
  await clickTestId('fixture-close-agent')
  expect(host.querySelector('[data-testid="fixture-agent-tab"]')).toBeNull()
  expect(page()).toBe('settings')
  await clickTestId('fixture-close-settings')
  expect(page()).toBe('files')
})

it('keeps Add folder reachable when navigation automatically collapses in a narrow window', async () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 820 })
  Object.assign(window.aiOffice, { pickWorkspaceFolder: vi.fn(async () => null) })
  await render()
  const add = host.querySelector<HTMLButtonElement>('[data-testid="shell-files-add"]')!
  expect(add).not.toBeNull()
  expect(add.closest('[hidden]')).toBeNull()
  await act(async () => add.click())
  expect(window.aiOffice.pickWorkspaceFolder).toHaveBeenCalledWith(folder)
})

it('can expand automatically collapsed navigation to reach workspace-folder controls', async () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 820 })
  await render()
  const folders = host.querySelector<HTMLElement>('.ex-navigation-folders')!
  expect(folders.hidden).toBe(true)
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="Expand navigation"]')!.click(),
  )
  expect(folders.hidden).toBe(false)
  expect(folders.querySelector('input[type="checkbox"]')).not.toBeNull()
  expect(
    host.querySelector<HTMLElement>('.explorer')!.style.getPropertyValue('--navigation-width'),
  ).toBe('200px')
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="Collapse navigation"]')!.click(),
  )
  expect(folders.hidden).toBe(true)
})

it('restores recursive workspace-folder selection and its partial-check state in navigation', async () => {
  await render()
  await select(sales)
  const check = host.querySelector<HTMLInputElement>('.ex-tree-row[aria-level="1"] input')!
  expect(check.indeterminate).toBe(true)
  await act(async () => check.click())
  expect(
    JSON.parse(host.querySelector('[data-chat-paths]')!.getAttribute('data-chat-paths')!),
  ).toHaveLength(3)
  expect(check.checked).toBe(true)
  await act(async () => check.click())
  expect(host.querySelector('[data-chat-paths]')!.getAttribute('data-chat-paths')).toBe('[]')
  expect(check.indeterminate).toBe(false)
})

it.each([
  ['waiting', 'Waiting for you'],
  ['saving', 'Saving conversation'],
  ['save-failed', 'Save needs attention'],
  ['running', 'Running'],
])('keeps the %s task state visible in navigation', async (status, label) => {
  vi.stubGlobal('nawaWorkspaceRuns', {
    list: async () => [{ id: 'workspace-run', status, updatedAt: 1 }],
    onChanged: () => () => {},
  })
  await render()
  const activity = host.querySelector<HTMLButtonElement>('[data-testid="shell-activity"]')!
  expect(activity.getAttribute('aria-label')).toBe(label)
  await act(async () => activity.click())
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('files')
})

it('resumes the saved agent mode and allows source selection without losing the agent draft', async () => {
  vi.stubGlobal('nawaGeneralAgent', { list: async () => [], onChanged: () => () => {} })
  localStorage.setItem('nawa.shell.chat-mode.v1', 'agent')
  await render()
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('agent')
  const draft = host.querySelector<HTMLTextAreaElement>('[aria-label="Fixture agent draft"]')!
  await act(async () =>
    [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Choose agent sources')!
      .click(),
  )
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('files')
  expect(host.querySelector<HTMLElement>('.nawa-workspace-control-panel')!.hidden).toBe(true)
  expect(window.aiOfficeTabs.activate).toHaveBeenCalledWith('home')
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-testid="shell-destination-chat"]')!.click(),
  )
  expect(host.querySelector('[aria-label="Fixture agent draft"]')).toBe(draft)
  expect(draft.value).toBe('Retain the task')
})

it('embeds Settings while preserving the conversation draft and checked file sources', async () => {
  await render()
  await select(notes)
  const chat = host.querySelector<HTMLTextAreaElement>('textarea')!
  chat.value = 'Keep this unfinished message'
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-testid="shell-destination-settings"]')!.click(),
  )
  expect(host.querySelector('.set-panel-host')).not.toBeNull()
  expect(host.querySelector('[data-shell-page]')!.getAttribute('data-shell-page')).toBe('settings')
  expect(openSettings).not.toHaveBeenCalled()
  expect(chat.value).toBe('Keep this unfinished message')
  expect(host.querySelector('[data-chat-paths]')!.getAttribute('data-chat-paths')).toBe(
    JSON.stringify([notes.path]),
  )
  await act(async () => host.querySelector<HTMLButtonElement>('.set-panel-host button')!.click())
  expect(row(notes).querySelector<HTMLInputElement>('input')!.checked).toBe(true)
  expect(host.querySelector('textarea')).toBe(chat)
})

it('routes model and editor deep links into the embedded Settings page', async () => {
  await render()
  await act(async () =>
    [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Manage models')!
      .click(),
  )
  expect(host.querySelector('.set-panel-host')!.getAttribute('data-target')).toBe(
    JSON.stringify({ section: 'aiModel' }),
  )
  await act(async () => requestedSettings!({ section: 'aiMedia', block: 'rerank' }))
  expect(host.querySelector('.set-panel-host')!.getAttribute('data-target')).toBe(
    JSON.stringify({ section: 'aiMedia', block: 'rerank' }),
  )
  expect(window.aiOfficeTabs.activate).not.toHaveBeenCalled()
})

it('validates source-management handoffs and opens the selected sources from Sources', async () => {
  await render()
  await act(async () =>
    window.dispatchEvent(
      new CustomEvent('nawa:manage-sources', {
        detail: { paths: ['relative.csv'] },
      }),
    ),
  )
  expect(document.querySelector('dialog[open]')).toBeNull()
  expect(sourceStatuses).not.toHaveBeenCalled()
  await act(async () =>
    window.dispatchEvent(
      new CustomEvent('nawa:manage-sources', {
        detail: { paths: [sales.path, sales.path.toLowerCase().replace(/\\/g, '/')] },
      }),
    ),
  )
  const panel = document.querySelector<HTMLDialogElement>('dialog[open]')!
  expect(panel.textContent).toContain('RAG & Analytics · Sources')
  expect(sourceStatuses).toHaveBeenLastCalledWith([sales.path], false)
  await act(async () =>
    panel.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true })),
  )
  await select(notes)
  await act(async () => host.querySelector<HTMLButtonElement>('.ex-sources-menu')!.click())
  await click('RAG & Analytics · Sources')
  expect(document.querySelector('dialog[open]')?.textContent).toContain('notes.docx')
  expect(sourceStatuses).toHaveBeenLastCalledWith([notes.path], false)
  expect(indexSelected).not.toHaveBeenCalled()
  expect(prepareSelected).not.toHaveBeenCalled()
})

it('indexes the right-clicked file rather than a previously selected file', async () => {
  await render()
  await select(other)
  await rightClick(sales)
  expect(action('Chat with this file')).toBeDefined()
  await click('Index for file chat')
  expect(indexSelected).toHaveBeenCalledExactlyOnceWith(folder, [sales.path], true)
  expect(prepareSelected).toHaveBeenCalledExactlyOnceWith(folder, [sales.path])
  expect(window.aiOfficeTabs.activate).not.toHaveBeenCalled()
  expect(host.querySelector('[data-chat-paths]')?.getAttribute('data-chat-paths')).toBe(
    JSON.stringify([other.path]),
  )
})

it('preserves a multi-selection and prepares only its supported tables', async () => {
  await render()
  await select(sales)
  await select(notes, true)
  await rightClick(sales)
  expect(action('Chat with selected files')).toBeDefined()
  await click('Index for file chat')
  expect(indexSelected).toHaveBeenCalledExactlyOnceWith(folder, [sales.path, notes.path], true)
  expect(prepareSelected).toHaveBeenCalledExactlyOnceWith(folder, [sales.path])
})

it('indexes a checked file in another registered root with its own scope and blocks mixed-root batches', async () => {
  const archive = 'D:\\Archive'
  const archived = { ...sales, path: archive + '\\archived.xlsx', name: 'archived.xlsx' }
  const originalList = window.aiOffice.listWorkspaceFolder
  Object.assign(window.aiOffice, {
    workspaceRoots: async () => [
      { path: folder, name: 'Workspace', usable: true },
      { path: archive, name: 'Archive', usable: true },
    ],
    listWorkspaceFolder: async (path: string) =>
      path === archive ? { dir: archive, folders: [], files: [archived] } : originalList(path),
  })
  await render()
  await act(async () =>
    [...host.querySelectorAll<HTMLElement>('.ex-tree-row')]
      .find((element) => element.dataset.path === archive)!
      .click(),
  )
  await select(archived)
  const sources = host.querySelector<HTMLButtonElement>('.ex-sources-menu')!
  expect(sources.disabled).toBe(false)
  expect(JSON.parse(localStorage.getItem(LAST_LOCATION_KEY)!)).toEqual({
    kind: 'folder',
    path: archive,
  })
  await act(async () => sources.click())
  await click('Index for file chat')
  expect(indexSelected).toHaveBeenCalledExactlyOnceWith(archive, [archived.path], true)
  expect(prepareSelected).toHaveBeenCalledExactlyOnceWith(archive, [archived.path])
  await act(async () =>
    [...host.querySelectorAll<HTMLElement>('.ex-tree-row')]
      .find((element) => element.dataset.path === folder)!
      .click(),
  )
  await select(sales, true)
  await act(async () => sources.click())
  expect(action('Index for file chat').disabled).toBe(true)
  expect(indexSelected).toHaveBeenCalledTimes(1)
})

it('offers refresh for changed or previously indexed sources and preserves menu keyboard focus', async () => {
  await render()
  let finish!: (values: RagFileStatus[]) => void
  ragStatuses.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  await rightClick(sales)
  const before = action('Index for file chat')
  await act(async () => before.focus())
  await act(async () => finish([{ path: sales.path, status: 'stale', chunks: 12 }]))
  const refresh = action('Reindex / refresh for file chat')
  expect(document.activeElement).toBe(refresh)
  expect(refresh.title).toContain('reuses unchanged data')
  await click('Reindex / refresh for file chat')
  expect(indexSelected).toHaveBeenCalledExactlyOnceWith(folder, [sales.path], true)
})

it('prepares tables even when embedding setup is unavailable', async () => {
  settings.mockResolvedValue({ settings: { ...DEFAULT_RAG_SETTINGS, enabled: false } })
  await render()
  await rightClick(sales)
  await click('Prepare tables for analysis')
  expect(prepareSelected).toHaveBeenCalledExactlyOnceWith(folder, [sales.path])
  expect(indexSelected).not.toHaveBeenCalled()
  expect(settings).not.toHaveBeenCalled()
  expect(document.querySelector('dialog[open]')).toBeNull()
})

it('shows verified status, population counts, warnings and review reasons in a file details dialog', async () => {
  ragValues[sales.path] = {
    path: sales.path,
    status: 'embedded',
    chunks: 12,
    warnings: ['Some text needs OCR.'],
  }
  dataValues[sales.path] = { path: sales.path, state: 'ready', tables: 1, rows: 500 }
  await render()
  await rightClick(sales)
  await click('Indexing & analysis details')
  const details = document.querySelector('dialog[open]')!
  expect(details.textContent).toContain('sales.xlsx')
  expect(details.textContent).toContain('Indexed for search')
  expect(details.textContent).toContain('12 passages')
  expect(details.textContent).toContain('Some text needs OCR.')
  expect(details.textContent).toContain('1 tables · 500 included rows')
  expect(details.textContent).not.toContain(other.path)
  dataValues[sales.path] = {
    path: sales.path,
    state: 'needs-review',
    tables: 1,
    rows: 500,
    message: 'Confirm the currency unit.',
  }
  await act(async () => {
    changed.forEach((callback) => callback())
    await new Promise((resolve) => setTimeout(resolve, 250))
  })
  expect(details.textContent).toContain('Needs a decision')
  expect(details.textContent).toContain('Confirm the currency unit.')
})

it('shows failures without blocking chat or file commands', async () => {
  await render()
  ragStatuses.mockRejectedValue(new Error('Search database unavailable.'))
  await rightClick(sales)
  expect(action('Chat with this file').disabled).toBe(false)
  expect(action('Rename').disabled).toBe(false)
  await click('Indexing & analysis details')
  expect(document.querySelector('dialog[open]')?.textContent).toContain(
    'Search database unavailable.',
  )
})

it('keeps folder menus nonrecursive and does not offer table or indexing actions for them', async () => {
  await render()
  const subfolder = { ...file('Subfolder'), kind: 'folder' as const }
  await rightClick(subfolder)
  expect(action('Ask about selection')).toBeDefined()
  expect(action('Index for file chat')).toBeUndefined()
  expect(action('Prepare tables for analysis')).toBeUndefined()
  expect(indexSelected).not.toHaveBeenCalled()
  expect(prepareSelected).not.toHaveBeenCalled()
})

it('opens documents without changing checked sources and offers an explicit clear action', async () => {
  await render()
  await select(sales)
  await act(async () => row(notes).click())
  expect(window.aiOffice.openPath).toHaveBeenCalledExactlyOnceWith(notes.path)
  expect(host.querySelector('[data-chat-paths]')?.getAttribute('data-chat-paths')).toBe(
    JSON.stringify([sales.path]),
  )
  expect(row(notes).querySelector<HTMLInputElement>('input')!.checked).toBe(false)
  const selection = host.querySelector('.ex-selection-count')!
  expect(selection.textContent).toContain('1 selected')
  expect(selection.querySelector('button')).toBeNull()
  expect(host.querySelector('.ex-command-bar [aria-label="Cut"]')).not.toBeNull()
  await act(async () => host.querySelector<HTMLButtonElement>('.ex-clear-selection')!.click())
  expect(host.querySelector('.ex-command-bar [aria-label="Cut"]')).toBeNull()
  expect(host.querySelector('.ex-selection-count')?.textContent).toContain('0 selected')
  expect(host.querySelector('[data-chat-paths]')?.getAttribute('data-chat-paths')).toBe('[]')
})

it('opens the right-clicked document while retaining the previously checked chat source', async () => {
  await render()
  await select(sales)
  await rightClick(notes)
  expect(host.querySelector('[data-chat-paths]')?.getAttribute('data-chat-paths')).toBe(
    JSON.stringify([sales.path]),
  )
  await click('Open')
  expect(window.aiOffice.openPath).toHaveBeenCalledExactlyOnceWith(notes.path)
  expect(row(sales).querySelector<HTMLInputElement>('input')!.checked).toBe(true)
  expect(row(notes).querySelector<HTMLInputElement>('input')!.checked).toBe(false)
  expect(host.querySelector('[data-chat-paths]')?.getAttribute('data-chat-paths')).toBe(
    JSON.stringify([sales.path]),
  )
  expect(host.querySelector('.ex-selection-count')?.textContent).toContain('1 selected')
})

it('changes sources when Chat with this file is explicitly chosen from a context menu', async () => {
  await render()
  await select(sales)
  await rightClick(notes)
  expect(row(sales).querySelector<HTMLInputElement>('input')!.checked).toBe(true)
  expect(row(notes).querySelector<HTMLInputElement>('input')!.checked).toBe(false)
  await click('Chat with this file')
  expect(window.aiOfficeTabs.activate).toHaveBeenCalledWith('home')
  expect(host.querySelector('[data-chat-paths]')?.getAttribute('data-chat-paths')).toBe(
    JSON.stringify([notes.path]),
  )
  expect(window.aiOffice.openPath).not.toHaveBeenCalled()
})

it('preserves checked sources and the working folder when browsing Recent and opening another file', async () => {
  Object.assign(window.aiOffice, {
    recents: async () => ({ entries: [other], total: 1, totalAll: 1 }),
  })
  await render()
  await select(notes)
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-testid="shell-destination-recent"]')!.click(),
  )
  const chat = host.querySelector('[data-chat-paths]')!
  expect(chat.getAttribute('data-chat-folder')).toBe(folder)
  expect(chat.getAttribute('data-chat-paths')).toBe(JSON.stringify([notes.path]))
  expect(host.querySelector('.ex-selection-count')?.textContent).toContain('1 selected')
  await act(async () => host.querySelector<HTMLElement>('.ex-file-row')!.click())
  expect(window.aiOffice.openPath).toHaveBeenCalledExactlyOnceWith(other.path)
  expect(chat.getAttribute('data-chat-paths')).toBe(JSON.stringify([notes.path]))
  expect(localStorage.getItem('nawa.shell.chat-folder.v1')).toBe(folder)
})

async function selectWhileLoading() {
  let finish!: () => void
  const ready = new Promise<void>((resolve) => {
    finish = resolve
  })
  const nested = folder + '\\Subfolder'
  const files = [sales, notes, other].map((item) => ({ ...item, path: nested + '\\' + item.name }))
  const pending = nested + '\\Pending'
  const original = window.aiOffice.listWorkspaceFolder
  Object.assign(window.aiOffice, {
    listWorkspaceFolder: async (path: string) => {
      if (path === nested)
        return {
          dir: path,
          folders: [{ path: pending, name: 'Pending', mtimeMs: 1, hasSubfolders: false }],
          files,
        }
      if (path === pending) {
        await ready
        return { dir: path, folders: [], files: [] }
      }
      return original(path)
    },
  })
  await render()
  const parent = row({ path: nested } as Item)
  const check = parent.querySelector<HTMLInputElement>('input')!
  await act(async () => check.click())
  expect(check.getAttribute('aria-busy')).toBe('true')
  expect(check.indeterminate).toBe(true)
  return { check, finish, files, parent }
}

it('respects later file choices while a recursive folder selection is loading', async () => {
  const { finish, files, parent } = await selectWhileLoading()
  await act(async () => parent.click())
  await select(files[1], true)
  await select(files[1], true)
  await act(async () => finish())
  for (const item of files)
    expect(row(item).querySelector<HTMLInputElement>('input')!.checked).toBe(item !== files[1])
  expect(host.querySelector('.ex-selection-count')?.textContent).toContain('2 selected')
})

it('lets Clear selection cancel even a pending folder with no checked files yet', async () => {
  const { check, finish } = await selectWhileLoading()
  await act(async () => host.querySelector<HTMLButtonElement>('.ex-clear-selection')!.click())
  await act(async () => finish())
  expect(check.indeterminate).toBe(false)
  expect(check.hasAttribute('aria-busy')).toBe(false)
  expect(host.querySelectorAll('.ex-file-row input:checked')).toHaveLength(0)
})

it('restores keyboard focus through Selection actions and back to Files More', async () => {
  await render()
  await select(sales)
  const more = host.querySelector<HTMLButtonElement>('.ex-file-options')!
  const press = (key: string) =>
    act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      )
    })
  await act(async () => more.click())
  expect(document.activeElement).toBe(host.querySelector('.ex-menu button:not(:disabled)'))
  await press('ArrowDown')
  expect(document.activeElement).toBe(action('Selection actions'))
  await press('ArrowRight')
  expect(document.activeElement).toBe(host.querySelectorAll('.ex-menu button:not(:disabled)')[1])
  await press('Escape')
  expect(document.activeElement).toBe(action('Selection actions'))
  await press('Escape')
  expect(document.activeElement).toBe(more)
  expect(row(sales).querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true)
})

it('keeps global settings and duplicate sorting choices out of Files More', async () => {
  await render()
  await act(async () => host.querySelector<HTMLButtonElement>('.ex-file-options')!.click())
  expect(action('Open file')).toBeDefined()
  expect(action('Create folder')).toBeUndefined()
  expect(action('Refresh')).toBeUndefined()
  expect(action('RAG & Analytics · Sources')).toBeUndefined()
  expect(action('Compact spacing')).toBeUndefined()
  expect(action('Knowledge')).toBeUndefined()
  expect(action('Models')).toBeUndefined()
  expect(document.querySelector('.ex-menu')?.textContent).not.toContain('Sort:')
  const trigger = host.querySelector<HTMLButtonElement>('.ex-file-options')!
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    trigger.click()
  })
  expect(document.querySelector('.ex-menu')).toBeNull()
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  await act(async () => host.querySelector<HTMLButtonElement>('[data-file-menu="view"]')!.click())
  expect(host.querySelector('.ex-menu')?.textContent).toContain('Compact spacing')
  expect(action('Reset file view')).toBeDefined()
})

it.each(['recent', 'starred'] as const)(
  'removes revoked workspace selections while preserving external %s sources',
  async (collection) => {
    const external = { ...notes, path: 'C:\\External\\notes.docx' }
    let currentRoots = [{ path: folder, name: 'Workspace', usable: true }]
    let rootsChanged = () => {}
    Object.assign(window.aiOffice, {
      workspaceRoots: async () => currentRoots,
      onWorkspaceRootsChanged: (callback: () => void) => {
        rootsChanged = callback
        return () => {}
      },
      [collection === 'recent' ? 'recents' : 'starred']: async () => ({
        entries: [sales, external],
        total: 2,
        totalAll: 2,
      }),
    })
    await render()
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(`[data-testid="shell-destination-${collection}"]`)!
        .click(),
    )
    await act(async () => {
      for (const checkbox of host.querySelectorAll<HTMLInputElement>(
        '.ex-file-row input[type="checkbox"]',
      ))
        checkbox.click()
    })
    const chat = host.querySelector('[data-chat-paths]')!
    expect(JSON.parse(chat.getAttribute('data-chat-paths')!)).toEqual([external.path, sales.path])
    currentRoots = []
    await act(async () => rootsChanged())
    expect(JSON.parse(chat.getAttribute('data-chat-paths')!)).toEqual([external.path])
    expect(chat.getAttribute('data-chat-folder')).toBe('')
    expect(host.querySelector('.ex-selection-count')?.textContent).toContain('1 selected')
    const sourceRows = [...host.querySelectorAll<HTMLElement>('.ex-file-row')]
    expect(
      sourceRows
        .find((row) => row.dataset.path === sales.path)
        ?.querySelector<HTMLInputElement>('input')?.checked,
    ).toBe(false)
    expect(
      sourceRows
        .find((row) => row.dataset.path === external.path)
        ?.querySelector<HTMLInputElement>('input')?.checked,
    ).toBe(true)
  },
)
