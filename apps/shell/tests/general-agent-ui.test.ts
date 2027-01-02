/** @vitest-environment jsdom */
import { act, createElement, StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDraftApi } from './helpers/draft-api'
import { GeneralAgentChat } from '../src/renderer/src/general-agent/GeneralAgentChat'
import type { AgentChat, GeneralAgentApi } from '../src/shared/general-agent-api'
import type { AgentDraftSettings } from '../src/shared/general-agent-draft'
import { defaultAiSettings } from '@nawa/ai-provider'
import type { ChatArtifactResult } from '../src/shared/chat-artifacts'

const sessionsChanged = vi.fn()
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
    root.render(createElement(StrictMode, {}, createElement(Panel, { workspaceFolder, request }))),
  )
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  localStorage.clear()
  delete window.nawaChatSkills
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
    tasks: vi.fn(async () => []),
    schedules: vi.fn(async () => []),
    specialists: vi.fn(async () => []),
    startFileTest: vi.fn(),
    approveFileTest: vi.fn(),
    closeFileTest: vi.fn(),
    saveSpecialist: vi.fn(),
    deleteSpecialist: vi.fn(),
    startSpecialist: vi.fn(),
    saveSchedule: vi.fn(),
    setScheduleEnabled: vi.fn(),
    deleteSchedule: vi.fn(),
    runSchedule: vi.fn(),
    recovery: vi.fn(async () => ({
      ...record.entries[0]!,
      text: 'Continue from the saved checkpoint',
    })),
    stopCommand: vi.fn(async () => {}),
    pickComputerApp: vi.fn(),
    computerStatus: vi.fn().mockResolvedValue({ servers: [] }),
    mcpInventory: vi.fn().mockResolvedValue({ servers: [], warnings: [] }),
    manageMcp: vi.fn(),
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
    registerMcpServer: vi.fn(),
    localMcpServers: vi.fn(),
    launchMcpServer: vi.fn(),
    stopMcpServer: vi.fn(),
    setMcpAutoLaunch: vi.fn(),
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
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Check the selected model')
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
  expect(host.querySelector('.pi-folder-row bdi, .pi-folder-label')).toBeNull()
  expect(button('Choose working folder')).toBeDefined()
})

