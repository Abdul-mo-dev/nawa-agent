// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HomeDashboard } from '../src/renderer/src/explorer/HomeDashboard'
import { LocaleProvider } from '../src/renderer/src/locale'

let host: HTMLDivElement, root: Root
const openFile = vi.fn()
const openRecent = vi.fn()
const openWorkspace = vi.fn(),
  openAgent = vi.fn()
const workspace = {
  id: 'workspace',
  title: 'Workspace notes',
  folder: null,
  folderName: '',
  createdAt: 1,
  updatedAt: 2,
  messageCount: 1,
  modelId: '',
}
const file = { ...workspace, id: 'file', chatKind: 'file', title: 'File discussion', updatedAt: 4 }
const agent = { id: 'agent', title: 'General research', cwd: '', modelId: '', updatedAt: 3 }
let list: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('aiOffice', {})
  list = vi.fn(async () => ({ conversations: [file, workspace], total: 2 }))
  vi.stubGlobal('nawaHistory', { list })
  vi.stubGlobal('nawaGeneralAgent', {
    query: vi.fn(async () => ({ conversations: [agent], total: 1 })),
    onChanged: () => () => {},
  })
  openWorkspace.mockClear()
  openAgent.mockClear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})
async function render() {
  await act(async () =>
    root.render(
      createElement(
        LocaleProvider,
        { initial: 'en' },
        createElement(HomeDashboard, {
          active: true,
          revision: 0,
          onOpenFile: openFile,
          onRecent: openRecent,
          onBrowse: vi.fn(),
          onAddFolder: vi.fn(),
          newChatOpen: false,
          onNewChat: vi.fn(),
          onOpenWorkspace: openWorkspace,
          onOpenAgent: openAgent,
        }),
      ),
    ),
  )
}

it('opens a recent file directly and offers the full Recent view', async () => {
  vi.stubGlobal('aiOffice', {
    recents: async () => ({ entries: [{ path: '/notes.md', name: 'notes.md', ext: 'md' }] }),
  })
  await render()
  const button = host.querySelector<HTMLButtonElement>('.ex-home-chat[title="/notes.md"]')!
  await act(async () => button.click())
  expect(openFile).toHaveBeenCalledWith('/notes.md')
  await act(async () =>
    host.querySelector<HTMLButtonElement>('.ex-home-recent-chats header button')!.click(),
  )
  expect(openRecent).toHaveBeenCalledOnce()
})

it('merges recent conversations by recency and opens their existing sessions', async () => {
  await render()
  const rows = [...host.querySelectorAll<HTMLButtonElement>('.ex-home-chat')]
  expect(rows.map((row) => row.querySelector('strong')!.textContent)).toEqual([
    'File discussion',
    'General research',
    'Workspace notes',
  ])
  await act(async () => rows[0].click())
  expect(openWorkspace).toHaveBeenCalledWith('file')
  await act(async () => rows[1].click())
  expect(openAgent).toHaveBeenCalledWith('agent')
  await act(async () => rows[2].click())
  expect(openWorkspace).toHaveBeenCalledWith('workspace')
  expect(list).toHaveBeenCalledWith({ view: 'active', offset: 0 })
  expect(window.nawaGeneralAgent.query).toHaveBeenCalledWith({ view: 'active', limit: 6 })
})

it('keeps available conversations accessible when one feed fails and retries the failed load', async () => {
  list.mockRejectedValueOnce(new Error('History unavailable'))
  await render()
  expect(host.querySelector('[role="alert"]')).not.toBeNull()
  expect(host.querySelector('.ex-home-chat strong')!.textContent).toBe('General research')
  await act(async () =>
    host.querySelector<HTMLButtonElement>('.ex-home-history-error button')!.click(),
  )
  expect(host.querySelector('[role="alert"]')).toBeNull()
  expect(host.querySelectorAll('.ex-home-chat')).toHaveLength(3)
})
