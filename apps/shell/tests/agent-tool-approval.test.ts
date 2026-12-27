/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentApproval } from '../src/shared/general-agent-api'
import { AgentToolApproval } from '../src/renderer/src/general-agent/AgentToolApproval'
import { LocaleProvider } from '../src/renderer/src/locale'
import type { ConnectionsApi } from '../src/shared/connections-api'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
const onDecision = vi.fn()
const onError = vi.fn()

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  onDecision.mockClear()
  onError.mockClear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  delete window.nawaConnections
})
const render = async (approval: AgentApproval, disabled = false) => {
  await act(async () =>
    root.render(
      createElement(AgentToolApproval, {
        approval,
        cwd: '/project',
        disabled,
        onDecision,
        onError,
      }),
    ),
  )
}
const request = (tool: string, input: Record<string, unknown>): AgentApproval => ({
  id: 'review',
  tool,
  details: JSON.stringify(input, null, 2),
})

it('calls out a file engine overwrite and displays the destination and full operation', async () => {
  const approval = request('file_apply', {
    path: 'sales.xlsx',
    source: 'sales.xlsx',
    overwrite: true,
    ops: '[{"op":"set_cell"}]',
  })
  await render(approval)
  expect(host.querySelector('strong')?.textContent).toContain('replacing an existing file')
  expect(host.querySelector('.pi-approval-target')?.textContent).toBe('sales.xlsx')
  expect(host.querySelector('details')?.open).toBe(true)
  expect(host.querySelector('details pre')?.textContent).toBe(approval.details)
  expect(onDecision).not.toHaveBeenCalled()
})

it('shows the scope and data sharing of history searches before approval', async () => {
  await render(request('search_other_conversations', { query: 'expenses', offset: 8 }))
  expect(host.querySelector('strong')?.textContent).toContain('share matching excerpts')
  expect(host.querySelector('.pi-approval-target')?.textContent).toBe('expenses')
  expect(host.querySelector('.pi-approval-folder')).toBeNull()
  expect(host.querySelector('details')?.open).toBe(true)
  await render(request('semantic_search_conversation', { query: 'spending' }))
  expect(host.querySelector('strong')?.textContent).toContain('download a local model')
  expect(onDecision).not.toHaveBeenCalled()
})

it('shows a readable full command without granting it or concealing direction controls', async () => {
  const approval = request('bash', { command: 'echo "\u202ereport"\nprintf done', timeout: 30 })
  await render(approval)
  expect(host.querySelector('strong')?.textContent).toBe('Run command')
  expect(host.querySelector('.pi-approval-target')?.textContent).toBe(
    'echo "\\u202ereport"\nprintf done',
  )
  expect(host.textContent).not.toContain('\u202e')
  expect(host.querySelector('details')?.open).toBe(false)
  expect(host.querySelector('.pi-approval-folder')?.textContent).toContain('/project')
  expect(onDecision).not.toHaveBeenCalled()
  const deny = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Deny')!
  await act(async () => deny.click())
  expect(onDecision).toHaveBeenCalledExactlyOnceWith(false)
})

it('keeps exact mutation content initially visible and respects a user collapsing it', async () => {
  const approval = request('write', { path: 'report.md', content: 'Replace existing content' })
  await render(approval)
  expect(host.querySelector('strong')?.textContent).toBe('Write file')
  expect(host.querySelector('.pi-approval-target')?.textContent).toBe('report.md')
  const details = host.querySelector('details')!
  expect(details.open).toBe(true)
  expect(details.querySelector('pre')?.textContent).toBe(approval.details)
  await act(async () => {
    details.open = false
    details.dispatchEvent(new Event('toggle'))
  })
  await render({ ...approval })
  expect(details.open).toBe(false)
  expect(onDecision).not.toHaveBeenCalled()
})

it('shows a connected server, tool and full arguments before a decision', async () => {
  const approval = request('mcp_call_tool', {
    server: 'office',
    tool: 'send_report',
    arguments: { recipient: 'review@example.test', content: 'Report' },
  })
  await render(approval)
  expect(host.querySelector('.pi-approval-target')?.textContent).toBe('office / send_report')
  expect(host.querySelector('details')?.open).toBe(true)
  expect(host.querySelector('details pre')?.textContent).toBe(approval.details)
  await render(approval, true)
  await act(async () => {
    for (const button of host.querySelectorAll('button')) button.click()
  })
  expect(onDecision).not.toHaveBeenCalled()
})

