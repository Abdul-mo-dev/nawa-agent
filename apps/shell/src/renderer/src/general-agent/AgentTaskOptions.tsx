import { useCallback, useEffect, useRef, useState } from 'react'
import type { Lang } from '@nawa/i18n'
import {
  ChatComposerMenu,
  ChatSkillsMenu,
  subscribeModelSettingsRefresh,
  type ChatSkillsDraft,
} from '@nawa/ui'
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
  skillDraft,
}: {
  lang: Lang
  modelId: string
  loadSettings(): Promise<AiSettings>
  value: AgentTaskPreferences
  onChange(update: Partial<AgentTaskPreferences>): void
  workingFolder?: string | null
  disabled?: boolean
  onOpenModels?: () => void
  skillDraft?: ChatSkillsDraft
}) {
  const t = agentTaskLabels(lang)
  const [levels, setLevels] = useState<AiReasoningSelection[]>(['default'])
  const [error, setError] = useState(false)
  const [reasoningReset, setReasoningReset] = useState(false)
  const [skillsExpanded, setSkillsExpanded] = useState(false)
  const generation = useRef(0)
  const current = useRef({ value, onChange, disabled, modelId })
  current.current = { value, onChange, disabled, modelId }
  const refresh = useCallback(async () => {
    if (current.current.disabled || current.current.modelId !== modelId) return
    const ticket = ++generation.current
    try {
      const settings = applyChatModel(await loadSettings(), modelId)
      const config = settings.providers?.[settings.provider]
      const supported = config
        ? reasoningSelectionsFor(settings.provider, config)
        : (['default'] as AiReasoningSelection[])
      if (
        ticket !== generation.current ||
        current.current.disabled ||
        current.current.modelId !== modelId
      )
        return
      setLevels(supported)
      setError(false)
      if (!supported.includes(current.current.value.reasoning)) {
        setReasoningReset(true)
        current.current.onChange({ reasoning: 'default' })
      }
    } catch {
      if (
        ticket === generation.current &&
        !current.current.disabled &&
        current.current.modelId === modelId
      ) {
        setLevels(['default'])
        setError(true)
      }
    }
  }, [loadSettings, modelId])
  useEffect(() => {
    void refresh()
    const unsubscribe = subscribeModelSettingsRefresh(() => void refresh())
    return () => {
      generation.current = generation.current + 1
      unsubscribe()
    }
  }, [refresh, disabled])
  useEffect(() => {
    if (value.reasoning !== 'default') setReasoningReset(false)
  }, [value.reasoning])
  const overrides = [
    value.reasoning !== 'default' && `${t.reasoning}: ${t[value.reasoning]}`,
    !value.projectInstructions && t.instructionsOff,
    value.approvalMode === 'scoped-read' && t.scopedRead,
  ].filter(Boolean)
  const label = skillDraft ? t.tools : t.settings
  const hasChoices = overrides.length > 0 || !!skillDraft?.selected.length
  return (
    <>
      <ChatComposerMenu
        lang={lang}
        label={label}
        summary={skillDraft?.selected.length ? `${label} (${skillDraft.selected.length})` : label}
        className={hasChoices ? 'has-custom-options' : ''}
        description={
          [
            ...overrides,
            skillDraft?.selected.length && `${t.skills}: ${skillDraft.selected.length}`,
          ]
            .filter(Boolean)
            .join(' · ') || label
        }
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
        {(closeMenu) => (
          <>
            {skillDraft?.available && (
              <details
                className="agent-task-skills"
                open={skillsExpanded}
                onToggle={(event) => setSkillsExpanded(event.currentTarget.open)}
              >
                <summary>
                  {t.skills}
                  {skillDraft.selected.length ? ` (${skillDraft.selected.length})` : ''}
                </summary>
                {skillsExpanded && (
                  <ChatSkillsMenu draft={skillDraft} lang={lang} disabled={disabled} embedded />
                )}
              </details>
            )}
            <fieldset disabled={disabled} className="agent-task-fields">
              <legend>{t.settings}</legend>
              <label>
                <span>{t.reasoning}</span>
                <select
                  aria-label={t.reasoning}
                  value={value.reasoning}
                  onChange={(event) => {
                    setReasoningReset(false)
                    onChange({ reasoning: event.target.value as AiReasoningSelection })
                  }}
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
              {error && onOpenModels && (
                <button
                  type="button"
                  className="ws-chat-close"
                  onClick={() => {
                    closeMenu()
                    onOpenModels()
                  }}
                >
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

            {reasoningReset && (
              <p className="agent-task-options-notice" role="status">
                {t.reasoningReset}
              </p>
            )}
          </>
        )}
      </ChatComposerMenu>
    </>
  )
}
