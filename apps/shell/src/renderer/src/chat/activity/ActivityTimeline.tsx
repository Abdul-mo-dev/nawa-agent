// Modified for Nawa: product branding and upgrade compatibility.
import { memo, useEffect, useState } from 'react'
import { activitySteps } from '../../../../application/activity/model'
import type { ActivityStep, ChatActivity } from '../../../../shared/chat-activity'
import type { LoadStepDetails, StepDetails } from '../../../../application/activity/model'
import { AiTypingIndicator } from '@nawa/ui'
import { useSidebarText } from '../../explorer/sidebar-i18n'
import { useI18n } from '../../locale'
import { agentTaskLabels } from '../../i18n/strings-general-agent-task'
import { chatUxLabels } from '../../i18n/strings-chat-ux'
import { agentOutcomeLabels } from '../../i18n/strings-agent-outcome'
import { AgentTaskContextDetails } from '../../general-agent/AgentTaskContext'
import { AgentOutcomeSummary } from './AgentOutcomeSummary'
import { ArtifactResults, useArtifactResults } from '../results/ArtifactResults'
import { agentResultsLabels } from '../../i18n/strings-agent-results'
import './activity.css'

const elapsed = (start: number, end: number) => {
  if (end - start < 1000) return `${Math.max(0, Math.round(end - start))}ms`
  const seconds = Math.max(0, Math.round((end - start) / 1000))
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}
const filename = (path: string) => path.replace(/\\/g, '/').split('/').pop() || path

const labels = {
  running: 'Running',
  waiting: 'Waiting for you',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Stopped',
  incomplete: 'Incomplete',
  skipped: 'Not needed',
}
const marks = {
  running: '',
  waiting: '◷',
  completed: '✓',
  failed: '!',
  cancelled: '−',
  incomplete: '…',
  skipped: '−',
}

const Step = memo(function Step({
  step,
  now,
  loadDetails,
}: {
  step: ActivityStep
  now: number
  loadDetails?: LoadStepDetails
}) {
  const { s } = useSidebarText()
  const { lang } = useI18n()
  const taskLabels = agentTaskLabels(lang)
  const outcomeLabels = agentOutcomeLabels(lang)
  const [open, setOpen] = useState(false)
  const [details, setDetails] = useState<StepDetails>()
  const [failure, setFailure] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!open || !loadDetails) return
    let current = true
    setFailure(false)
    void loadDetails(step.id).then(
      (value) => {
        if (current) setDetails(value)
      },
      () => {
        if (current) setFailure(true)
      },
    )
    return () => {
      current = false
    }
  }, [open, loadDetails, step.id, step.revision, step.status, attempt])
  const status =
    step.decision === 'denied'
      ? s('Denied')
      : step.recoveredBy
        ? outcomeLabels.recovered
        : s(labels[step.status])
  const guardedSummaries: Record<string, string> = {
    read_in_scope: taskLabels.readInScope,
    list_in_scope: taskLabels.listInScope,
    mcp_read_result: taskLabels.readMcpResult,
    mcp_search_result: taskLabels.searchMcpResult,
  }
  const guardedSummary = guardedSummaries[step.tool]
  const input = details?.input ?? step.input
  const output = details?.output ?? step.output
  return (
    <li
      className={`directory-step is-${step.status}${step.recoveredBy ? ' is-recovered' : ''}${step.decision === 'denied' ? ' is-denied' : ''}${step.parentId ? ' is-child' : ''}`}
      data-recovered-by={step.recoveredBy}
    >
      <span className="directory-step-mark" aria-hidden="true">
        {step.status === 'running' ? (
          <span className="activity-running-mark" />
        ) : step.recoveredBy ? (
          '↻'
        ) : step.decision === 'denied' ? (
          '⊘'
        ) : (
          marks[step.status]
        )}
      </span>
      <div className="directory-step-body">
        <details
          onToggle={(event) => {
            if (event.target === event.currentTarget) setOpen(event.currentTarget.open)
          }}
        >
          <summary>
            <span className="directory-step-title">
              {step.action
                ? outcomeLabels[step.action.kind]
                : step.tool === 'model_request'
                  ? outcomeLabels.modelResponse
                  : (guardedSummary ?? s(step.summary || step.tool))}
              {step.action?.target && (
                <>
                  {' '}
                  · <bdi>{step.action.target}</bdi>
                </>
              )}
            </span>
            <span className="directory-step-state">{status}</span>
            {step.startedAt !== undefined &&
              (step.finishedAt !== undefined ||
                step.status === 'running' ||
                step.status === 'waiting') && (
                <span className="directory-step-time" aria-hidden="true">
                  {elapsed(step.startedAt, step.finishedAt ?? now)}
                </span>
              )}
          </summary>
          <div className="directory-step-meta">
            {step.decision === 'approved' && (
              <span>{step.policyApproval ? taskLabels.allowedByPolicy : s('Approved')}</span>
            )}
            <code>{step.tool}</code>
            {step.kind === 'native' && <span>{s('Native editor')}</span>}
          </div>
          {step.retry && (
            <div className="agent-model-retry" data-retry-of={step.retry.of}>
              <p>
                {step.retry.reason === 'context-recovery'
                  ? outcomeLabels.retryContext
                  : outcomeLabels.retryProvider}
              </p>
              <span>
                {outcomeLabels.retryOf} · <code>{step.retry.of}</code>
              </span>
            </div>
          )}
          {step.policyApproval && (
            <p className="agent-policy-receipt">
              <bdi>{step.policyApproval.root}</bdi>
            </p>
          )}
          {!!step.targets.length && (
            <ul className="directory-step-targets">
              {step.targets.map((path) => (
                <li key={path}>
                  <bdi>{path}</bdi>
                </li>
              ))}
            </ul>
          )}
          {step.facts && (
            <details className="directory-step-data">
              <summary>{s('Operation summary')}</summary>
              <pre dir="auto">{JSON.stringify(step.facts, null, 2)}</pre>
            </details>
          )}
          {loadDetails && open && !details && !failure && <p role="status">{s('Loading…')}</p>}
          {failure && (
            <p role="alert">
              {s('Could not load tool details.')}{' '}
              <button type="button" onClick={() => setAttempt((n) => n + 1)}>
                {s('Retry')}
              </button>
            </p>
          )}
          {input && (
            <details className="directory-step-data">
              <summary>{s('Tool arguments')}</summary>
              <pre dir="auto">{input}</pre>
            </details>
          )}
          {output && (
            <details className="directory-step-data">
              <summary>{s('Result details')}</summary>
              <pre dir="auto">{output}</pre>
            </details>
          )}
        </details>
        {!!step.targets.length && !step.action?.target && (
          <div className="directory-step-files" title={step.targets.join('\n')}>
            {step.targets.map(filename).join(' · ')}
          </div>
        )}
      </div>
    </li>
  )
})

