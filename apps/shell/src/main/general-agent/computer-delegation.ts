import type { PiTurn, PiApproval } from './pi'
import type { AgentMcpServer } from './mcp-config'
import { permitsTool } from './computer-use'

type Host = NonNullable<PiTurn['hostTools']>
export type ComputerHost = Host & { resetComputerEvidence(): void }
const computerTools = ['mcp_list_tools', 'mcp_call_tool', 'mcp_read_result', 'mcp_search_result']

// Use the owning task's transport, lease and action counters. Never pass a general
// MCP search, result handle or server list through to a delegated model.
export function computerDelegation(host: ComputerHost, servers: AgentMcpServer[]) {
  const targets = new Map(servers.filter((s) => s.computer).map((s) => [s.name, s]))
  const results = new Set<string>()
  const definitions = host.definitions
    .filter((t) => computerTools.includes(t.name))
    .map((t) => {
      if (t.name !== 'mcp_list_tools' && t.name !== 'mcp_call_tool') return t
      const params = t.parameters as { properties: Record<string, unknown> }
      const list = t.name === 'mcp_list_tools'
      return {
        ...t,
        parameters: {
          ...params,
          properties: {
            ...params.properties,
            server: { type: 'string', enum: [...(list ? ['*'] : []), ...targets.keys()] },
            ...(list && { kind: { type: 'string', enum: ['tools', 'search'] } }),
          },
        },
      }
    })
  function accepts({ name, input }: PiApproval) {
    if (!definitions.some((d) => d.name === name)) return false
    if (name === 'mcp_read_result' || name === 'mcp_search_result')
      return typeof input.resultId === 'string' && results.has(input.resultId)
    const target = typeof input.server === 'string' && targets.get(input.server)
    if (name === 'mcp_call_tool')
      return !!target && typeof input.tool === 'string' && permitsTool(target, input.tool)
    if (input.kind && input.kind !== 'search' && input.kind !== 'tools') return false
    if (input.server === '*' || input.server === undefined)
      return !input.query && !input.tool && input.kind !== 'search'
    return (
      !!target &&
      (!input.tool || (typeof input.tool === 'string' && permitsTool(target, input.tool)))
    )
  }
  const tools: Host = {
    definitions,
    async execute(call, signal) {
      if (!accepts(call)) throw new Error('Outside the permitted computer tool selection.')
      const result = await host.execute(call, signal)
      if (call.name === 'mcp_list_tools' && (!call.input.server || call.input.server === '*')) {
        const { servers } = JSON.parse(typeof result === 'string' ? result : result.text)
        return JSON.stringify({
          servers: servers.filter((s: { name: string }) => targets.has(s.name)),
        })
      }
      if (call.name === 'mcp_call_tool') {
        const receipt = JSON.parse(typeof result === 'string' ? result : result.text)
        if (typeof receipt.resultId === 'string') results.add(receipt.resultId)
      }
      return result
    },
  }
  return { tools, accepts, reset: () => host.resetComputerEvidence() }
}
