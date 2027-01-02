import { computerLabels } from './computer-labels'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Lang } from '@nawa/i18n'
import { FluentIcon, CHAT_LABELS, subscribeModelSettingsRefresh } from '@nawa/ui'
import {
  applyChatModel,
  modelSupportsVision,
  reasoningSelectionsFor,
  type AiReasoningSelection,
  type AiSettings,
} from '@nawa/ai-provider/browser'
import type { AgentTaskOptions } from '../../../shared/general-agent-context'
import type { TaskSummary } from '../../../shared/general-agent-api'
import { agentTaskLabels } from '../i18n/strings-general-agent-task'
import './agent-task.css'

export type AgentTaskPreferences = Required<
  Pick<AgentTaskOptions, 'reasoning' | 'projectInstructions' | 'approvalMode'>
> &
  Pick<AgentTaskOptions, 'execution' | 'computerModelId'>
export const DEFAULT_AGENT_TASK_PREFERENCES: AgentTaskPreferences = {
  reasoning: 'default',
  projectInstructions: true,
  approvalMode: 'ask',
}

export function useAgentTaskControls({
  lang,
  allowComputerModel,
  modelId,
  loadSettings,
  value,
  onChange,
  workingFolder,
  disabled,
  onOpenModels,
  onOpenTask,
}: {
  lang: Lang
  allowComputerModel?: boolean
  modelId: string
  loadSettings(): Promise<AiSettings>
  value: AgentTaskPreferences
  onChange(update: Partial<AgentTaskPreferences>): void
  workingFolder?: string | null
  disabled?: boolean
  onOpenModels?: () => void
  onOpenTask?: (task: TaskSummary) => void
}) {
  const t = agentTaskLabels(lang)
  const computer = computerLabels[lang]
  const [visionProfiles, setVisionProfiles] = useState<{ id: string; name: string }[]>([])
  const [error, setError] = useState(false)
  const [reasoningReset, setReasoningReset] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const [page, setPage] = useState<'settings' | 'tasks'>('settings')
  const settingsLabel = { en: 'Agent settings', ja: 'エージェント設定', ar: 'إعدادات الوكيل' }[lang]
  const closeMenu = () => dialog.current?.close()
  const [tasks, setTasks] = useState<TaskSummary[]>([])
  const [taskError, setTaskError] = useState('')
  const execution = value.execution ?? {}
  const updateExecution = (update: NonNullable<AgentTaskOptions['execution']>) =>
    onChange({ execution: { ...execution, ...update } })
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
      setVisionProfiles(
        (settings.chatModels ?? [])
          .filter((profile) => modelSupportsVision(applyChatModel(settings, profile.id)))
          .map(({ id, name }) => ({ id, name })),
      )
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
  const open = (view: 'settings' | 'tasks') => {
    setPage(view)
    if (view === 'tasks') {
      setTaskError('')
      setTasks([])
      void window.nawaGeneralAgent
        .tasks()
        .then(setTasks)
        .catch(() => setTaskError(CHAT_LABELS[lang].failed))
    } else void refresh()
    dialog.current?.showModal()
  }
  const menuItems = (
    <>
      <button type="button" role="menuitem" disabled={disabled} onClick={() => open('settings')}>
        <FluentIcon name="Options" size={16} />
        {settingsLabel}
      </button>
      {onOpenTask && (
        <button type="button" role="menuitem" disabled={disabled} onClick={() => open('tasks')}>
          <FluentIcon name="History" size={16} />
          {t.tasks}
        </button>
      )}
    </>
  )
  const panel = (
    <dialog
      ref={dialog}
      className="agent-task-options"
      aria-label={page === 'tasks' ? t.tasks : settingsLabel}
    >
      <div className="agent-settings-heading">
        <strong>{page === 'tasks' ? t.tasks : settingsLabel}</strong>
        <button
          type="button"
          className="ws-chat-close"
          aria-label={{ en: 'Close', ar: 'إغلاق', ja: '閉じる' }[lang]}
          onClick={closeMenu}
        >
          ×
        </button>
      </div>
      {page === 'tasks' && onOpenTask ? (
        <div className="agent-task-fields">
          {taskError ? (
            <p role="alert">{taskError}</p>
          ) : !tasks.length ? (
            <p>{t.emptyTasks}</p>
          ) : (
            tasks.map((task) => (
              <button
                className="pi-task-link"
                type="button"
                key={task.id}
                onClick={() => {
                  closeMenu()
                  onOpenTask(task)
                }}
              >
                <strong>{t[task.status]}</strong> · <bdi>{task.title}</bdi>
                <small>
                  <bdi>{task.cwd}</bdi> · {new Date(task.startedAt).toLocaleString()}
                </small>
                {task.checkpoint && (
                  <small>
                    {task.checkpoint.completed}/{task.checkpoint.steps.length} ·{' '}
                    <bdi>{task.checkpoint.note}</bdi>
                  </small>
                )}
              </button>
            ))
          )}
        </div>
      ) : (
        <fieldset disabled={disabled} className="agent-task-fields">
          {allowComputerModel && (visionProfiles.length > 0 || value.computerModelId) && (
            <>
              <label>
                <span>{computer.computerModel}</span>
                <select
                  aria-label={computer.computerModel}
                  value={value.computerModelId ?? ''}
                  onChange={(e) => onChange({ computerModelId: e.target.value || undefined })}
                >
                  <option value="">{computer.inherit}</option>
                  {value.computerModelId &&
                    !visionProfiles.some((p) => p.id === value.computerModelId) && (
                      <option disabled value={value.computerModelId}>
                        {value.computerModelId}
                      </option>
                    )}
                  {visionProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <p>{computer.modelHint}</p>
            </>
          )}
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
          <details className="agent-task-skills">
            <summary>{t.execution}</summary>
            <div className="agent-task-fields">
              {(['requests', 'minutes', 'tokens'] as const).map((key) => (
                <label key={key}>
                  <span>{t[key]}</span>
                  <select
                    aria-label={t[key]}
                    value={execution[key] ?? ''}
                    onChange={(e) =>
                      updateExecution({
                        [key]: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  >
                    <option value="">{t.automatic}</option>
                    {{
                      requests: [12, 24, 60, 120, 180, 300],
                      minutes: [5, 15, 30, 60, 120, 360, 720, 1440],
                      tokens: [4096, 16000, 64000, 128000, 256000, 500000, 1000000],
                    }[key].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <label>
                <span>{t.verify}</span>
                <input
                  type="text"
                  dir="ltr"
                  maxLength={4096}
                  placeholder="npm test"
                  value={execution.verify ?? ''}
                  onChange={(event) => updateExecution({ verify: event.target.value })}
                />
              </label>
              <p>{t.verifyHint}</p>
              <label className="pi-repair">
                <input
                  type="checkbox"
                  disabled={!execution.verify?.trim()}
                  checked={!!execution.repair}
                  onChange={(event) => updateExecution({ repair: event.target.checked })}
                />
                <span>{t.repair}</span>
              </label>
            </div>
          </details>
        </fieldset>
      )}
    </dialog>
  )
  return { menuItems, panel, notice: reasoningReset ? t.reasoningReset : null }
}
