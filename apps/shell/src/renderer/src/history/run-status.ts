import type { AgentChatSummary } from '../../../shared/general-agent-api'

const labels: Record<NonNullable<AgentChatSummary['runState']>, string> = {
  running: 'Response in progress',
  waiting: 'Approval needed',
  saving: 'Saving conversation',
  'save-failed': 'Save needs attention',
}

/** Both history surfaces describe the same persisted and active run states. */
export function historyRunStatusLabel(status: AgentChatSummary['runState']): string | undefined {
  return status ? labels[status] : undefined
}
