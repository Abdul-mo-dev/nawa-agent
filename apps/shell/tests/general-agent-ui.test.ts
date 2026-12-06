/** @vitest-environment jsdom */
import { act, createElement, StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDraftApi } from './helpers/draft-api'
import { GeneralAgentChat } from '../src/renderer/src/general-agent/GeneralAgentChat'
import { ChatModeContext } from '../src/renderer/src/explorer/chat-mode'
import type { AgentChat, GeneralAgentApi } from '../src/shared/general-agent-api'

const sessionsChanged = vi.fn()
const modeChanged = vi.fn()
const defaultTaskOptions = {
  reasoning: 'default',
  projectInstructions: true,
  approvalMode: 'ask',
  skillIds: [],
}
let host: HTMLDivElement, root: ReturnType<typeof createRoot>
let record: AgentChat, api: GeneralAgentApi, notify: (id: string) => void

function Panel({
  workspaceFolder,
  request,
}: {
  workspaceFolder?: string | null
  request?: { key: number; id: string | null }
}) {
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
      createElement(GeneralAgentChat, {
        visible,
        workspaceFolder,
        request,
        onSessionsChange: sessionsChanged,
      }),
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
const renderPanel = async (
  workspaceFolder?: string | null,
  request?: { key: number; id: string | null },
) =>
  act(async () =>
    root.render(
      createElement(
        ChatModeContext.Provider,
        { value: { mode: 'agent', onChange: modeChanged } },
        createElement(StrictMode, {}, createElement(Panel, { workspaceFolder, request })),
      ),
    ),
  )
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  delete window.nawaChatSkills
  modeChanged.mockClear()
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
    query: vi.fn(async () => ({ conversations: [], total: 0 })),
    listFolders: vi.fn(async () => []),
    rename: vi.fn(async () => {}),
    archive: vi.fn(async () => {}),
    delete: vi.fn(async () => {}),
    restore: vi.fn(async () => {}),
    purge: vi.fn(async () => {}),
    export: vi.fn(async () => ({ chat: record, entries: record.entries })),
    retrySave: vi.fn(async () => {
      delete record.saveError
      notify(record.id)
    }),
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
    setWorkspaceFolder: vi.fn(async (_id, folder) => {
      record.cwd = folder ?? '/tasks'
      return structuredClone(record)
    }),
    send: vi.fn(async (_id, text, modelId, resources) => {
      record = {
        ...record,
        modelId: modelId || '',
        cwd: resources && 'opened' in resources ? (resources.opened ?? '/tasks') : record.cwd,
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
    nawaHistory: createDraftApi(),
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
  await renderPanel()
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
  expect(api.send).toHaveBeenCalledWith(
    'session',
    'Report my Node version',
    'local',
    undefined,
    defaultTaskOptions,
  )
  expect(api.setWorkspaceFolder).not.toHaveBeenCalled()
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
  await act(async () => button('Conversation history').click())
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>(
        '.nawa-agent-history-panel [data-conversation-id="session"]',
      )!
      .click(),
  )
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
  expect(host.querySelector('.ws-chat-empty h2')?.textContent).toBe('Ask Nawa')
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

it('shows captured task configuration for a plain answer without replacing it with current settings', async () => {
  await act(async () => button('Choose working folder').click())
  record.entries = [
    {
      id: 'request',
      role: 'user',
      text: 'Explain the plan',
      activity: {
        status: 'completed',
        startedAt: 10,
        finishedAt: 21,
        cwd: '/legacy-folder',
        context: {
          version: 1,
          taskId: 'task',
          capturedAt: 10,
          cwd: '/recorded-project',
          model: { profileId: 'previous-model', id: 'recorded-model', name: 'Recorded model' },
          reasoning: { requested: 'high', effective: 'high', protocol: 'openai-effort' },
          skills: [{ id: 'research', name: 'Research skill', sha256: 'a'.repeat(64) }],
          instructions: [
            {
              id: 'instructions',
              name: 'AGENTS.md',
              path: '/recorded-project/AGENTS.md',
              scope: '/recorded-project',
              sha256: 'b'.repeat(64),
            },
          ],
          connections: ['browser'],
          projectInstructions: true,
          approvalMode: 'scoped-read',
        },
      },
    },
    { id: 'reply', role: 'assistant', text: 'A direct answer.' },
  ]
  await act(async () => notify(record.id))
  const toggle = host.querySelector<HTMLButtonElement>('.directory-activity-toggle')!
  expect(toggle.textContent).toContain('Task details')
  expect(host.querySelector('.agent-task-context')).toBeNull()
  await act(async () => toggle.click())
  const context = host.querySelector('.agent-task-context')!
  expect(context.textContent).toContain('Recorded model')
  expect(context.textContent).toContain('/recorded-project')
  expect(context.textContent).toContain('Research skill')
  expect(context.textContent).toContain('browser')
  expect(context.textContent).not.toContain('/legacy-folder')
  expect(api.getToolDetails).not.toHaveBeenCalled()
})

it('captures task options and retains attached skills until the backend accepts the task', async () => {
  window.nawaChatSkills = {
    available: async () => true,
    list: async () => [
      {
        id: 'research',
        name: 'Research',
        description: 'Read and compare sources',
        relevant: false,
      },
    ],
    import: async () => null,
    remove: async () => {},
    resolve: vi.fn(async () => []),
  }
  await act(async () => root.unmount())
  root = createRoot(host)
  await renderPanel()
  await act(async () => button('General agent').click())
  await select('Chat model', 'local')
  await act(async () => button('Skills').click())
  await act(async () =>
    host.querySelector<HTMLButtonElement>('.chat-skills-row [role="checkbox"]')!.click(),
  )
  await act(async () => button('Skills').click())
  await act(async () => button('Task settings').click())
  await select('Tool approvals', 'scoped-read')
  await act(async () => host.querySelector<HTMLInputElement>('.agent-task-checkbox input')!.click())
  await act(async () => button('Task settings').click())
  await type('Research this topic without a workspace')
  vi.mocked(api.send).mockRejectedValueOnce(new Error('Model temporarily unavailable'))
  await act(async () => button('Send message').click())
  expect(host.querySelector('.chat-skill-chips')?.textContent).toContain('research')
  expect(api.send).toHaveBeenLastCalledWith(
    'session',
    'Research this topic without a workspace',
    'local',
    undefined,
    {
      reasoning: 'default',
      projectInstructions: false,
      approvalMode: 'scoped-read',
      skillIds: ['research'],
    },
  )
  let accept!: () => void
  vi.mocked(api.send).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        accept = resolve
      }),
  )
  await act(async () => button('Send message').click())
  expect(host.querySelector('.chat-skill-chips')?.textContent).toContain('research')
  await act(async () => accept())
  expect(host.querySelector('.chat-skill-chips')).toBeNull()
  expect(window.nawaChatSkills.resolve).not.toHaveBeenCalled()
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

it('uses the opened workspace on the next task and leaves an active run in its original folder', async () => {
  await renderPanel('/workspace')
  expect(api.create).not.toHaveBeenCalled()
  expect(api.setWorkspaceFolder).not.toHaveBeenCalled()
  expect(button('Choose working folder')).toBeUndefined()
  await select('Chat model', 'local')
  await type('Inspect the opened folder')
  await act(async () => button('Send message').click())
  expect(api.setWorkspaceFolder).not.toHaveBeenCalled()
  expect(api.send).toHaveBeenCalledWith(
    'session',
    'Inspect the opened folder',
    'local',
    {
      opened: '/workspace',
      files: [],
      directories: [],
    },
    defaultTaskOptions,
  )
  expect(record.cwd).toBe('/workspace')

  await renderPanel('/workspace/Archive')
  expect(api.setWorkspaceFolder).not.toHaveBeenCalled()
  expect(record.cwd).toBe('/workspace')
  expect(host.querySelector('.pi-approval-folder')?.textContent).toContain('/workspace')
  expect(host.querySelector('.pi-approval-folder')?.textContent).not.toContain('Archive')
  await act(async () => button('Files').click())
  expect(api.stop).not.toHaveBeenCalled()
  await act(async () => button('General agent').click())
  await act(async () => button('Stop task').click())
  await type('Now inspect Archive')
  await act(async () => button('Send message').click())
  expect(api.send).toHaveBeenLastCalledWith(
    'session',
    'Now inspect Archive',
    'local',
    {
      opened: '/workspace/Archive',
      files: [],
      directories: [],
    },
    defaultTaskOptions,
  )
  expect(record.cwd).toBe('/workspace/Archive')
  expect(api.pickFolder).not.toHaveBeenCalled()
})

it('restores the private task directory when the shared folder panel is cleared', async () => {
  await act(async () => button('Choose working folder').click())
  expect(record.cwd).toBe('/project')
  await renderPanel(null)
  expect(api.setWorkspaceFolder).not.toHaveBeenCalled()
  await type('Run a general task without a workspace')
  await act(async () => button('Send message').click())
  expect(api.setWorkspaceFolder).not.toHaveBeenCalled()
  expect(api.send).toHaveBeenCalledWith(
    'session',
    'Run a general task without a workspace',
    expect.any(String),
    { opened: null, files: [], directories: [] },
    defaultTaskOptions,
  )
  expect(record.cwd).toBe('/tasks')
  expect(api.send).toHaveBeenCalledOnce()
})

it('keeps the draft and prevents execution when the opened folder cannot be applied', async () => {
  await renderPanel('/unavailable')
  vi.mocked(api.send).mockRejectedValueOnce(new Error('Workspace is unavailable'))
  await type('Create a summary in this workspace')
  await act(async () => button('Send message').click())
  expect(api.send).toHaveBeenCalledOnce()
  expect(record.running).toBe(false)
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Workspace is unavailable')
  expect(host.querySelector('textarea')?.value).toBe('Create a summary in this workspace')
  await act(async () => button('Files').click())
  await act(async () => button('General agent').click())
  expect(host.querySelector('textarea')?.value).toBe('Create a summary in this workspace')
})

it('selects chat mode inside the composer and keeps the model in the row above it', async () => {
  const mode = host.querySelector<HTMLSelectElement>('select[aria-label="Chat mode"]')!
  const model = host.querySelector<HTMLSelectElement>('select[aria-label="Chat model"]')!
  const composer = host.querySelector('.ai-input-box')!
  expect(composer.contains(mode)).toBe(true)
  expect(composer.contains(model)).toBe(false)
  expect(model.closest('.nawa-composer-model')).not.toBeNull()
  expect(host.querySelector('.chat-composer-sources')!.compareDocumentPosition(composer)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  )
  await select('Chat mode', 'workspace')
  expect(modeChanged).toHaveBeenCalledWith('workspace')
  expect(api.create).not.toHaveBeenCalled()
  expect(api.send).not.toHaveBeenCalled()
})

it('opens searchable history and returns keyboard focus to its trigger on Escape', async () => {
  await act(async () => button('Choose working folder').click())
  const trigger = button('Conversation history')
  await act(async () => trigger.click())
  const history = document.querySelector<HTMLElement>('.nawa-agent-history-panel')!
  expect(history).not.toBeNull()
  expect(history.contains(document.activeElement)).toBe(true)
  expect(history.querySelector('[data-conversation-id="session"]')?.textContent).toContain(
    '/project',
  )
  await act(async () =>
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  )
  expect(document.querySelector('.nawa-agent-history-panel')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})

it('binds a submitted task to the original conversation while authorization is pending', async () => {
  await renderPanel('/workspace')
  let finish!: () => void
  vi.mocked(api.send).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  await type('Only send this task in its selected conversation')
  await act(async () => button('Send message').click())
  expect(api.setWorkspaceFolder).not.toHaveBeenCalled()
  expect(api.send).toHaveBeenCalledWith(
    'session',
    'Only send this task in its selected conversation',
    expect.any(String),
    { opened: '/workspace', files: [], directories: [] },
    defaultTaskOptions,
  )
  await renderPanel('/workspace', { key: 1, id: null })
  await act(async () => finish())
  expect(api.send).toHaveBeenCalledOnce()
  expect(host.querySelector('textarea')!.value).toBe('')
  expect(host.querySelector('.ws-chat-empty h2')?.textContent).toBe('Ask Nawa')
})

it('restores an unsent General Agent draft after its renderer remounts', async () => {
  await type('Durable general draft')
  await act(async () => root.unmount())
  root = createRoot(host)
  await renderPanel()
  await act(async () => button('General agent').click())
  expect(host.querySelector('textarea')!.value).toBe('Durable general draft')
  expect(api.create).not.toHaveBeenCalled()
})

it('blocks another send after final persistence fails and retries saving without rerunning the task', async () => {
  await type('Persist this task')
  await act(async () => button('Send message').click())
  record.running = false
  record.approvals = []
  record.saveError = 'Disk temporarily unavailable'
  await act(async () => notify(record.id))
  await type('A later task')
  expect(button('Send message').disabled).toBe(true)
  expect(host.textContent).toContain('Disk temporarily unavailable')
  await act(async () => button('Retry saving').click())
  expect(api.retrySave).toHaveBeenCalledWith(record.id)
  expect(api.send).toHaveBeenCalledOnce()
  expect(host.textContent).not.toContain('Disk temporarily unavailable')
  expect(button('Send message').disabled).toBe(false)
})

it('does not cache a retired draft load over the latest stored version', async () => {
  const originalGetDraft = window.nawaHistory.getDraft
  await window.nawaHistory.saveDraft({ id: 'A', revision: 0, text: 'Current draft A' })
  let resolveOld!: (value: Awaited<ReturnType<typeof originalGetDraft>>) => void
  const getDraft = vi.fn(async (id: string) => originalGetDraft(id))
  getDraft.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOld = resolve
      }),
  )
  window.nawaHistory.getDraft = getDraft
  vi.mocked(api.get).mockImplementation(async (id) => ({ ...record, id }))
  await renderPanel(undefined, { key: 10, id: 'A' })
  await renderPanel(undefined, { key: 11, id: 'B' })
  await act(async () =>
    resolveOld({
      id: 'A',
      text: 'Old retired draft',
      revision: 0,
      updatedAt: 0,
      consumedRevision: null,
    }),
  )
  await renderPanel(undefined, { key: 12, id: 'A' })
  expect(host.querySelector('textarea')!.value).toBe('Current draft A')
  expect(getDraft.mock.calls.filter(([id]) => id === 'A')).toHaveLength(2)
})

it('returns to a new chat when the selected conversation is permanently removed', async () => {
  await type('Old conversation content')
  await act(async () => button('Send message').click())
  vi.mocked(api.get).mockRejectedValue(new Error('General agent chat not found.'))
  await act(async () => notify(record.id))
  expect(host.textContent).not.toContain('Old conversation content')
  expect(host.textContent).not.toContain('General agent chat not found.')
  expect(host.querySelector('textarea')!.value).toBe('')
})
