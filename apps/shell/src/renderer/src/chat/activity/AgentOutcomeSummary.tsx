import {
  agentOutcomeNeedsAttention,
  type AgentTaskOutcome,
} from '../../../../shared/general-agent-outcome'
import type { ActivityStatus } from '../../../../shared/directory-activity'
import { agentOutcomeLabels } from '../../i18n/strings-agent-outcome'
import { useI18n } from '../../locale'

export function AgentOutcomeSummary({
  outcome,
  status,
}: {
  outcome: AgentTaskOutcome
  status: ActivityStatus
}) {
  const { lang } = useI18n()
  const t = agentOutcomeLabels(lang)
  const attention = [
    [outcome.tools.failed, t.failedTools],
    [outcome.tools.blocked, t.blockedTools],
    [outcome.tools.interrupted, t.interruptedTools],
    [outcome.requests.failed, t.failedRequests],
    [outcome.requests.interrupted, t.interruptedRequests],
  ] as const
  return (
    <div className="agent-outcome-summary">
      {attention
        .filter(([count]) => count > 0)
        .map(([count, label]) => (
          <p className="agent-outcome-attention" key={label}>
            {label.replace('{count}', String(count))}
          </p>
        ))}
      {outcome.requests.recovered > 0 && (
        <p>{t.recoveredRequests.replace('{count}', String(outcome.requests.recovered))}</p>
      )}
      {Object.values(outcome.tools).some((count) => count > 0) &&
        (['failed', 'cancelled', 'incomplete'].includes(status) ||
          agentOutcomeNeedsAttention(outcome)) && (
          <p className="agent-outcome-effects">{t.effectsRemain}</p>
        )}
    </div>
  )
}