it.each([
  [
    'connections_send_mail',
    {
      to: ['reader@example.test'],
      cc: ['copy@example.test'],
      bcc: ['private@example.test'],
      subject: 'Requested review',
      body: 'Full exact email body.',
    },
    'Send email',
  ],
  [
    'connections_draft_mail',
    { to: ['reader@example.test'], subject: 'Draft only', body: 'This will be saved as a draft.' },
    'Create mail draft',
  ],
  [
    'connections_upload_file',
    { folderId: 'chosen-folder', name: 'report.txt', content: 'Complete upload content.' },
    'Upload cloud file',
  ],
  [
    'connections_upload_file',
    { fileId: 'existing-file', name: 'report.txt', content: 'Replacement content.' },
    'Replace cloud file contents',
  ],
  [
    'connections_send_message',
    { teamId: 'chosen-team', channelId: 'chosen-channel', body: 'Full Teams message.' },
    'Send Teams message',
  ],
])(
  'shows the complete %s mutation and a verified account identity before any decision',
  async (tool, input, label) => {
    window.nawaConnections = {
      get: vi.fn(async () => ({
        accounts: [
          { id: 'other-account', email: 'wrong@example.test', displayName: 'Wrong account' },
          { id: 'chosen-account', email: 'sender@example.test', displayName: 'Work account' },
        ],
      })),
      onChanged: vi.fn(() => () => {}),
    } as unknown as ConnectionsApi
    const service =
      tool === 'connections_send_message'
        ? 'teams'
        : tool === 'connections_upload_file'
          ? 'onedrive'
          : 'outlook'
    const approval = request(tool as string, {
      accountId: 'chosen-account',
      service,
      ...(input as Record<string, unknown>),
    })
    await render(approval)
    expect(host.querySelector('strong')?.textContent).toBe(label)
    expect(host.querySelector('.pi-approval-target')?.textContent).toBe(
      `${service} / chosen-account`,
    )
    expect(host.querySelector('.pi-approval-account')?.textContent).toContain(
      'Work account · sender@example.test',
    )
    expect(host.textContent).not.toContain('wrong@example.test')
    expect(host.querySelector('.pi-approval-folder')).toBeNull()
    expect(host.querySelector('details')?.open).toBe(true)
    expect(host.querySelector('details pre')?.textContent).toBe(approval.details)
    expect(onDecision).not.toHaveBeenCalled()
  },
)

it('keeps the exact connected account visible when a friendly account lookup is unavailable', async () => {
  window.nawaConnections = {
    get: vi.fn(async () => {
      throw new Error('Unavailable')
    }),
    onChanged: vi.fn(() => () => {}),
  } as unknown as ConnectionsApi
  const approval = request('connections_send_message', {
    accountId: 'explicit-account',
    service: 'teams',
    chatId: 'destination-chat',
    body: 'Exact body',
  })
  await render(approval)
  expect(host.querySelector('.pi-approval-target')?.textContent).toBe('teams / explicit-account')
  expect(host.querySelector('details pre')?.textContent).toBe(approval.details)
  expect(host.querySelector('details')?.open).toBe(true)
  expect(onDecision).not.toHaveBeenCalled()
})

it.each([
  { id: 'unknown', tool: 'custom_action', details: '{"path":"report.md","delete":true}' },
  { id: 'prototype-name', tool: 'constructor', details: '{"path":"report.md"}' },
  { id: 'malformed', tool: 'read', details: 'Unparsed request details' },
  { id: 'extra', tool: 'bash', details: '{"command":"echo ready","extra":"review this too"}' },
])('keeps unfamiliar request fields visible ($id)', async (approval) => {
  await render(approval)
  expect(host.querySelector('details')?.open).toBe(true)
  expect(host.querySelector('details pre')?.textContent).toBe(approval.details)
  expect(onDecision).not.toHaveBeenCalled()
})

it('localizes the action while isolating the exact tool and request text', async () => {
  await act(async () =>
    root.render(
      createElement(LocaleProvider, {
        initial: 'ar',
        children: createElement(AgentToolApproval, {
          approval: request('web_search', { query: 'تقرير المبيعات' }),
          cwd: '/project',
          onDecision,
          onError,
        }),
      }),
    ),
  )
  expect(host.querySelector('strong')?.textContent).not.toBe('Search the web')
  expect(host.querySelector('.pi-approval-target')?.textContent).toBe('تقرير المبيعات')
  expect(host.querySelector('code')?.getAttribute('dir')).toBe('ltr')
  expect(host.querySelector('details pre')?.getAttribute('dir')).toBe('ltr')
})

it('offers a distinct opt-in control with the task limit and emergency shortcut', async () => {
  const approval = request('mcp_call_tool', { server: 'desktop', tool: 'Snapshot', arguments: {} })
  await render(approval)
  expect(host.querySelector('.pi-desktop-grant')).toBeNull()
  await render({
    ...approval,
    desktopAccess: { server: 'desktop', limit: 12, shortcut: 'Esc' },
  })
  const grant = host.querySelector('.pi-desktop-grant')!
  expect(grant.textContent).toContain('12')
  expect(grant.textContent).toContain('Esc')
  await act(async () => grant.querySelector('button')!.click())
  expect(onDecision).toHaveBeenCalledWith(true, 'computer')
})