it('shows unverified historical activity with the recorded folder and loads step details only when opened', async () => {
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
  expect(groups.length).toBe(2)
  expect(groups[0].textContent).toContain('Finished')
  expect(groups[1].textContent).toContain('Execution status unavailable')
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
  expect(toggle.textContent).toContain('Finished')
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

it('keeps unresolved tool attention beside known model retry recovery and restores an explicit retry draft', async () => {
  await act(async () => button('Choose working folder').click())
  record.entries = [
    {
      id: 'user',
      role: 'user',
      text: 'Update the report',
      activity: { status: 'completed', cwd: '/project' },
    },
    {
      id: 'model-failed',
      role: 'model',
      tool: 'model_request',
      text: '',
      activity: { status: 'failed' },
    },
    {
      id: 'model-retry',
      role: 'model',
      tool: 'model_request',
      text: '',
      activity: { status: 'completed', retry: { of: 'model-failed', reason: 'context-recovery' } },
    },
    {
      id: 'failed-write',
      role: 'tool',
      tool: 'write',
      text: '',
      activity: { status: 'failed', action: { kind: 'writeFile', target: '/project/report.txt' } },
    },
    {
      id: 'next-write',
      role: 'tool',
      tool: 'write',
      text: '',
      activity: {
        status: 'completed',
        action: { kind: 'writeFile', target: '/project/other.txt' },
      },
    },
    {
      id: 'declined',
      role: 'tool',
      tool: 'edit',
      text: '',
      activity: { status: 'cancelled', decision: 'denied' },
    },
    { id: 'answer', role: 'assistant', text: 'I verified everything.' },
  ]
  await act(async () => notify(record.id))
  expect(host.textContent).toContain('Finished')
  expect(host.textContent).toContain('Failed actions needing attention: 1')
  expect(host.textContent).toContain('Declined actions: 1')
  expect(host.textContent).not.toContain('Known model retry recoveries:')
  expect(host.textContent).toContain('does not undo completed actions or partial effects')
  expect(host.textContent).not.toContain('Failed model responses:')
  await act(async () =>
    host.querySelector<HTMLButtonElement>('.directory-activity-toggle')!.click(),
  )
  expect(host.querySelectorAll('[data-recovered-by="model-retry"]')).toHaveLength(1)
  expect(host.querySelector('.directory-activity-steps')?.textContent).not.toContain(
    'Model response',
  )
  expect(host.querySelector('.directory-activity-skipped')?.textContent).toContain('Model response')
  expect(
    [...host.querySelectorAll('.directory-step-title')].map((node) => node.textContent),
  ).toContain('Write file · /project/report.txt')
  expect(api.getToolDetails).not.toHaveBeenCalled()
  const failedModel = host.querySelector<HTMLDetailsElement>(
    '[data-recovered-by="model-retry"] details',
  )!
  await act(async () => {
    failedModel.open = true
    failedModel.dispatchEvent(new Event('toggle'))
  })
  expect(api.getToolDetails).toHaveBeenCalledExactlyOnceWith(record.id, 'model-failed')
  await act(async () => button('Edit and retry').click())
  expect(host.querySelector('textarea')?.value).toBe('Update the report')
  expect(api.send).not.toHaveBeenCalled()
})

it('warns about possible partial effects after an interrupted action without claiming it completed', async () => {
  await act(async () => button('Choose working folder').click())
  record.entries = [
    { id: 'user', role: 'user', text: 'Edit file', activity: { status: 'cancelled' } },
    { id: 'tool', role: 'tool', tool: 'edit', text: '', activity: { status: 'cancelled' } },
  ]
  await act(async () => notify(record.id))
  expect(host.textContent).toContain('Stopped')
  expect(host.textContent).toContain('Actions with interrupted or unknown results: 1')
  expect(host.textContent).toContain('does not undo completed actions or partial effects')
  expect(host.textContent).not.toContain('Some actions finished')
  await act(async () => button('Review continuation').click())
  expect(api.recovery).toHaveBeenCalledWith(record.id, 'user')
  expect(host.querySelector('textarea')?.value).toBe('Continue from the saved checkpoint')
  expect(api.send).not.toHaveBeenCalled()
})

it('confirms a full debug download and includes older turns and unloaded tool details', async () => {
  await act(async () => button('Choose working folder').click())
  record.entries = [{ id: 'latest', role: 'assistant', text: 'Latest answer' }]
  await act(async () => notify(record.id))
  const saved: Awaited<ReturnType<GeneralAgentApi['export']>> = {
    chat: { id: record.id, title: 'Report', cwd: '/project', modelId: 'local', updatedAt: 1 },
    entries: [
      { id: 'older', role: 'user', text: 'Earlier question' },
      { id: 'attempt', role: 'model', text: 'Timeout', activity: { status: 'failed' } },
      {
        id: 'read',
        role: 'tool',
        tool: 'read',
        input: '{"path":"report"}',
        text: 'Full output',
        activity: { status: 'completed', decision: 'approved' },
      },
      { id: 'notice', role: 'status', text: 'Turn stopped.' },
      ...record.entries,
    ],
  }
  vi.mocked(api.export).mockResolvedValue(saved)
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
  vi.stubGlobal('confirm', confirm)
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:debug')
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = createObjectURL
      static revokeObjectURL = vi.fn()
    },
  )
  let filename = ''
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    filename = this.download
  })
  const download = async () => {
    await act(async () => button('More chat options').click())
    await act(async () => button('Export full chat (debug JSON)').click())
  }
  try {
    await download()
    expect(api.export).not.toHaveBeenCalled()
    expect(createObjectURL).not.toHaveBeenCalled()
    vi.useFakeTimers()
    await download()
    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:debug')
    vi.useRealTimers()
    expect(api.export).toHaveBeenCalledWith(record.id)
    expect(filename).toBe('Report.archive.json')
    const blob = createObjectURL.mock.calls[0]![0]
    expect(blob.type).toBe('application/json')
    const content = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsText(blob)
    })
    expect(JSON.parse(content)).toEqual({
      title: 'Report',
      messages: [
        { role: 'user', text: 'Earlier question' },
        { role: 'assistant', text: 'Latest answer' },
      ],
      details: saved,
    })
  } finally {
    vi.useRealTimers()
    click.mockRestore()
  }
})

it('sends the chosen execution limits and shows running jobs independently of approval', async () => {
  await act(async () => button('More chat options').click())
  await act(async () => button('Agent settings').click())
  expect(host.querySelector('dialog[open]')).not.toBeNull()
  await select('Model requests', '120')
  await select('Minutes', '30')
  await select('Output tokens', '16000')
  await act(async () => button('Close').click())
  await type('Run tests')
  await act(async () => button('Send message').click())
  expect(vi.mocked(api.send).mock.calls[0]?.[4]?.execution).toEqual({
    requests: 120,
    minutes: 30,
    tokens: 16000,
  })
  record.jobs = [
    {
      id: 'j',
      startedAt: 0,
      status: 'running',
      command: 'npm test',
      tail: 'started checks',
      exitCode: null,
    },
  ]
  record.approvals[0]!.repeatable = true
  await act(async () => notify(record.id))
  expect(host.querySelector('.pi-job')?.textContent).toContain('started checks')
  await act(async () => button('Stop command').click())
  expect(api.stopCommand).toHaveBeenCalledWith(record.id, 'j')
  expect(api.stop).not.toHaveBeenCalled()
  await act(async () => button('Allow exact repeats for this task').click())
  expect(api.decide).toHaveBeenCalledWith(record.id, 'approval', true, true)
})

