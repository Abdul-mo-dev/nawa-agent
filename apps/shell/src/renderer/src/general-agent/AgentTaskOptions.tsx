import { useCallback, useEffect, useRef, useState } from 'react'
import type { Lang } from '@nawa/i18n'
import { ChatComposerMenu } from '@nawa/ui'
import {
  applyChatModel,
  reasoningSelectionsFor,
  type AiReasoningSelection,
  type AiSettings,
} from '@nawa/ai-provider/browser'
import type { AgentTaskOptions } from '../../../shared/general-agent-context'
import { agentTaskLabels } from '../i18n/strings-general-agent-task'
import './agent-task.css'

export type AgentTaskPreferences = Required<
  Pick<AgentTaskOptions, 'reasoning' | 'projectInstructions' | 'approvalMode'>
>
export const DEFAULT_AGENT_TASK_PREFERENCES: AgentTaskPreferences = {
  reasoning: 'default',
  projectInstructions: true,
  approvalMode: 'ask',
}

export function AgentTaskOptionsMenu({
  lang,
  modelId,
  loadSettings,
  value,
  onChange,
  workingFolder,
  disabled,
  onOpenModels,
}: {
  lang: Lang
  modelId: string
  loadSettings(): Promise<AiSettings>
  value: AgentTaskPreferences
  onChange(update: Partial<AgentTaskPreferences>): void
  workingFolder?: string | null
  disabled?: boolean
  onOpenModels?: () => void
}) {
  const t = agentTaskLabels(lang)
  const [levels, setLevels] = useState<AiReasoningSelection[]>(['default'])
  const [error, setError] = useState(false)
  const generation = useRef(0)
  const current = useRef({ value, onChange })
  current.current = { value, onChange }
  const refresh = useCallback(async () => {
    const ticket = ++generation.current
    try {
      const settings = applyChatModel(await loadSettings(), modelId)
      const config = settings.providers?.[settings.provider]
      const supported = config
        ? reasoningSelectionsFor(settings.provider, config)
        : (['default'] as AiReasoningSelection[])
      if (ticket !== generation.current) return
      setLevels(supported)
      setError(false)
      if (!supported.includes(current.current.value.reasoning))
        current.current.onChange({ reasoning: 'default' })
    } catch {
      if (ticket === generation.current) {
        setLevels(['default'])
        setError(true)
      }
    }
  }, [loadSettings, modelId])
  useEffect(() => {
    void refresh()
    const focus = () => void refresh()
    window.addEventListener('focus', focus)
    return () => {
      generation.current = generation.current + 1
      window.removeEventListener('focus', focus)
    }
  }, [refresh])
  return (
    <ChatComposerMenu
      lang={lang}
      label={t.settings}
      summary={value.reasoning === 'default' ? t.settings : `${t.settings} · ${t[value.reasoning]}`}
      disabled={disabled}
      onOpen={() => void refresh()}
      panelClassName="agent-task-options"
      icon={
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path d="M2 4h12M2 8h12M2 12h12M5 2v4M11 6v4M7 10v4" />
        </svg>
      }
    >
      <fieldset disabled={disabled} className="agent-task-fields">
        <label>
          <span>{t.reasoning}</span>
          <select
            aria-label={t.reasoning}
            value={value.reasoning}
            onChange={(event) =>
              onChange({ reasoning: event.target.value as AiReasoningSelection })
            }
          >
            {!levels.includes(value.reasoning) && (
              <option value={value.reasoning} disabled>
                {t[value.reasoning]}
              </option>
            )}
            {levels.map((level) => (
              <option key={level} value={level}>
                {t[level]}
              </option>
            ))}
          </select>
        </label>
        <p>{t.supportedHint}</p>
        {error && <p role="status">{t.modelError}</p>}
        {onOpenModels && (
          <button type="button" className="ws-chat-close" onClick={onOpenModels}>
            {t.modelSettings}
          </button>
        )}
        <label className="agent-task-checkbox">
          <input
            type="checkbox"
            checked={value.projectInstructions}
            onChange={(event) => onChange({ projectInstructions: event.target.checked })}
          />
          <span>{t.projectInstructions}</span>
        </label>
        <p>{t.instructionsHint}</p>
        <label>
          <span>{t.approvals}</span>
          <select
            aria-label={t.approvals}
            value={value.approvalMode}
            onChange={(event) =>
              onChange({
                approvalMode: event.target.value === 'scoped-read' ? 'scoped-read' : 'ask',
              })
            }
          >
            <option value="ask">{t.ask}</option>
            <option value="scoped-read">{t.scopedRead}</option>
          </select>
        </label>
        {value.approvalMode === 'scoped-read' ? (
          <>
            <p>
              {t.readHint} <bdi>{workingFolder || t.privateFolder}</bdi>
            </p>
            <p>{t.scopeHint}</p>
          </>
        ) : (
          <p>{t.askHint}</p>
        )}
      </fieldset>
    </ChatComposerMenu>
  )
}
