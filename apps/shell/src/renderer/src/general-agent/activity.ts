import type { AgentChat, AgentEntry } from '../../../shared/general-agent-api'
import type { ActivityStep, ChatActivity } from '../../../shared/chat-activity'
import { knownModelRecoveries, summarizeAgentOutcome } from '../../../shared/general-agent-outcome'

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
    const recovered = knownModelRecoveries(entries)
    const steps: ActivityStep[] = []
    const messages: AgentEntry[] = []
    for (const entry of entries) {
      if (entry.role === 'user') continue
      if (entry.role !== 'tool' && entry.role !== 'model') {
        messages.push(entry)
        continue
      }
      const step = entry.activity
      const tool = entry.tool || 'Pi'
      steps.push({
        id: entry.id,
        tool,
        kind: entry.role === 'model' ? 'model' : 'tool',
        summary: entry.role === 'model' ? 'Model response' : (summaries[tool] ?? tool),
        status:
          step?.decision === 'denied' || step?.decision === 'cancelled'
            ? 'cancelled'
            : (step?.status ?? 'incomplete'),
        decision: step?.decision,
        revision: step?.revision,
        policyApproval: step?.policyApproval,
        action: step?.action,
        retry: entry.role === 'model' ? step?.retry : undefined,
        recoveredBy: recovered.get(entry.id),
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
        lifecycleKnown: active || meta?.status !== undefined,
        taskOutcome: active
          ? summarizeAgentOutcome(entries)
          : (meta?.outcome ?? summarizeAgentOutcome(entries)),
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
