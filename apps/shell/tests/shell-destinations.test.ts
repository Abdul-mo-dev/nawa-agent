/** @vitest-environment jsdom */
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LAST_LOCATION_KEY } from '../src/renderer/src/explorer/model'
import { HomeScreen } from '../src/renderer/src/navigation/HomeScreen'
import {
  activeSession,
  initialDestination,
  rememberDestination,
  ShellNavigation,
} from '../src/renderer/src/navigation/ShellNavigation'
import type { AgentChatSummary } from '../src/shared/general-agent-api'
import { LocaleProvider } from '../src/renderer/src/locale'
import {
  initialShellPanel,
  rememberShellPanel,
  SHELL_PANEL_KEY,
  SHELL_SECTION_PANEL_ID,
  toggleShellPanel,
  type ShellPanel,
} from '../src/renderer/src/navigation/shell-panel-state'

const session = (id: string, runState?: AgentChatSummary['runState']): AgentChatSummary => ({
  id,
  title: id,
  cwd: '/work/' + id,
  modelId: 'local',
  updatedAt: 1,
  runState,
})
const navigationDefaults = {
  chatMode: 'workspace' as const,
  historyOpen: false,
  onShowAgent: () => {},
  onToggleHistory: () => {},
}
let box: HTMLDivElement, root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  box = document.createElement('div')
  document.body.append(box)
  root = createRoot(box)
})
afterEach(async () => {
  await act(async () => root.unmount())
  box.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
it('restores desktop destinations and the existing Explorer folder preference where supported', () => {
  expect(initialDestination()).toBe('home')
  localStorage.setItem(LAST_LOCATION_KEY, JSON.stringify({ kind: 'folder', path: '/work' }))
  expect(initialDestination()).toBe('files')
  rememberDestination('search')
  expect(initialDestination()).toBe('search')
  rememberDestination('agent')
  vi.stubGlobal('nawaGeneralAgent', undefined)
  expect(initialDestination()).toBe('files')
  vi.stubGlobal('nawaGeneralAgent', {})
  expect(initialDestination()).toBe('files')
})
it('shows an actionable waiting state in the permanent navigation while an editor is active', async () => {
  vi.stubGlobal('nawaGeneralAgent', {})
  const run = activeSession([session('active', 'running'), session('decision', 'waiting')])
  expect(run?.id).toBe('decision')
  const open = vi.fn()
  const openActivity = vi.fn()
  await act(async () =>
    root.render(
      createElement(ShellNavigation, {
        ...navigationDefaults,
        activity: run,
        panel: null,
        onTogglePanel: open,
        onShowChat: vi.fn(),
        onHelp: vi.fn(),
        onOpenActivity: openActivity,
      }),
    ),
  )
  const folders = box.querySelector<HTMLButtonElement>('[data-testid="shell-destination-files"]')!
  const workspace = box.querySelector<HTMLButtonElement>('[data-testid="shell-show-chat"]')!
  expect(workspace.querySelector('[data-icon="files"]')).not.toBeNull()
  expect(workspace.querySelector('.nawa-icon')).toBeNull()
  expect(folders.getAttribute('aria-label')).toBe('Files')
  expect(folders.getAttribute('aria-expanded')).toBe('false')
  expect(
    box.querySelector('[data-testid="shell-destination-agent"]')?.getAttribute('aria-label'),
  ).toBe('Agent chat')
  expect(box.querySelector('[data-testid="shell-destination-search"]')).toBeNull()
  expect(box.querySelector('[aria-current="page"]')).toBeNull()
  await act(async () => folders.click())
  expect(open).toHaveBeenCalledWith('files')
  const activity = box.querySelector<HTMLButtonElement>('[data-testid="shell-activity"]')!
  expect(activity.getAttribute('aria-label')).toBe('Waiting for you')
  await act(async () => activity.click())
  expect(openActivity).toHaveBeenCalledOnce()
})
it('keeps section state independent of the rail history popup and chat shortcuts', async () => {
  const showChat = vi.fn(),
    showAgent = vi.fn()
  function Navigation() {
    const [panel, setPanel] = useState<ShellPanel>(null)
    const [historyOpen, setHistoryOpen] = useState(false)
    const [chatMode, setChatMode] = useState<'workspace' | 'agent'>('workspace')
    return createElement(ShellNavigation, {
      panel,
      historyOpen,
      chatMode,
      onTogglePanel: (next) => setPanel((current) => toggleShellPanel(current, next)),
      onToggleHistory: () => setHistoryOpen((open) => !open),
      onShowAgent: () => {
        setChatMode('agent')
        showAgent()
      },
      onShowChat: () => {
        setChatMode('workspace')
        showChat()
      },
      onHelp: vi.fn(),
    })
  }
  await act(async () => root.render(createElement(Navigation)))
  const button = (name: string) =>
    box.querySelector<HTMLButtonElement>(`[data-testid="shell-destination-${name}"]`)!
  expect(box.querySelectorAll('[aria-controls="shell-section-panel"]')).toHaveLength(3)
  for (const name of ['files', 'home', 'settings']) {
    await act(async () => button(name).click())
    expect(
      box.querySelectorAll('[aria-controls="shell-section-panel"][aria-expanded="true"]'),
    ).toHaveLength(1)
    expect(button(name).getAttribute('aria-expanded')).toBe('true')
    expect(button(name).getAttribute('aria-controls')).toBe(SHELL_SECTION_PANEL_ID)
  }
  await act(async () => button('history').click())
  expect(button('history').getAttribute('aria-expanded')).toBe('true')
  expect(button('history').getAttribute('aria-haspopup')).toBe('dialog')
  expect(button('history').hasAttribute('aria-controls')).toBe(false)
  expect(button('settings').getAttribute('aria-expanded')).toBe('true')
  await act(async () => button('history').click())
  expect(button('history').getAttribute('aria-expanded')).toBe('false')
  expect(button('settings').getAttribute('aria-expanded')).toBe('true')
  await act(async () => button('settings').click())
  expect(box.querySelectorAll('[aria-expanded="true"]')).toHaveLength(0)
  await act(async () => button('agent').click())
  expect(button('agent').getAttribute('aria-pressed')).toBe('true')
  expect(showAgent).toHaveBeenCalledOnce()
  expect(showChat).not.toHaveBeenCalled()
  await act(async () =>
    box.querySelector<HTMLButtonElement>('[data-testid="shell-show-chat"]')!.click(),
  )
  expect(button('agent').getAttribute('aria-pressed')).toBe('false')
  expect(showChat).toHaveBeenCalledOnce()
})
it('moves keyboard focus in the icon rail without activating a section', async () => {
  const open = vi.fn()
  await act(async () =>
    root.render(
      createElement(ShellNavigation, {
        ...navigationDefaults,
        panel: null,
        onTogglePanel: open,
        onShowChat: vi.fn(),
        onHelp: vi.fn(),
      }),
    ),
  )
  const buttons = [...box.querySelectorAll<HTMLButtonElement>('[data-rail-control]')]
  buttons[0].focus()
  const press = (key: string) =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    )
  await act(async () => {
    press('ArrowDown')
  })
  expect(document.activeElement).toBe(buttons[1])
  await act(async () => {
    press('End')
  })
  expect(document.activeElement).toBe(buttons.at(-1))
  await act(async () => {
    press('ArrowDown')
  })
  expect(document.activeElement).toBe(buttons[0])
  await act(async () => {
    press('ArrowUp')
  })
  expect(document.activeElement).toBe(buttons.at(-1))
  await act(async () => {
    press('Home')
  })
  expect(document.activeElement).toBe(buttons[0])
  expect(open).not.toHaveBeenCalled()
})
it.each([
  ['ja', '会話履歴', 'ワークスペース'],
  ['ar', 'سجل المحادثات', 'محادثة مساحة العمل'],
] as const)('labels the icon-only rail accessibly in %s', async (initial, history, chat) => {
  await act(async () =>
    root.render(
      createElement(LocaleProvider, {
        initial,
        children: createElement(ShellNavigation, {
          ...navigationDefaults,
          panel: null,
          onTogglePanel: vi.fn(),
          onShowChat: vi.fn(),
          onHelp: vi.fn(),
        }),
      }),
    ),
  )
  expect(
    box.querySelector('[data-testid="shell-destination-history"]')?.getAttribute('aria-label'),
  ).toBe(history)
  expect(box.querySelector('[data-testid="shell-show-chat"]')?.getAttribute('aria-label')).toBe(
    chat,
  )
})
it('restores the adjacent section and honors an explicitly closed panel over legacy settings', () => {
  expect(initialShellPanel()).toBeNull()
  rememberDestination('files')
  expect(initialShellPanel()).toBe('files')
  rememberShellPanel('settings')
  expect(initialShellPanel()).toBe('settings')
  localStorage.setItem(SHELL_PANEL_KEY, 'history')
  expect(initialShellPanel()).toBeNull()
  localStorage.setItem(SHELL_PANEL_KEY, 'search')
  expect(initialShellPanel()).toBeNull()
  rememberShellPanel(null)
  expect(initialShellPanel()).toBeNull()
  localStorage.setItem(SHELL_PANEL_KEY, 'invalid')
  expect(initialShellPanel()).toBeNull()
})
it('keeps navigation available when preference storage throws', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('Storage blocked')
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('Storage blocked')
  })
  expect(initialShellPanel()).toBeNull()
  expect(() => rememberShellPanel('files')).not.toThrow()
})
it('opens a saved Pi session, a new draft, or a recent document from Home using their distinct owners', async () => {
  const entry = {
    name: 'Brief.md',
    path: '/work/Brief.md',
    ext: 'md',
    mtimeMs: 1,
    sizeBytes: 5,
    starred: false,
  }
  vi.stubGlobal('aiOffice', {
    recents: async () => ({ entries: [entry] }),
    starred: async () => ({ entries: [] }),
  })
  const send = vi.fn()
  vi.stubGlobal('nawaGeneralAgent', { send })
  const openAgent = vi.fn(),
    openFile = vi.fn()
  await act(async () =>
    root.render(
      createElement(HomeScreen, {
        sessions: [session('resumed', 'waiting')],
        revision: 1,
        busy: false,
        onFolder: vi.fn(),
        onNewDocument: vi.fn(),
        onBrowse: vi.fn(),
        onFile: openFile,
        onAgent: openAgent,
        onFiles: vi.fn(),
      }),
    ),
  )
  await act(async () =>
    box.querySelector<HTMLButtonElement>('button[title="/work/resumed"]')!.click(),
  )
  expect(openAgent).toHaveBeenLastCalledWith('resumed')
  await act(async () =>
    box.querySelector<HTMLButtonElement>('[data-testid="home-new-agent"]')!.click(),
  )
  expect(openAgent).toHaveBeenLastCalledWith(null)
  await act(async () =>
    box.querySelector<HTMLButtonElement>('button[title="/work/Brief.md"]')!.click(),
  )
  expect(openFile).toHaveBeenCalledWith(entry.path)
  expect(send).not.toHaveBeenCalled()
})
