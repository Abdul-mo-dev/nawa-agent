/** @vitest-environment jsdom */
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { activeSession, ShellNavigation } from '../src/renderer/src/navigation/ShellNavigation'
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
  chatActive: true,
  historyOpen: false,
  onToggleHistory: () => {},
  onOpenSettings: () => {},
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
  expect(workspace.querySelector('[data-icon="chat"]')).not.toBeNull()
  expect(workspace.querySelector('.nawa-icon')).toBeNull()
  expect(folders.getAttribute('aria-label')).toBe('Files')
  expect(folders.getAttribute('aria-expanded')).toBe('false')
  expect(box.querySelector('[data-testid="shell-destination-agent"]')).toBeNull()
  expect(box.querySelector('[data-testid="shell-destination-home"]')).toBeNull()
  expect(box.querySelector('[data-testid="shell-destination-search"]')).toBeNull()
  expect(box.querySelector('[aria-current="page"]')).toBeNull()
  await act(async () => folders.click())
  expect(open).toHaveBeenCalledWith('files')
  const activity = box.querySelector<HTMLButtonElement>('[data-testid="shell-activity"]')!
  expect(activity.getAttribute('aria-label')).toBe('Waiting for you')
  await act(async () => activity.click())
  expect(openActivity).toHaveBeenCalledOnce()
})
it('opens Settings independently of Files, rail history, and the current conversation', async () => {
  const showChat = vi.fn()
  const openSettings = vi.fn()
  function Navigation() {
    const [panel, setPanel] = useState<ShellPanel>(null)
    const [historyOpen, setHistoryOpen] = useState(false)
    return createElement(ShellNavigation, {
      panel,
      historyOpen,
      chatActive: true,
      onTogglePanel: (next) => setPanel((current) => toggleShellPanel(current, next)),
      onToggleHistory: () => setHistoryOpen((open) => !open),
      onOpenSettings: openSettings,
      onShowChat: () => {
        showChat()
      },
      onHelp: vi.fn(),
    })
  }
  await act(async () => root.render(createElement(Navigation)))
  const button = (name: string) =>
    box.querySelector<HTMLButtonElement>(`[data-testid="shell-destination-${name}"]`)!
  expect(box.querySelectorAll('[aria-controls="shell-section-panel"]')).toHaveLength(1)
  await act(async () => button('files').click())
  expect(button('files').getAttribute('aria-expanded')).toBe('true')
  expect(button('files').getAttribute('aria-controls')).toBe(SHELL_SECTION_PANEL_ID)
  await act(async () => button('settings').click())
  expect(openSettings).toHaveBeenCalledOnce()
  expect(button('files').getAttribute('aria-expanded')).toBe('true')
  expect(button('settings').hasAttribute('aria-expanded')).toBe(false)
  expect(button('settings').hasAttribute('aria-controls')).toBe(false)
  await act(async () => button('history').click())
  expect(button('history').getAttribute('aria-expanded')).toBe('true')
  expect(button('history').getAttribute('aria-haspopup')).toBe('dialog')
  expect(button('history').hasAttribute('aria-controls')).toBe(false)
  await act(async () => button('settings').click())
  expect(openSettings).toHaveBeenCalledTimes(2)
  expect(button('history').getAttribute('aria-expanded')).toBe('true')
  expect(button('files').getAttribute('aria-expanded')).toBe('true')
  await act(async () => button('history').click())
  expect(button('history').getAttribute('aria-expanded')).toBe('false')
  expect(button('files').getAttribute('aria-expanded')).toBe('true')
  await act(async () => button('files').click())
  expect(box.querySelectorAll('[aria-expanded="true"]')).toHaveLength(0)
  expect(showChat).not.toHaveBeenCalled()
  await act(async () =>
    box.querySelector<HTMLButtonElement>('[data-testid="shell-show-chat"]')!.click(),
  )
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
  ['ja', '会話履歴', 'チャット'],
  ['ar', 'سجل المحادثات', 'المحادثة'],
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
  localStorage.setItem('nawa.shell.destination.v1', 'files')
  expect(initialShellPanel()).toBe('files')
  rememberShellPanel('files')
  expect(initialShellPanel()).toBe('files')
  localStorage.setItem(SHELL_PANEL_KEY, 'settings')
  expect(initialShellPanel()).toBeNull()
  localStorage.setItem(SHELL_PANEL_KEY, 'history')
  expect(initialShellPanel()).toBeNull()
  localStorage.setItem(SHELL_PANEL_KEY, 'search')
  expect(initialShellPanel()).toBeNull()
  localStorage.setItem(SHELL_PANEL_KEY, 'home')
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
