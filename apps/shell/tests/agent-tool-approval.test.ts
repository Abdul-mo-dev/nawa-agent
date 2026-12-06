/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentApproval } from '../src/shared/general-agent-api'
import { AgentToolApproval } from '../src/renderer/src/general-agent/AgentToolApproval'
import { LocaleProvider } from '../src/renderer/src/locale'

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
  { id: 'unknown', tool: 'custom_action', details: '{"path":"report.md","delete":true}' },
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