export const ActivityTimeline = memo(function ActivityTimeline({
  activity,
  onReview,
  loadDetails,
}: {
  activity: ChatActivity
  loadDetails?: LoadStepDetails
  onReview?: () => void
}) {
  const { s } = useSidebarText()
  const { lang } = useI18n()
  const taskLabels = agentTaskLabels(lang)
  const ux = chatUxLabels(lang)
  const outcomeLabels = agentOutcomeLabels(lang)
  const results = useArtifactResults()
  const resultLabels = agentResultsLabels(lang)
  const [expanded, setExpanded] = useState(false)
  const [now, setNow] = useState(Date.now())
  const [copy, setCopy] = useState('')
  const running = activity.status === 'running' || activity.status === 'waiting'
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  const failures = activity.steps.filter(
    (step) => step.status === 'failed' && !step.recoveredBy,
  ).length
  const steps = activitySteps(activity)
  const open = expanded
  const outcomeLabel =
    activity.taskOutcome && !running
      ? `${activity.lifecycleKnown === false ? outcomeLabels.unavailable : activity.status === 'completed' ? outcomeLabels.finished : activity.status === 'failed' ? outcomeLabels.failed : activity.status === 'cancelled' ? outcomeLabels.stopped : outcomeLabels.incomplete} · ${outcomeLabels.unverified}`
      : undefined
  const label =
    activity.status === 'incomplete'
      ? 'Incomplete'
      : activity.status === 'failed'
        ? 'Request failed'
        : activity.status === 'cancelled'
          ? 'Stopped'
          : activity.status === 'waiting'
            ? 'Waiting for you'
            : running
              ? 'Working'
              : 'Worked'
  // File checks and model setup belong to diagnostics, not a premature answer.
  // Show the native file-chat thinking indicator until a tool starts.
  const showActivity =
    !!activity.taskOutcome ||
    !!activity.taskContext ||
    activity.status === 'waiting' ||
    failures > 0 ||
    steps.visible.length > 0
  const copyDetails = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(activity, null, 2))
      setCopy('Copied')
    } catch {
      setCopy('Could not copy. Select details below.')
    }
  }
  if (!showActivity)
    return running ? (
      <div className="directory-thinking">
        <AiTypingIndicator label={s('Thinking…')} />
      </div>
    ) : null
  return (
    <section
      ref={results?.anchorRef}
      className="directory-activity"
      aria-label={s('Request activity')}
    >
      <div className="directory-activity-heading">
        <button
          type="button"
          className="directory-activity-toggle"
          aria-expanded={open}
          onClick={() => {
            setExpanded(!open)
            results?.setExpanded(!open)
          }}
        >
          <span className={`directory-activity-indicator is-${activity.status}`} aria-hidden="true">
            {activity.status === 'running' ? (
              <span className="activity-running-mark" />
            ) : activity.taskOutcome && activity.status === 'completed' ? (
              '·'
            ) : (
              marks[activity.status]
            )}
          </span>
          <span>
            {outcomeLabel ? (
              outcomeLabel
            ) : steps.visible.length ? (
              <>
                {s(label)} ·{' '}
                {steps.visible.length === 1
                  ? s('1 step')
                  : s('{count} steps', { count: steps.visible.length })}
              </>
            ) : activity.status === 'completed' ? (
              taskLabels.taskDetails
            ) : (
              s(label)
            )}
          </span>
          {!!results?.count && (
            <span>{resultLabels.count.replace('{count}', String(results.count))}</span>
          )}
          {activity.startedAt !== undefined && (activity.finishedAt !== undefined || running) && (
            <time aria-hidden="true">
              {elapsed(activity.startedAt, activity.finishedAt ?? now)}
            </time>
          )}
          <span className={`directory-activity-caret${open ? ' is-open' : ''}`} aria-hidden="true">
            ›
          </span>
        </button>
        {!!failures && !activity.taskOutcome && (
          <div className="directory-activity-errors">
            {ux.toolErrors.replace('{count}', String(failures))}
          </div>
        )}
        {onReview && (
          <button
            type="button"
            className="ws-chat-close directory-activity-review"
            onClick={onReview}
          >
            {s('Review action')}
          </button>
        )}
      </div>
      {activity.taskOutcome && (
        <AgentOutcomeSummary outcome={activity.taskOutcome} status={activity.status} />
      )}
      {open && (
        <div className="directory-activity-content">
          <ArtifactResults />
          {activity.taskOutcome && !running && (
            <p className="agent-outcome-verification">{outcomeLabels.verificationNote}</p>
          )}
          {!activity.taskContext && (
            <div className="directory-activity-context">
              <span>{activity.model || s('Default')}</span>
              {activity.scope ? (
                activity.scope.cwd && (
                  <span>
                    {s('Working folder')} · <bdi>{activity.scope.cwd}</bdi>
                  </span>
                )
              ) : (
                <span>{s('{count} selected files', { count: activity.selectedFiles })}</span>
              )}
            </div>
          )}
          <ol className="directory-activity-steps">
            {steps.visible.map((step) => (
              <Step
                key={step.id}
                step={step}
                now={step.finishedAt ?? now}
                loadDetails={loadDetails}
              />
            ))}
          </ol>
          {!!activity.omitted && (
            <p>{s('{count} earlier steps omitted', { count: activity.omitted })}</p>
          )}
          {activity.taskContext && (
            <details className="directory-activity-configuration">
              <summary>{ux.configuration}</summary>
              <AgentTaskContextDetails context={activity.taskContext} />
            </details>
          )}
          <details className="directory-activity-debug">
            <summary>{s('Debug details')}</summary>
            <p>
              {s('Local, bounded tool details. May include file content. Review before sharing.')}
            </p>
            <button type="button" className="ws-chat-close" onClick={() => void copyDetails()}>
              {s('Copy diagnostics')}
            </button>
            {copy && <span role="status">{s(copy)}</span>}
            <pre dir="ltr">
              {JSON.stringify(
                {
                  requestId: activity.id,
                  model: activity.model,
                  ...(activity.scope
                    ? { workingFolder: activity.scope.cwd }
                    : { selectedFiles: activity.selectedFiles }),
                  startedAt:
                    activity.startedAt === undefined
                      ? undefined
                      : new Date(activity.startedAt).toISOString(),
                  status: activity.status,
                },
                null,
                2,
              )}
            </pre>
            {!!steps.diagnostic.length && (
              <>
                <p>{s('Technical steps')}</p>
                <ol className="directory-activity-skipped">
                  {steps.diagnostic.map((step) => (
                    <Step
                      key={step.id}
                      step={step}
                      now={step.finishedAt ?? now}
                      loadDetails={loadDetails}
                    />
                  ))}
                </ol>
              </>
            )}
            {!!steps.skipped.length && (
              <>
                <p>{s('Skipped preparation')}</p>
                <ol className="directory-activity-skipped">
                  {steps.skipped.map((step) => (
                    <Step
                      key={step.id}
                      step={step}
                      now={step.finishedAt ?? now}
                      loadDetails={loadDetails}
                    />
                  ))}
                </ol>
              </>
            )}
          </details>
        </div>
      )}
    </section>
  )
})
