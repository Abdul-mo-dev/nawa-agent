/** @vitest-environment jsdom */
import { act, createElement, StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GeneralAgentChat } from '../src/renderer/src/general-agent/GeneralAgentChat'
import type { AgentChat, GeneralAgentApi } from '../src/shared/general-agent-api'

const sessionsChanged = vi.fn()
let host: HTMLDivElement, root: ReturnType<typeof createRoot>
let record: AgentChat, api: GeneralAgentApi, notify: (id: string) => void

function Panel() {
  const [visible, setVisible] = useState(false)
  return createElement(
    'main',
    {},
    createElement(
      'button',
      { type: 'button', onClick: () => setVisible(!visible) },
      visible ? 'Files' : 'General agent',
    ),
    createElement(
      'div',
      { hidden: !visible },
      createElement(GeneralAgentChat, { visible, onSessionsChange: sessionsChanged }),
    ),
  )
}
const select = async (label: string, value: string) => {
  await act(async () => {
    const input = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!
    input.value = value
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
const button = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.getAttribute('aria-label') === label || item.textContent === label,
  )!
const type = async (value: string) => {
  await act(async () => {
    const input = host.querySelector('textarea')!
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  record = {
    id: 'session',
    title: 'New chat',
    cwd: '/tasks',
    modelId: '',
    updatedAt: 1,
    running: false,
    entries: [],
    approvals: [],
  }
  api = {
    showMcpConfig: vi.fn(),
    checkMcpConfig: vi.fn(),
    list: vi.fn(async () => []),
    getHistory: vi.fn(async () => ({ entries: [] })),
    getToolDetails: vi.fn(async () => ({ input: '{"path":"hello.ts"}', output: 'tool result' })),
    create: vi.fn(async () => structuredClone(record)),
    get: vi.fn(async () => structuredClone(record)),
    pickFolder: vi.fn(async () => {
      record.cwd = '/project'
      return structuredClone(record)
    }),
    send: vi.fn(async (_id, text, modelId) => {
      record = {
        ...record,
        modelId: modelId || '',
        running: true,
        title: text,
        entries: [{ id: 'user', role: 'user', text }],
        approvals: [
          { id: 'approval', tool: 'bash', details: JSON.stringify({ command: 'node --version' }) },
        ],
      }
      notify(record.id)
    }),
    decide: vi.fn(async () => {
      record.approvals = []
      notify(record.id)
    }),
    stop: vi.fn(async () => {
      record.running = false
      notify(record.id)
    }),
    onChanged: (callback) => {
      notify = callback
      return () => {
        notify = () => {}
      }
    },
  }
  const progress = async () => ({ running: false })
  const onChanged = () => () => {}
  Object.assign(window, {
    nawaGeneralAgent: api,
    nawaRag: { progress, onChanged },
    nawaAnalytics: { progress, onChanged },
    aiOffice: {
      getAiSettings: async () => ({
        chatModels: [
          { id: 'local', name: 'Local API', provider: 'custom', config: { model: 'agent-model' } },
        ],
      }),
    },
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(StrictMode, {}, createElement(Panel))))
  await act(async () => {
    button('General agent').click()
  })
  expect(host.querySelector('select[aria-label="Chat model"] option[value="local"]')).not.toBeNull()
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it('sends a task without a folder, reviews the exact command and stops after a mode switch', async () => {
  expect(api.create).not.toHaveBeenCalled()
  await select('Chat model', 'local')
  await type('Report my Node version')
  // Consecutive input events can arrive before the first state update disables Send.
  await act(async () => {
    const send = button('Send message')
    send.click()
    send.click()
  })
  expect(api.send).toHaveBeenCalledTimes(1)
  expect(api.create).toHaveBeenCalledOnce()
  expect(api.send).toHaveBeenCalledWith('session', 'Report my Node version', 'local')
  expect(host.querySelector('.pi-approval pre')?.textContent).toContain('node --version')
  expect(api.decide).not.toHaveBeenCalled()
  await act(async () => button('Files').click())
  expect(host.querySelector('.pi-chat')?.closest('[hidden]')).not.toBeNull()
  expect(api.stop).not.toHaveBeenCalled()
  await act(async () => button('General agent').click())
  await act(async () => button('Deny').click())
  expect(api.decide).toHaveBeenCalledWith('session', 'approval', false)
  expect(host.querySelector('.pi-approval')).toBeNull()
  await act(async () => button('Stop task').click())
  expect(api.stop).toHaveBeenCalledWith('session')
  expect(host.querySelector('.pi-status')).toBeNull()
})

it('preserves a failed draft and reopens a saved chat with its working directory', async () => {
  await act(async () => button('Choose working folder').click())
  expect(api.pickFolder).toHaveBeenCalledWith('session')
  expect(host.querySelector('.pi-folder-row bdi')?.textContent).toBe('/project')
  await type('Run tests')
  vi.mocked(api.send).mockRejectedValueOnce(new Error('No model configured'))
  await act(async () => button('Send message').click())
  expect(host.querySelector('[role=alert]')?.textContent).toContain('No model configured')
  expect(host.querySelector('textarea')?.value).toBe('Run tests')
  await act(async () => button('New agent chat').click())
  expect(host.querySelector('textarea')?.value).toBe('')
  await select('Agent conversations', 'session')
  expect(host.querySelector('textarea')?.value).toBe('Run tests')
  expect(host.querySelector('.pi-folder-row bdi')?.textContent).toBe('/project')
})

it('keeps a newly selected conversation when a previous refresh finishes late', async () => {
  await act(async () => button('Choose working folder').click())
  let finish!: (snapshot: AgentChat) => void
  vi.mocked(api.get).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  await act(async () => notify(record.id))
  await act(async () => button('New agent chat').click())
  await act(async () =>
    finish({ ...record, entries: [{ id: 'old', role: 'assistant', text: 'Old answer' }] }),
  )
  expect(host.querySelector('.pi-chat')?.textContent).not.toContain('Old answer')
  expect(host.querySelector('.pi-history')?.textContent).toContain('New agent chat')
  expect(host.querySelector('.pi-folder-row bdi')?.textContent).toBe('New folder for this chat')
})

it('shows one collapsed activity with the recorded folder and loads step details only when opened', async () => {
  await act(async () => button('Choose working folder').click())
  record.entries = [
    {
      id: 'request',
      role: 'user',
      text: 'Inspect',
      activity: { status: 'completed', startedAt: 10, finishedAt: 21, cwd: '/previous-folder' },
    },
    {
      id: 'tool',
      role: 'tool',
      tool: 'read',
      text: '',
      activity: { status: 'completed', startedAt: 12, finishedAt: 20, decision: 'approved' },
    },
    { id: 'reply', role: 'assistant', text: 'Done.' },
    { id: 'plain', role: 'user', text: 'Hello' },
    { id: 'answer', role: 'assistant', text: 'Hello!' },
  ]
  await act(async () => notify(record.id))
  const groups = host.querySelectorAll('.directory-activity-toggle')
  expect(groups.length).toBe(1)
  expect(groups[0].getAttribute('aria-expanded')).toBe('false')
  await act(async () => (groups[0] as HTMLButtonElement).click())
  expect(host.querySelector('.directory-activity-context')?.textContent).toContain(
    '/previous-folder',
  )
  expect(host.querySelector('.directory-activity-context')?.textContent).not.toContain(
    'selected files',
  )
  expect(host.querySelector('.directory-step.is-completed .directory-step-mark')?.textContent).toBe(
    '✓',
  )
  expect(api.getToolDetails).not.toHaveBeenCalled()
  const detail = host.querySelector<HTMLDetailsElement>('.directory-step-body > details')!
  await act(async () => {
    detail.open = true
    detail.dispatchEvent(new Event('toggle'))
  })
  expect(api.getToolDetails).toHaveBeenCalledWith('session', 'tool')
  expect(detail.textContent).toContain('tool result')
})

it('loads an older page, merges the split turn and keeps unknown timings out of the UI', async () => {
  await act(async () => button('Choose working folder').click())
  record.before = 'older'
  record.entries = [
    {
      id: 'tool',
      role: 'tool',
      tool: 'edit',
      text: '',
      activity: { status: 'cancelled', decision: 'denied' },
    },
    { id: 'a', role: 'assistant', text: 'Declined.' },
  ]
  vi.mocked(api.getHistory).mockResolvedValue({
    entries: [{ id: 'u', role: 'user', text: 'Old question' }],
  })
  await act(async () => notify(record.id))
  await act(async () => button('Show earlier activity').click())
  expect(api.getHistory).toHaveBeenCalledWith('session', 'older')
  expect(host.querySelector('.pi-chat')?.textContent).toContain('Old question')
  await act(async () => notify(record.id))
  expect(host.querySelectorAll('.directory-activity-toggle')).toHaveLength(1)
  await act(async () =>
    host.querySelector<HTMLButtonElement>('.directory-activity-toggle')!.click(),
  )
  expect(host.querySelector('.directory-step-state')?.textContent).toBe('Denied')
  expect(host.querySelector('.directory-activity time, .directory-step-time')).toBeNull()
  expect(host.querySelector('.directory-activity-context')?.textContent).not.toContain('/project')
})

it('links a proposed edit of an open document back to that specific editor without granting it', async () => {
  const activate = vi.fn(async () => {})
  const previous = window.aiOfficeTabs
  Object.assign(window, {
    aiOfficeTabs: {
      list: async () => [
        { kind: 'docs', filePath: '/project/Report.docx', title: 'Report.docx', id: 'doc' },
      ],
      onChanged: () => () => {},
      activate,
    },
  })
  try {
    await act(async () => button('Choose working folder').click())
    record.running = true
    record.approvals = [
      { id: 'review', tool: 'edit', details: JSON.stringify({ path: './Report.docx' }) },
    ]
    await act(async () => notify(record.id))
    expect(host.querySelector('.pi-approval')?.textContent).toContain('File Chat')
    await act(async () => button('Open document · Report.docx').click())
    expect(activate).toHaveBeenCalledWith('doc')
    expect(api.decide).not.toHaveBeenCalled()
  } finally {
    Object.assign(window, { aiOfficeTabs: previous })
  }
})

it('publishes an offscreen waiting session without fetching its transcript or reopening the agent', async () => {
  await act(async () => button('Choose working folder').click())
  await act(async () => button('Files').click())
  const waiting = {
    id: 'other-session',
    title: 'Compile project',
    cwd: '/repo',
    modelId: 'local',
    updatedAt: 20,
    runState: 'waiting' as const,
  }
  vi.mocked(api.list).mockResolvedValue([waiting])
  vi.mocked(api.get).mockClear()
  await act(async () => notify(waiting.id))
  expect(sessionsChanged).toHaveBeenLastCalledWith([waiting])
  expect(api.get).not.toHaveBeenCalled()
  expect(host.querySelector('.pi-chat')?.closest('[hidden]')).not.toBeNull()
  expect(api.decide).not.toHaveBeenCalled()
})
