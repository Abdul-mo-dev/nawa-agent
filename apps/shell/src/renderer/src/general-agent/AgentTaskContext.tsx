import type { AgentContextSource, AgentTaskContext } from '../../../shared/general-agent-context'
import { useI18n } from '../locale'
import { agentTaskLabels } from '../i18n/strings-general-agent-task'
import './agent-task.css'

function ContextSources({
  sources,
  showRequirements = false,
}: {
  sources: AgentContextSource[]
  showRequirements?: boolean
}) {
  const { lang } = useI18n()
  const t = agentTaskLabels(lang)
  return (
    <ul className="agent-task-sources">
      {sources.map((source) => (
        <li key={source.id}>
          <bdi>{source.path ?? source.name}</bdi>
          {source.scope && (
            <span>
              {t.scope}: <bdi>{source.scope}</bdi>
            </span>
          )}
          <code title={`${t.version}: ${source.sha256}`}>{source.sha256.slice(0, 12)}</code>
          {showRequirements && (
            <span className="agent-task-skill-requirements">
              {source.availability ? (
                <>
                  <span className="agent-task-secondary">{t.requiredCapabilities}</span>
                  {source.availability.tools.map(({ name, available }) => (
                    <span key={`tool:${name}`}>
                      {t.tool}: <bdi>{name}</bdi> ·{' '}
                      {available === null ? t.unchecked : available ? t.available : t.unavailable}
                    </span>
                  ))}
                  {source.availability.mcp.map(({ name, available }) => (
                    <span key={`mcp:${name}`}>
                      MCP: <bdi>{name}</bdi> · {available ? t.configured : t.notConfigured}
                    </span>
                  ))}
                  <span className="agent-task-secondary">{t.requirementsHint}</span>
                </>
              ) : (
                <span className="agent-task-secondary">{t.requirementsUnknown}</span>
              )}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Uses the accepted task's durable snapshot; current settings never rewrite historical details. */
export function AgentTaskContextDetails({ context }: { context: AgentTaskContext }) {
  const { lang } = useI18n()
  const t = agentTaskLabels(lang)
  const effective = context.reasoning.effective
  const reasoning =
    effective === 'default'
      ? t.endpoint
      : effective === 'off' || effective === 'low' || effective === 'medium' || effective === 'high'
        ? t[effective]
        : effective
  return (
    <dl className="agent-task-context" aria-label={t.taskDetails}>
      <div>
        <dt>{t.model}</dt>
        <dd>
          <bdi>{context.model.name}</bdi>
          {context.model.name !== context.model.id && (
            <>
              {' '}
              · <bdi>{context.model.id}</bdi>
            </>
          )}
        </dd>
      </div>
      <div>
        <dt>{t.reasoning}</dt>
        <dd>
          {reasoning}{' '}
          <span className="agent-task-secondary">
            ({t.requested}: {t[context.reasoning.requested]})
          </span>
        </dd>
      </div>
      <div>
        <dt>{t.workingFolder}</dt>
        <dd>
          <bdi>{context.cwd}</bdi>
        </dd>
      </div>
      <div>
        <dt>{t.approvals}</dt>
        <dd>{context.approvalMode === 'scoped-read' ? t.scopedRead : t.ask}</dd>
      </div>
      {context.execution &&
        (['requests', 'tokens', 'minutes', 'verify', 'repair'] as const).map((key) =>
          context.execution?.[key] ? (
            <div key={key}>
              <dt>{t[key]}</dt>
              <dd>
                <bdi>{key === 'repair' ? '✓' : String(context.execution[key])}</bdi>
              </dd>
            </div>
          ) : null,
        )}
      <div>
        <dt>{t.skills}</dt>
        <dd>
          {context.skills.length ? (
            <ContextSources sources={context.skills} showRequirements />
          ) : (
            t.none
          )}
        </dd>
      </div>
      <div>
        <dt>{t.instructions}</dt>
        <dd>
          {context.instructions.length ? (
            <ContextSources sources={context.instructions} />
          ) : context.projectInstructions ? (
            t.noInstructions
          ) : (
            t.disabled
          )}
        </dd>
      </div>
      <div>
        <dt>{t.connections}</dt>
        <dd>
          {context.connections.length
            ? context.connections.map((name, index) => (
                <span key={name}>
                  {index > 0 && ' · '}
                  <bdi>{name}</bdi>
                </span>
              ))
            : t.none}
        </dd>
      </div>
    </dl>
  )
}
