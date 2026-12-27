import { describe, expect, it, vi } from 'vitest'
import { computerDelegation } from '../src/main/general-agent/computer-delegation'
import { needsComputerReview } from '../src/main/general-agent/computer-use'
import { decodeAgentTaskOptions } from '../src/shared/general-agent-context'
import type { AgentMcpServer } from '../src/main/general-agent/mcp-config'
import type { PiApproval } from '../src/main/general-agent/pi'

const servers: AgentMcpServer[] = [
  { name: 'other', command: 'unrelated' },
  {
    name: 'work',
    command: 'sample',
    computer: { engine: 'cua', background: true, apps: ['demo'], limit: 10 },
    allowedTools: ['get_window_state'],
  },
]
const signal = new AbortController().signal
function scope() {
  const host = {
    definitions: [
      'mcp_list_tools',
      'mcp_call_tool',
      'mcp_read_result',
      'mcp_search_result',
      'powershell',
      'delegate_task',
    ].map((name) => ({
      name,
      description: name,
      parameters: { properties: { server: { enum: ['other', 'work'] } } },
    })),
    resetComputerEvidence: vi.fn(),
    execute: vi.fn(async (call: PiApproval) =>
      call.name === 'mcp_list_tools'
        ? JSON.stringify({ servers: [{ name: 'work' }, { name: 'other' }] })
        : JSON.stringify({ resultId: 'own' }),
    ),
  }
  return { host, ...computerDelegation(host, servers) }
}
describe('computer delegation', () => {
  it('limits server registration and wildcard discovery to authorized engines', async () => {
    const { tools } = scope()
    expect(tools.definitions.map((t) => t.name)).toEqual([
      'mcp_list_tools',
      'mcp_call_tool',
      'mcp_read_result',
      'mcp_search_result',
    ])
    expect(JSON.stringify(tools.definitions.slice(0, 2))).not.toContain('other')
    expect(
      JSON.parse(
        String(
          await tools.execute(
            { id: 'list', name: 'mcp_list_tools', input: { server: '*' } },
            signal,
          ),
        ),
      ),
    ).toEqual({ servers: [{ name: 'work' }] })
  })
  it.each([
    ['powershell', { command: 'echo' }],
    ['delegate_task', { role: 'computer' }],
    ['mcp_call_tool', { server: 'other', tool: 'read' }],
    ['mcp_call_tool', { server: 'work', tool: 'click' }],
    ['mcp_list_tools', { server: 'work', kind: 'resources' }],
    ['mcp_list_tools', { server: 'other', kind: 'search', query: 'get' }],
    ['mcp_list_tools', { kind: 'search', query: 'get' }],
    ['mcp_list_tools', { server: '*', kind: 'search', query: 'get' }],
    ['mcp_read_result', { resultId: 'parent' }],
    ['mcp_search_result', { resultId: 'parent' }],
  ] as const)('rejects out-of-scope %s %o before approval and at dispatch', async (name, input) => {
    const { host, tools, accepts } = scope()
    const call = { id: 'test', name, input }
    expect(accepts(call)).toBe(false)
    await expect(tools.execute(call, signal)).rejects.toThrow(/permitted/)
    expect(host.execute).not.toHaveBeenCalled()
  })
  it('permits continued reading only for results from this subtask', async () => {
    const { tools, accepts } = scope()
    await tools.execute(
      { name: 'mcp_call_tool', id: 'call', input: { server: 'work', tool: 'get_window_state' } },
      signal,
    )
    const read = { id: 'read', name: 'mcp_read_result', input: { resultId: 'own' } }
    expect(accepts(read)).toBe(true)
    expect(scope().accepts(read)).toBe(false)
  })
  it('requires a fresh decision on sensitive actions and destructive shortcuts', () => {
    expect(needsComputerReview({ requireConfirmation: true })).toBe(true)
    expect(needsComputerReview({ tool: 'hotkey', arguments: { keys: ['Ctrl', 'Enter'] } })).toBe(
      true,
    )
    expect(
      needsComputerReview({
        tool: 'desktop_act',
        arguments: { action: { key: { chord: ['Shift', 'Delete'] } } },
      }),
    ).toBe(true)
    expect(
      needsComputerReview({
        tool: 'desktop_act',
        arguments: { action: { key: { chord: ['Ctrl', 't'] } } },
      }),
    ).toBe(false)
  })
  it('accepts only an optional profile identifier for the delegated model', () => {
    expect(decodeAgentTaskOptions({ computerModelId: 'eyes' }).computerModelId).toBe('eyes')
    for (const computerModelId of [{ apiKey: 'secret' }, '', 'x'.repeat(121)])
      expect(() => decodeAgentTaskOptions({ computerModelId })).toThrow(/computer model/)
  })
})
