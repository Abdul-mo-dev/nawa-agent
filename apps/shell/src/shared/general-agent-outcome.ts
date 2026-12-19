import type { AgentEntry } from './general-agent-api'

/** Only runtime-owned recovery paths may create these links. A similar tool call is not a retry. */
export interface AgentModelRetry {
  of: string
  reason: 'context-recovery' | 'provider-retry'
}

export interface AgentTaskOutcome {
  version: 1
  /** A finished run, successful tool return, or model claim is not independent task verification. */
  verification: 'unverified'
  tools: { completed: number; failed: number; blocked: number; interrupted: number }
  requests: { failed: number; interrupted: number; recovered: number }
}

export interface AgentActionDescriptor {
  kind:
    | 'command'
    | 'readFile'
    | 'listFolder'
    | 'writeFile'
    | 'editFile'
    | 'recordOutput'
    | 'checkOutput'
    | 'delegateTask'
    | 'createDocument'
    | 'readDocument'
    | 'editDocument'
    | 'searchWeb'
    | 'readWeb'
    | 'connectedTool'
    | 'discoverTools'
  /** A bounded, escaped target captured from known argument fields; never a whole payload. */
  target?: string
}

export function agentOutcomeNeedsAttention(outcome?: AgentTaskOutcome): boolean {
  return (
    !!outcome &&
    outcome.tools.failed +
      outcome.tools.blocked +
      outcome.tools.interrupted +
      outcome.requests.failed +
      outcome.requests.interrupted >
      0
  )
}

/** Maps unsuccessful model attempts to an explicitly linked successful attempt in this turn. */
export function knownModelRecoveries(entries: readonly AgentEntry[]): Map<string, string> {
  const receipts = new Map(entries.map((entry, index) => [entry.id, { entry, index }]))
  const recovered = new Map<string, string>()
  for (const [index, entry] of entries.entries()) {
    if (entry.role !== 'model' || entry.activity?.status !== 'completed') continue
    let current = entry
    let position = index
    while (current.activity?.retry) {
      const { of, reason } = current.activity.retry
      if (reason !== 'context-recovery' && reason !== 'provider-retry') break
      const previous = receipts.get(of)
      if (
        !previous ||
        previous.index >= position ||
        previous.entry.role !== 'model' ||
        !['failed', 'incomplete'].includes(previous.entry.activity?.status ?? '')
      )
        break
      recovered.set(of, entry.id)
      current = previous.entry
      position = previous.index
    }
  }
  return recovered
}

/** Counts durable execution evidence without interpreting assistant prose or tool output. */
export function summarizeAgentOutcome(entries: readonly AgentEntry[]): AgentTaskOutcome {
  const recovered = knownModelRecoveries(entries)
  const outcome: AgentTaskOutcome = {
    version: 1,
    verification: 'unverified',
    tools: { completed: 0, failed: 0, blocked: 0, interrupted: 0 },
    requests: { failed: 0, interrupted: 0, recovered: recovered.size },
  }
  for (const entry of entries) {
    const activity = entry.activity
    if (entry.role === 'tool') {
      if (activity?.decision === 'denied') outcome.tools.blocked++
      else if (activity?.decision === 'cancelled') outcome.tools.interrupted++
      else if (activity?.status === 'completed') outcome.tools.completed++
      else if (activity?.status === 'failed') outcome.tools.failed++
      else if (!activity || ['cancelled', 'incomplete'].includes(activity.status))
        outcome.tools.interrupted++
    } else if (entry.role === 'model' && !recovered.has(entry.id)) {
      if (activity?.status === 'failed') outcome.requests.failed++
      else if (!activity || ['cancelled', 'incomplete'].includes(activity.status))
        outcome.requests.interrupted++
    }
  }
  return outcome
}