it('captures task options and keeps the draft until the backend accepts the task', async () => {
  await act(async () => root.unmount())
  root = createRoot(host)
  await renderPanel()
  await act(async () => button('General agent').click())
  await select('Chat model', 'local')
  await act(async () => button('More chat options').click())
  await act(async () => button('Agent settings').click())
  await select('Tool approvals', 'scoped-read')
  await act(async () => host.querySelector<HTMLInputElement>('.agent-task-checkbox input')!.click())
  await act(async () => button('Close').click())
  await type('Research this topic without a workspace')
  vi.mocked(api.send).mockRejectedValueOnce(new Error('Model temporarily unavailable'))
  await act(async () => button('Send message').click())
  expect(host.querySelector('textarea')?.value).toBe('Research this topic without a workspace')
  expect(api.send).toHaveBeenLastCalledWith(
    'session',
    'Research this topic without a workspace',
    'local',
    undefined,
    {
      reasoning: 'default',
      projectInstructions: false,
      approvalMode: 'scoped-read',
      skillIds: [],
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
  expect(host.querySelector('textarea')?.value).toBe('Research this topic without a workspace')
  await act(async () => accept())
  expect(host.querySelector('textarea')?.value).toBe('')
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

it.each([null, '/workspace'])(
  'only submits a workspace chosen in this agent composer (%s)',
  async (chosen) => {
    const show = vi.fn()
    const pick = vi.fn(async () => chosen)
    await act(async () =>
      root.render(
        createElement(GeneralAgentChat, {
          visible: true,
          workspacePicker: {
            owner: 'general:new',
            remove: vi.fn(),
            folders: [{ name: 'Reports', path: '/workspace' }],
            pick,
            show,
          },
          onSessionsChange: sessionsChanged,
        }),
      ),
    )
    await select('Chat model', 'local')
    await type('Inspect my files')
    await act(async () => button('Add context').click())
    await act(async () => host.querySelector<HTMLElement>('.nawa-context-actions summary')!.click())
    await act(async () => button('Browse for a folder…').click())
    expect(pick).toHaveBeenCalledOnce()
    expect(
      host
        .querySelector('.nawa-chat-header-controls .nawa-composer-add')
        ?.getAttribute('aria-description'),
    ).toContain(`Sources: ${chosen ? 1 : 0}`)
    expect(host.querySelector('.ai-composer .nawa-context-chips')).toBeNull()
    expect(show).toHaveBeenLastCalledWith('general:new', chosen, [], [])
    expect(host.querySelector('textarea')!.value).toBe('Inspect my files')
    await act(async () => button('Send message').click())
    expect(host.querySelector('.pi-running-folder')).toBeNull()
    expect(api.send).toHaveBeenCalledWith(
      'session',
      'Inspect my files',
      'local',
      { opened: chosen, files: [], directories: [] },
      defaultTaskOptions,
    )
  },
)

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
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    'Check access to the selected resource',
  )
  expect(host.querySelector('textarea')?.value).toBe('Create a summary in this workspace')
  await act(async () => button('Files').click())
  await act(async () => button('General agent').click())
  expect(host.querySelector('textarea')?.value).toBe('Create a summary in this workspace')
})

it('places composer controls in the header without a chat mode selector', async () => {
  expect(host.querySelector('select[aria-label="Chat mode"]')).toBeNull()
  const model = host.querySelector<HTMLSelectElement>('select[aria-label="Chat model"]')!
  const composer = host.querySelector('.ai-input-box')!
  const headerControls = host.querySelector('.nawa-chat-header-controls')!
  expect(headerControls.contains(model)).toBe(true)
  expect(headerControls.querySelector('.pi-folder-row')).not.toBeNull()
  expect(headerControls.querySelector('.pi-folder-button')).not.toBeNull()
  expect(host.querySelector('.nawa-composer-toolbar')).toBeNull()
  expect(composer.querySelector('.nawa-composer-add')).toBeNull()
  expect(composer.classList.contains('ai-input-inline')).toBe(true)
  expect(model.closest('.nawa-chat-model-control')).not.toBeNull()
  expect(composer.querySelector('.ai-input-footer .ai-send-btn')).not.toBeNull()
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
  const row = history.querySelector<HTMLButtonElement>('[data-conversation-id="session"]')!
  expect(row.title).toContain('/project')
  expect(row.getAttribute('aria-description')).toContain('/project')
  expect(row.textContent).not.toContain('/project')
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

it('opens an archived General Agent conversation with its draft read-only until restored', async () => {
  record.archivedAt = 123
  await window.nawaHistory.saveDraft({ id: record.id, revision: 0, text: 'Preserved draft' })
  vi.mocked(api.archive).mockImplementation(async (_id, archived) => {
    record.archivedAt = archived ? 123 : null
  })
  await renderPanel(undefined, { key: 1, id: record.id })
  const composer = host.querySelector('textarea')!
  expect(composer.value).toBe('Preserved draft')
  expect(composer.readOnly).toBe(true)
  expect(button('Send message').disabled).toBe(true)
  await act(async () => button('Restore').click())
  expect(api.archive).toHaveBeenCalledWith(record.id, false)
  expect(host.querySelector('textarea')!.readOnly).toBe(false)
  expect(host.querySelector('textarea')!.value).toBe('Preserved draft')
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
  expect(host.textContent).not.toContain('Disk temporarily unavailable')
  expect(host.textContent).toContain('Keep this tab open and retry saving.')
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

const savedAgentDraft = (): AgentDraftSettings => ({
  version: 1,
  modelId: 'local',
  options: {
    reasoning: 'high',
    projectInstructions: false,
    approvalMode: 'scoped-read',
    skillIds: ['research'],
  },
  resources: { opened: '/saved-project', files: ['/saved-project/notes.txt'], directories: [] },
})
function reasoningSettings() {
  const settings = defaultAiSettings()
  settings.chatModels = [
    {
      id: 'local',
      name: 'Local API',
      provider: 'custom',
      config: {
        model: 'agent-model',
        policy: {
          reasoning: {
            protocol: 'openai-effort',
            levels: ['low', 'high'],
            defaultLevel: 'default',
          },
        },
      },
    },
  ]
  window.aiOffice.getAiSettings = async () => settings
}

it('applies the chosen effort with the selected agent model on the next request', async () => {
  reasoningSettings()
  await renderPanel(null, { key: 10, id: 'A' })
  await act(async () => button('Chat model').click())
  await act(async () => button('Local API').click())
  await act(async () => button('High').click())
  expect(button('Chat model').textContent).toContain('High')
  await type('Review this')
  await act(async () => button('Send message').click())
  expect(vi.mocked(api.send).mock.calls[0]?.[2]).toBe('local')
  expect(vi.mocked(api.send).mock.calls[0]?.[4]?.reasoning).toBe('high')
})

it('restores complete drafts across conversation switches and renderer remounts without historical settings clobbering them', async () => {
  reasoningSettings()
  record.entries = [
    {
      id: 'old-turn',
      role: 'user',
      text: 'A previously accepted task',
      activity: {
        status: 'completed',
        context: {
          version: 1,
          taskId: 'old-task',
          capturedAt: 1,
          cwd: '/old-project',
          model: { profileId: '', id: 'old-model', name: 'Old default model' },
          reasoning: { requested: 'low', effective: 'low', protocol: 'openai-effort' },
          skills: [],
          instructions: [],
          connections: [],
          projectInstructions: true,
          approvalMode: 'ask',
        },
      },
    },
  ]
  await window.nawaHistory.saveDraft({
    id: 'A',
    revision: 0,
    text: 'Unsent research',
    agent: savedAgentDraft(),
  })
  vi.mocked(api.get).mockImplementation(async (id) => ({ ...record, id, modelId: '' }))
  await renderPanel('/current-workspace', { key: 10, id: 'A' })
  expect(host.querySelector('textarea')!.value).toBe('Unsent research')
  expect(button('Chat model').textContent).toContain('Local API')
  await act(async () => button('Chat model').click())
  await act(async () => button('Local API').click())
  expect(host.querySelector('[role="menuitemradio"][aria-checked="true"]')?.textContent).toContain(
    'High',
  )
  await act(async () => button('Chat model').click())
  expect(host.querySelector('.chat-skill-chips')).toBeNull()
  expect(host.querySelector('.chat-skills-control')).toBeNull()
  expect(host.querySelector('.nawa-context-chips')).toBeNull()
  expect(host.textContent).toContain('Saved draft context')
  await type('Unsent research with edits')
  await renderPanel('/current-workspace', { key: 11, id: 'B' })
  await renderPanel('/current-workspace', { key: 12, id: 'A' })
  expect(host.querySelector('textarea')!.value).toBe('Unsent research with edits')
  await act(async () => root.unmount())
  root = createRoot(host)
  await renderPanel('/current-workspace', { key: 13, id: 'A' })
  await act(async () => button('General agent').click())
  await act(async () => button('Send message').click())
  expect(api.send).toHaveBeenCalledWith(
    'A',
    'Unsent research with edits',
    'local',
    savedAgentDraft().resources,
    savedAgentDraft().options,
  )
})

it('starts a fresh New chat while preserving an unsent new-chat draft in history', async () => {
  await type('Keep my unfinished task')
  await select('Chat model', 'local')
  await act(async () => button('New agent chat').click())
  expect(api.send).not.toHaveBeenCalled()
  expect(host.querySelector('textarea')!.value).toBe('')
  expect((await window.nawaHistory.getDraft('session')).text).toBe('Keep my unfinished task')
  expect((await window.nawaHistory.getDraft('session')).agent?.modelId).toBe('local')
  expect((await window.nawaHistory.getDraft('general:new')).text).toBe('')
  await renderPanel(undefined, { key: 30, id: 'session' })
  expect(host.querySelector('textarea')!.value).toBe('Keep my unfinished task')
})

it('shows preparation and cancels a first send before delayed chat creation can start a task', async () => {
  let created!: (chat: AgentChat) => void
  vi.mocked(api.create).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        created = resolve
      }),
  )
  await type('Do not run this after cancellation')
  await act(async () => button('Send message').click())
  expect(host.textContent).toContain('Preparing task…')
  await act(async () => button('Cancel task preparation').click())
  expect(host.textContent).toContain('Stopping task…')
  await act(async () => created(structuredClone(record)))
  expect(api.send).not.toHaveBeenCalled()
  expect(host.querySelector('textarea')!.value).toBe('Do not run this after cancellation')
  expect(host.textContent).toContain('Task cancelled. Your draft is saved.')
})

it('cancels backend preparation and keeps the submitted text when cancellation rejects send', async () => {
  await act(async () => button('Choose working folder').click())
  let reject!: (cause: Error) => void
  vi.mocked(api.send).mockImplementationOnce(
    () =>
      new Promise((_, failure) => {
        reject = failure
      }),
  )
  await type('Cancel while authorizing context')
  await act(async () => button('Send message').click())
  await act(async () => button('Cancel task preparation').click())
  expect(api.stop).toHaveBeenCalledWith('session')
  await act(async () => reject(new Error('Task preparation stopped.')))
  expect(host.querySelector('textarea')!.value).toBe('Cancel while authorizing context')
  expect(host.querySelector('[role="alert"]')).toBeNull()
})

it('keeps next-message text as a draft, explains Enter, and exposes stopping feedback', async () => {
  await type('First task')
  await act(async () => button('Send message').click())
  await type('Next task draft')
  await act(async () =>
    host
      .querySelector('textarea')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
  )
  expect(api.send).toHaveBeenCalledOnce()
  expect(host.textContent).toContain('Enter will not queue it')
  let stopped!: () => void
  vi.mocked(api.stop).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        stopped = resolve
      }),
  )
  await act(async () => button('Stop task').click())
  expect(host.textContent).toContain('Stopping task…')
  await act(async () => {
    record.running = false
    record.approvals = []
    notify(record.id)
    stopped()
  })
  expect(host.querySelector('textarea')!.value).toBe('Next task draft')
  expect(button('Send message').disabled).toBe(false)
  expect((await window.nawaHistory.getDraft('session')).text).toBe('Next task draft')
})

