import type { AgentChat, AgentEntry } from '../../../shared/general-agent-api'
import type { ActivityStep, ChatActivity } from '../../../shared/chat-activity'

const summaries: Record<string, string> = {
  bash: 'Run command',
  powershell: 'Run PowerShell command',
  ls: 'List directory',
  read: 'Read file',
  read_in_scope: 'Read file',
  list_in_scope: 'List directory',
  write: 'Write file',
  edit: 'Edit file',
  web_search: 'Search the web',
  web_fetch: 'Read web page',
  mcp_list_tools: 'Discover MCP tools',
  mcp_call_tool: 'Call MCP tool',
}

interface AgentTurn {
  id: string
  user?: AgentEntry
  activity: ChatActivity
  messages: AgentEntry[]
}

export function agentTurns(chat: AgentChat): AgentTurn[] {
  const groups: AgentEntry[][] = []
  for (const entry of chat.entries) {
    if (!groups.length || entry.role === 'user') groups.push([])
    groups[groups.length - 1].push(entry)
  }
  return groups.map((entries, index) => {
    const user = entries[0].role === 'user' ? entries[0] : undefined
    const active = chat.running && index === groups.length - 1
    const meta = user?.activity
    const steps: ActivityStep[] = []
    const messages: AgentEntry[] = []
    for (const entry of entries) {
      if (entry.role === 'user') continue
      if (entry.role !== 'tool') {
        messages.push(entry)
        continue
      }
      const step = entry.activity
      const tool = entry.tool || 'Pi'
      steps.push({
        id: entry.id,
        tool,
        kind: 'tool',
        summary: summaries[tool] ?? tool,
        status:
          step?.decision === 'denied' || step?.decision === 'cancelled'
            ? 'cancelled'
            : (step?.status ?? 'incomplete'),
        decision: step?.decision,
        revision: step?.revision,
        policyApproval: step?.policyApproval,
        startedAt: step?.startedAt,
        finishedAt: step?.finishedAt,
        targets: step?.targets ?? [],
      })
    }
    const id = entries[0].id
    return {
      id,
      user,
      messages,
      activity: {
        id,
        model: meta?.model ?? '',
        taskContext: meta?.context,
        scope: { kind: 'workingFolder', cwd: meta?.cwd },
        startedAt: meta?.startedAt,
        finishedAt: meta?.finishedAt,
        status: active
          ? chat.approvals.length
            ? 'waiting'
            : 'running'
          : (meta?.status ?? 'incomplete'),
        steps,
        omitted: 0,
      },
    }
  })
}
