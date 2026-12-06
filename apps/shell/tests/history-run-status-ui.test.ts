/** @vitest-environment jsdom */
import { act, createElement, Fragment } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentChatSummary } from '../src/shared/general-agent-api'
import { AgentHistoryPanel } from '../src/renderer/src/general-agent/AgentHistoryPanel'
import { HistoryPanel } from '../src/renderer/src/history/HistoryPanel'
import { LocaleProvider } from '../src/renderer/src/locale'

let host: HTMLDivElement
let anchor: HTMLButtonElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  localStorage.clear()
  host = document.createElement('div')
  anchor = document.createElement('button')
  document.body.append(host, anchor)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  anchor.remove()
  vi.unstubAllGlobals()
})

it.each([
  ['running', 'en', 'Response in progress'],
  ['waiting', 'en', 'Approval needed'],
  ['saving', 'en', 'Saving conversation'],
  ['save-failed', 'en', 'Save needs attention'],
  ['saving', 'ja', '会話を保存中'],
  ['save-failed', 'ar', 'يتطلب الحفظ الانتباه'],
] as const)(
  'shows %s consistently in standalone and unified history (%s)',
  async (runState, lang, expected) => {
    const session: AgentChatSummary = {
      id: 'agent-history-status',
      title: 'Result',
      cwd: 'C:\\Work',
      updatedAt: 1,
      modelId: '',
      runState,
    }
    vi.stubGlobal('nawaGeneralAgent', {
      query: async () => ({ conversations: [session], total: 1 }),
      listFolders: async () => [],
      onChanged: () => () => {},
    })
    vi.stubGlobal('nawaHistory', {
      list: async () => ({ conversations: [], total: 0 }),
      listFolders: async () => [],
    })
    vi.stubGlobal('nawaWorkspaceRuns', {
      list: async () => [],
      onChanged: () => () => {},
    })
    const onClose = vi.fn()
    const noop = async () => {}
    await act(async () =>
      root.render(
        createElement(LocaleProvider, {
          initial: lang,
          children: createElement(
            Fragment,
            null,
            createElement(AgentHistoryPanel, {
              sessions: [session],
              currentId: session.id,
              anchorRef: { current: anchor },
              onOpen: vi.fn(),
              onClose,
            }),
            createElement(HistoryPanel, {
              folder: null,
              currentId: '',
              currentAgentId: session.id,
              version: 0,
              anchorRef: { current: anchor },
              onOpen: noop,
              onOpenAgent: vi.fn(),
              onRename: noop,
              onDelete: noop,
              onArchive: noop,
              onRestore: noop,
              onPurge: noop,
              onClose,
            }),
          ),
        }),
      ),
    )
    await act(async () => new Promise((resolve) => setTimeout(resolve, 25)))
    const rows = [...document.querySelectorAll(`[data-conversation-id="${session.id}"]`)]
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row.textContent).toContain(expected)
  },
)