it('restores a failed accepted task for review without replaying tools and preserves a different draft', async () => {
  reasoningSettings()
  await type('Original failed request')
  await act(async () => button('Send message').click())
  const captured = savedAgentDraft()
  record.running = false
  record.approvals = []
  record.entries[0].activity = {
    status: 'failed',
    resources: captured.resources as import('../src/shared/resource-selection').ResourceSelection,
    context: {
      version: 1,
      taskId: 'failed-task',
      capturedAt: 1,
      cwd: '/saved-project',
      model: { profileId: 'local', id: 'agent-model', name: 'Local API' },
      reasoning: { requested: 'high', effective: 'high', protocol: 'openai-effort' },
      skills: [{ id: 'research', name: 'Research', sha256: 'a'.repeat(64) }],
      instructions: [],
      connections: [],
      projectInstructions: false,
      approvalMode: 'scoped-read',
    },
  }
  record.entries.push({ id: 'failure', role: 'status', text: 'Endpoint unavailable' })
  await act(async () => notify(record.id))
  await type('Different unsent draft')
  vi.mocked(api.create).mockResolvedValueOnce({ ...record, id: 'preserved', entries: [] })
  await act(async () => button('Edit and retry').click())
  expect(api.send).toHaveBeenCalledOnce()
  expect(api.decide).not.toHaveBeenCalled()
  expect(host.querySelector('textarea')!.value).toBe('Original failed request')
  expect(host.textContent).toContain('Review the restored task')
  expect((await window.nawaHistory.getDraft('preserved')).text).toBe('Different unsent draft')
  expect((await window.nawaHistory.getDraft('session')).agent).toEqual(captured)
})

