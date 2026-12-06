/** @vitest-environment jsdom */
import { act, createElement } from 'react'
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

const session = (id: string, runState?: AgentChatSummary['runState']): AgentChatSummary => ({
  id,
  title: id,
  cwd: '/work/' + id,
  modelId: 'local',
  updatedAt: 1,
  runState,
})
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
        activity: run,
        collapsed: true,
        onOpen: open,
        onToggleNavigation: vi.fn(),
        onSettings: vi.fn(),
        onHelp: vi.fn(),
        onOpenActivity: openActivity,
      }),
    ),
  )
  const folders = box.querySelector<HTMLButtonElement>('[data-testid="shell-destination-files"]')!
  expect(folders.getAttribute('aria-label')).toContain('Files')
  expect(folders.getAttribute('aria-label')).toContain('Waiting for you')
  expect(box.querySelector('[data-testid="shell-destination-agent"]')).toBeNull()
  expect(box.querySelector('[aria-current="page"]')).toBeNull()
  await act(async () => folders.click())
  expect(open).toHaveBeenCalledWith('files')
  await act(async () => box.querySelector<HTMLButtonElement>('.ex-run-state')!.click())
  expect(openActivity).toHaveBeenCalledOnce()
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
