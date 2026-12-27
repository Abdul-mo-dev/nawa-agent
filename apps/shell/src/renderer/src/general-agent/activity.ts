import type { AgentChat, AgentEntry } from '../../../shared/general-agent-api'
import type { ActivityStep, ChatActivity } from '../../../shared/chat-activity'
import { knownModelRecoveries, summarizeAgentOutcome } from '../../../shared/general-agent-outcome'
import type { ChatArtifactReceipt } from '../../../shared/chat-artifacts'

const summaries: Record<string, string> = {
  start_command: 'Start background command',
  command_status: 'Inspect command',
  stop_command: 'Stop command',
  command_log: 'Command log',
  verify_project: 'Run verification',
  save_task_checkpoint: 'Save progress',
  save_project_note: 'Save project note',
  search_project_memory: 'Search project notes',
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
  originUserId?: string
  activity: ChatActivity
  messages: AgentEntry[]
  outputs: ChatArtifactReceipt[]
  outputRevision: string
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
    const outputs: ChatArtifactReceipt[] = []
    const outputVersions: Array<[string, number]> = []
    for (const entry of entries) {
      if (entry.role === 'user') continue
      if (entry.role !== 'tool' && entry.role !== 'model') {
        messages.push(entry)
        continue
      }
      const step = entry.activity
      if (entry.role === 'tool' && step?.outputs?.length) {
        outputs.push(...step.outputs)
        outputVersions.push([entry.id, step.revision ?? 0])
      }
      const tool = entry.tool || 'Pi'
      steps.push({
        id: entry.id,
        tool,
        kind: entry.role === 'model' ? 'model' : 'tool',
        summary:
          entry.role === 'model'
            ? 'Model response'
            : step?.job
              ? 'Command log · ' +
                (step.job.exitCode === null ? step.status : 'exit ' + step.job.exitCode)
              : (summaries[tool] ?? tool),
        status:
          step?.decision === 'denied' || step?.decision === 'cancelled'
            ? 'cancelled'
            : (step?.status ?? 'incomplete'),
        decision: step?.decision,
        commandGrant: step?.commandGrant,
        computerGrant: step?.computerGrant,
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
    const outputTurns = new Set(
      outputs.flatMap((output) =>
        typeof output.turnId === 'string' && /^[\w-]{1,100}$/.test(output.turnId)
          ? [output.turnId]
          : [],
      ),
    )
    const originUserId = user?.id ?? (outputTurns.size === 1 ? [...outputTurns][0] : undefined)
    return {
      id,
      user,
      originUserId,
      messages,
      outputs,
      outputRevision: JSON.stringify(outputVersions),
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