it('shows one shared Copy action on the final assistant answer only after the turn settles', async () => {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  await act(async () => button('Choose working folder').click())
  record.entries = [
    { id: 'question', role: 'user', text: 'Research this', activity: { status: 'running' } },
    { id: 'commentary', role: 'assistant', text: 'I will inspect the sources.' },
    { id: 'read', role: 'tool', tool: 'read', text: '', activity: { status: 'completed' } },
    { id: 'answer', role: 'assistant', text: 'A useful answer.' },
  ]
  record.running = true
  await act(async () => notify(record.id))
  expect(host.querySelectorAll('button[aria-label="Copy"]')).toHaveLength(0)
  record.running = false
  record.entries[0].activity!.status = 'completed'
  await act(async () => notify(record.id))
  expect(host.querySelectorAll('button[aria-label="Copy"]')).toHaveLength(1)
  await act(async () => button('Copy').click())
  expect(writeText).toHaveBeenCalledWith('A useful answer.')
  expect(button('Copied')).toBeDefined()
})

it('preserves typing that arrives during first-send creation and submits only the captured prompt', async () => {
  let created!: (chat: AgentChat) => void
  vi.mocked(api.create).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        created = resolve
      }),
  )
  await type('Submitted first task')
  await act(async () => button('Send message').click())
  await type('A newer draft while the chat is created')
  await act(async () => created(structuredClone(record)))
  expect(api.send).toHaveBeenCalledWith(
    'session',
    'Submitted first task',
    expect.any(String),
    undefined,
    defaultTaskOptions,
  )
  expect(host.querySelector('textarea')!.value).toBe('A newer draft while the chat is created')
  expect((await window.nawaHistory.getDraft('session')).text).toBe(
    'A newer draft while the chat is created',
  )
})

it('keeps preparation cancellable after switching away and returning to its conversation', async () => {
  await act(async () => button('Choose working folder').click())
  let reject!: (cause: Error) => void
  vi.mocked(api.send).mockImplementationOnce(
    () =>
      new Promise((_, failure) => {
        reject = failure
      }),
  )
  await type('Long preparation')
  await act(async () => button('Send message').click())
  await renderPanel(undefined, { key: 80, id: null })
  expect(host.textContent).toContain('being prepared in another conversation')
  await renderPanel(undefined, { key: 81, id: 'session' })
  expect(host.textContent).toContain('Preparing task…')
  await act(async () => button('Cancel task preparation').click())
  expect(api.stop).toHaveBeenCalledWith('session')
  await act(async () => reject(new Error('Task preparation stopped.')))
  expect(host.querySelector('textarea')!.value).toBe('Long preparation')
})

it('lets the user explicitly replace restored context with the current workspace selection', async () => {
  reasoningSettings()
  await window.nawaHistory.saveDraft({
    id: 'A',
    revision: 0,
    text: 'Recovered task',
    agent: savedAgentDraft(),
  })
  vi.mocked(api.get).mockImplementation(async (id) => ({ ...record, id }))
  await renderPanel('/current-workspace', { key: 90, id: 'A' })
  expect(host.textContent).toContain('Saved draft context')
  await act(async () => button('Use current workspace selection').click())
  expect(host.textContent).not.toContain('Saved draft context')
  expect((await window.nawaHistory.getDraft('A')).agent?.resources).toEqual({
    opened: '/current-workspace',
    files: [],
    directories: [],
  })
  await act(async () => button('Send message').click())
  expect(api.send).toHaveBeenCalledWith(
    'A',
    'Recovered task',
    'local',
    { opened: '/current-workspace', files: [], directories: [] },
    savedAgentDraft().options,
  )
})

it.each(['skills', 'resources'] as const)(
  'preserves an unfinished %s-only draft before restoring a failed task',
  async (kind) => {
    reasoningSettings()
    const prior = savedAgentDraft()
    if (kind === 'skills') prior.resources = { files: [], directories: [] }
    else prior.options.skillIds = []
    await window.nawaHistory.saveDraft({ id: 'session', revision: 0, text: '', agent: prior })
    record.entries = [
      { id: 'failed', role: 'user', text: 'Retry this task', activity: { status: 'failed' } },
    ]
    await renderPanel(undefined, { key: 100, id: 'session' })
    vi.mocked(api.create).mockResolvedValueOnce({ ...record, id: 'preserved', entries: [] })
    await act(async () => button('Edit and retry').click())
    expect(await window.nawaHistory.getDraft('preserved')).toMatchObject({ text: '', agent: prior })
    expect((await window.nawaHistory.getDraft('session')).agent?.options.skillIds).toEqual([])
    expect((await window.nawaHistory.getDraft('session')).agent?.resources?.files).toEqual([])
    expect(host.querySelector('textarea')!.value).toBe('Retry this task')
    expect(api.send).not.toHaveBeenCalled()
  },
)

async function restoreNewDraft(agent: AgentDraftSettings, workspace: string) {
  await act(async () => root.unmount())
  const current = await window.nawaHistory.getDraft('general:new')
  await window.nawaHistory.saveDraft({
    id: current.id,
    revision: current.revision,
    text: '',
    agent,
  })
  root = createRoot(host)
  await renderPanel(workspace)
  await act(async () => button('General agent').click())
}

it('preserves a resource-only draft when New opens a fresh conversation', async () => {
  reasoningSettings()
  const prior = savedAgentDraft()
  prior.options.skillIds = []
  await restoreNewDraft(prior, '/current-workspace')
  expect(host.textContent).toContain('Saved draft context')
  await act(async () => button('New agent chat').click())
  expect(api.send).not.toHaveBeenCalled()
  expect(await window.nawaHistory.getDraft('session')).toMatchObject({ text: '', agent: prior })
  expect((await window.nawaHistory.getDraft('general:new')).agent?.resources?.files ?? []).toEqual(
    [],
  )
  expect(host.textContent).not.toContain('Saved draft context')
})

it('keeps resource-only restored context when the user begins typing in another workspace', async () => {
  reasoningSettings()
  const prior = savedAgentDraft()
  prior.options.skillIds = []
  await restoreNewDraft(prior, '/current-workspace')
  await type('Use the file already attached to this draft')
  expect((await window.nawaHistory.getDraft('general:new')).agent?.resources).toEqual(
    prior.resources,
  )
  await act(async () => button('Send message').click())
  expect(api.send).toHaveBeenCalledWith(
    'session',
    'Use the file already attached to this draft',
    'local',
    prior.resources,
    prior.options,
  )
})

it('does not create an empty history item solely for inherited model and workspace preferences', async () => {
  const prior = savedAgentDraft()
  prior.options.skillIds = []
  prior.resources = { opened: '/current-workspace', files: [], directories: [] }
  await restoreNewDraft(prior, '/current-workspace')
  await act(async () => button('New agent chat').click())
  expect(api.create).not.toHaveBeenCalled()
})

it('restores recorded task outputs independently of the answer after interruption', async () => {
  const output: ChatArtifactResult = {
    id: 'recorded-output',
    reference: '/tasks/report.md',
    name: 'report.md',
    operation: 'written',
    tool: 'write',
    toolEntryId: 'write-result',
    recordedAt: 1,
    checks: [],
    availability: 'available',
    canOpen: true,
  }
  vi.stubGlobal('nawaChatArtifacts', {
    list: vi.fn(async () => [output]),
    check: vi.fn(async () => output),
    preview: vi.fn(async () => ({
      kind: 'text',
      name: 'report.md',
      source: '# Report',
      canOpen: true,
    })),
    open: vi.fn(async () => {}),
    openExternal: vi.fn(async () => {}),
  })
  record.entries = [
    {
      id: 'output-turn',
      role: 'user',
      text: 'Write a report',
      activity: { status: 'cancelled', cwd: '/tasks' },
    },
    {
      id: 'write-result',
      role: 'tool',
      tool: 'write',
      text: '',
      activity: { status: 'completed', outputs: [output], revision: 1 },
    },
    { id: 'answer', role: 'assistant', text: 'Stopped after the write completed.' },
  ]
  await renderPanel(undefined, { key: 200, id: 'session' })
  const toggle = host.querySelector<HTMLButtonElement>('.directory-activity-toggle')!
  expect(toggle.textContent).toContain('Results · 1')
  await act(async () => toggle.click())
  expect(host.querySelector('[data-result-id="recorded-output"]')).not.toBeNull()
  expect(window.nawaChatArtifacts.list).toHaveBeenCalledWith({
    mode: 'agent',
    chatId: 'session',
    messageId: 'output-turn',
  })
  expect(api.send).not.toHaveBeenCalled()
})

it('uses the recorded origin turn when the history page starts after its user message', async () => {
  const output: ChatArtifactResult = {
    id: 'paged-output',
    reference: '/original-folder/report.md',
    name: 'report.md',
    operation: 'created',
    tool: 'write',
    toolEntryId: 'paged-write',
    turnId: 'original-user-turn',
    recordedAt: 1,
    checks: [],
    availability: 'available',
    canOpen: true,
  }
  const open = vi.fn(async () => {})
  vi.stubGlobal('nawaChatArtifacts', {
    list: vi.fn(async () => [output]),
    check: vi.fn(async () => output),
    preview: vi.fn(async () => ({
      kind: 'text',
      name: 'report.md',
      source: '# Report',
      canOpen: true,
    })),
    open,
    openExternal: vi.fn(async () => {}),
  })
  record.cwd = '/different-current-folder'
  record.before = 'earlier-page'
  record.entries = [
    {
      id: 'paged-write',
      role: 'tool',
      tool: 'write',
      text: '',
      activity: { status: 'completed', outputs: [output], revision: 1 },
    },
    { id: 'paged-answer', role: 'assistant', text: '[Report](/original-folder/report.md)' },
  ]
  await renderPanel(undefined, { key: 201, id: 'session' })
  await act(async () =>
    host.querySelector<HTMLButtonElement>('.directory-activity-toggle')!.click(),
  )
  expect(window.nawaChatArtifacts.list).toHaveBeenCalledWith({
    mode: 'agent',
    chatId: 'session',
    messageId: 'original-user-turn',
  })
  expect(host.querySelectorAll('[data-chat-artifact]')).toHaveLength(1)
  expect(host.querySelector('.agent-results')?.textContent).toContain('report.md')
  await act(async () => button('Report').click())
  expect(open).toHaveBeenCalledWith(
    { mode: 'agent', chatId: 'session', messageId: 'original-user-turn' },
    '/original-folder/report.md',
  )
  expect(api.send).not.toHaveBeenCalled()
})

it('shows active computer use, reviews every step, and offers a stop control', async () => {
  await act(async () => button('Choose working folder').click())
  vi.mocked(api.computerStatus).mockResolvedValue({
    servers: ['cua-driver'],
    shortcut: 'Esc',
  })
  vi.mocked(api.manageMcp).mockResolvedValue(undefined)
  record.running = true
  const steps = [
    { tool: 'click', args: {} },
    { tool: 'press_key', args: { key: 'Enter' } },
  ]
  record.approvals = [
    {
      id: 'review',
      tool: 'mcp_call_tool',
      details: JSON.stringify({ server: 'cua-driver', tool: 'run_steps', arguments: { steps } }),
      computerSteps: steps.map((step) => JSON.stringify(step)),
    },
  ]
  await act(async () => notify(record.id))
  const live = host.querySelector('.pi-computer-live')!
  expect(live.textContent).toContain('Esc')
  const boxes = host.querySelectorAll<HTMLInputElement>('.pi-computer-steps input')
  expect(boxes.length).toBe(2)
  expect(host.querySelector('.pi-computer-steps')?.textContent).toContain('Press key')
  expect(host.querySelector('.pi-computer-steps')?.textContent).toContain('Enter')
  const allow = host.querySelector<HTMLButtonElement>('.pi-approval .ex-primary')!
  expect(allow.disabled).toBe(true)
  await act(async () => boxes[1]!.click())
  expect(allow.disabled).toBe(true)
  await act(async () => boxes[0]!.click())
  await act(async () => allow.click())
  expect(api.decide).toHaveBeenCalledWith(record.id, 'review', true, false, [0, 1])
  await act(async () => live.querySelector('button')!.click())
  expect(api.manageMcp).toHaveBeenCalledWith({ action: 'stopComputer' })
})

it('names a passed configured check without declaring the entire result verified or unverified', async () => {
  await act(async () => button('Choose working folder').click())
  record.entries = [
    {
      id: 'question',
      role: 'user',
      text: 'Run checks',
      activity: { status: 'completed', verification: { status: 'passed', attempts: 1 } },
    },
    { id: 'answer', role: 'assistant', text: 'Done' },
  ]
  await act(async () => notify(record.id))
  const toggle = host.querySelector<HTMLButtonElement>('.directory-activity-toggle')!
  expect(toggle.textContent).toContain('Configured check · Passed')
  await act(async () => toggle.click())
  expect(host.textContent).not.toContain('result not verified')
  expect(host.textContent).not.toContain('No independent check')
})
