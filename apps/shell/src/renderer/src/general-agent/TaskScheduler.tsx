import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentChatSummary } from '../../../shared/general-agent-api'
import { localMinute, type ScheduledTask, type ScheduleInput } from '../../../shared/task-scheduler'
import { explorerText } from '../explorer/strings'
import { Icon } from '../explorer/Icons'
import { useI18n } from '../locale'
import { schedulerLabels } from './scheduler-labels'
import './task-scheduler.css'

export { schedulerLabels }

interface Props {
  sessions: AgentChatSummary[]
  visible: boolean
  openChat(id: string): void
}

export function TaskScheduler({ sessions, visible, openChat }: Props) {
  const api = window.nawaGeneralAgent
  const { lang, dateLocale } = useI18n()
  const t = schedulerLabels[lang]
  const nav = explorerText(lang)
  const [filter, setFilter] = useState<'allTasks' | 'runningTasks' | 'runHistory'>('allTasks')
  const [tasks, setTasks] = useState<ScheduledTask[]>()
  const [draft, setDraft] = useState<ScheduleInput>()
  const [created, setCreated] = useState<AgentChatSummary>()
  const [deleting, setDeleting] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(0)
  const refresh = useCallback(async () => {
    const token = ++request.current
    try {
      const rows = await api.schedules()
      if (token === request.current) setTasks(rows)
    } catch (err) {
      if (token === request.current) setError(String(err))
    }
  }, [api])

  useEffect(() => {
    if (!visible) return
    void refresh()
    let update: ReturnType<typeof setTimeout> | undefined
    const off = api.onChanged(() => {
      update ??= setTimeout(() => {
        update = undefined
        void refresh()
      }, 300)
    })
    const timer = setInterval(() => void refresh(), 15_000)
    return () => {
      off()
      clearTimeout(update)
      clearInterval(timer)
    }
  }, [api, visible, refresh])

  const perform = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await action()
      setDeleting(undefined)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      await refresh()
      setBusy(false)
    }
  }
  const date = (ms: number) =>
    new Date(ms).toLocaleString(dateLocale, { dateStyle: 'medium', timeStyle: 'short' })
  const begin = (task?: ScheduledTask) => {
    setError('')
    setDeleting(undefined)
    setCreated(undefined)
    setDraft(
      task
        ? {
            id: task.id,
            title: task.title,
            prompt: task.prompt,
            frequency: task.frequency,
            start: task.start,
            chatId: task.chatId,
          }
        : {
            title: '',
            prompt: '',
            frequency: 'once',
            start: localMinute(new Date(Date.now() + 3_600_000)),
            chatId: sessions[0]?.id ?? '',
          },
    )
  }
  const visibleTasks = tasks?.filter(
    (task) =>
      filter === 'allTasks' ||
      (filter === 'runHistory'
        ? task.runs.length > 0
        : ['running', 'waiting'].includes(task.runs[0]?.status)),
  )
  const chats = sessions.filter((c) => !c.archivedAt && !c.trashedAt)
  if (created && !chats.some((c) => c.id === created.id)) chats.unshift(created)
  const current = tasks?.find((task) => task.id === draft?.id)
  const selected = chats.find((chat) => chat.id === draft?.chatId)
  const fallback =
    current && !current.unavailable && !chats.some((chat) => chat.id === current.chatId)
      ? current
      : undefined
  const target = selected ?? (fallback?.chatId === draft?.chatId ? fallback : undefined)
  return (
    <section className="task-scheduler" aria-label={t.title}>
      <header>
        <div>
          <h1>{nav('automations')}</h1>
          <p>{t.description}</p>
        </div>
        {!draft && (
          <button className="ex-primary" disabled={busy} onClick={() => begin()}>
            <Icon name="plus" size={16} />
            {t.create}
          </button>
        )}
      </header>
      {!draft && (
        <div className="schedule-views" role="group" aria-label={t.title}>
          {(['allTasks', 'runningTasks', 'runHistory'] as const).map((key) => (
            <button
              key={key}
              className="ex-command"
              aria-pressed={key === filter}
              onClick={() => {
                setDeleting(undefined)
                setFilter(key)
              }}
            >
              {nav(key)}
            </button>
          ))}
        </div>
      )}
      <div className="schedule-guidance">
        <Icon name="info" />
        {t.guidance}
      </div>
      {error && (
        <div role="alert">
          {error}{' '}
          <button
            onClick={() => {
              setError('')
              void refresh()
            }}
          >
            {t.retry}
          </button>
        </div>
      )}
      {draft ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (busy || !target) return
            if (draft.frequency === 'once' && new Date(draft.start).getTime() <= Date.now()) {
              setError(t.choose)
              return
            }
            void perform(async () => {
              await api.saveSchedule(draft)
              setFilter('allTasks')
              setDraft(undefined)
            })
          }}
        >
          <h2>{draft.id ? t.edit : t.create}</h2>
          <fieldset disabled={busy}>
            <label>
              {t.name}
              <input
                required
                autoFocus
                maxLength={120}
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
            <label>
              {t.prompt}
              <textarea
                required
                rows={5}
                maxLength={128000}
                value={draft.prompt}
                onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
              />
            </label>
            <div className="schedule-fields">
              <label>
                {t.frequency}
                <select
                  value={draft.frequency}
                  onChange={(e) =>
                    setDraft({ ...draft, frequency: e.target.value as ScheduleInput['frequency'] })
                  }
                >
                  {(['once', 'daily', 'weekly'] as const).map((key) => (
                    <option value={key} key={key}>
                      {t[key]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t.start}
                <input
                  type="datetime-local"
                  required
                  value={draft.start}
                  onChange={(e) => setDraft({ ...draft, start: e.target.value })}
                />
              </label>
            </div>
            <div className="schedule-fields">
              <label>
                {t.chat}
                <select
                  required
                  value={target ? draft.chatId : ''}
                  onChange={(e) => setDraft({ ...draft, chatId: e.target.value })}
                >
                  <option value="" disabled>
                    {t.select}
                  </option>
                  {fallback && <option value={fallback.chatId}>{fallback.chatTitle}</option>}
                  {chats.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() =>
                  void perform(async () => {
                    const chat = await api.create()
                    setCreated(chat)
                    setDraft({ ...draft, chatId: chat.id })
                  })
                }
              >
                {t.newChat}
              </button>
            </div>
            {target && (
              <p>
                {t.folder} · <bdi>{target.cwd}</bdi> · <bdi>{target.modelId || t.model}</bdi>
              </p>
            )}
            {draft.id && <p>{t.reselect}</p>}
            <div className="schedule-actions">
              <button
                className="ex-primary"
                type="submit"
                disabled={!target || !draft.title.trim() || !draft.prompt.trim()}
              >
                {t.save}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraft(undefined)
                  setError('')
                }}
              >
                {t.cancel}
              </button>
            </div>
          </fieldset>
        </form>
      ) : !tasks ? (
        !error && <p role="status">{t.loading}</p>
      ) : !tasks.length ? (
        <div className="schedule-empty">
          <Icon name="calendar" size={38} />
          <h2>{t.empty}</h2>
          <p>{t.example}</p>
        </div>
      ) : !visibleTasks?.length ? (
        <p role="status">{nav('noResults')}</p>
      ) : (
        visibleTasks.map((task) => {
          const last = task.runs[0]
          const session = sessions.find((chat) => chat.id === task.chatId)
          const status =
            last?.status === 'running' && session?.runState === 'waiting' ? 'waiting' : last?.status
          const expired = task.nextRun === null
          const state = task.unavailable
            ? t.unavailable
            : status === 'running' || status === 'waiting'
              ? t[status]
              : task.nextRun === null
                ? status
                  ? t[status]
                  : t.finished
                : !task.enabled
                  ? t.paused
                  : task.nextRun <= Date.now()
                    ? t.pending
                    : t.active
          return (
            <article key={task.id}>
              <div className="schedule-heading">
                <h2 dir="auto">{task.title}</h2>
                <span className={task.enabled ? 'schedule-on' : ''}>{state}</span>
              </div>
              <p className="schedule-prompt" dir="auto">
                {task.prompt}
              </p>
              <p>
                <bdi>{task.chatTitle}</bdi> · <bdi>{task.cwd}</bdi>
              </p>
              <div className="schedule-timing">
                <span>
                  <Icon name="calendar" size={16} />
                  {t[task.frequency]} ·{' '}
                  {task.enabled && task.nextRun
                    ? t.next + ' · ' + date(task.nextRun)
                    : date(new Date(task.start).getTime())}
                </span>
                {last && status && (
                  <span>
                    {t.last} · {date(last.startedAt)} · {t[status]}
                  </span>
                )}
              </div>
              {last?.error && <p role="alert">{last.error}</p>}
              {task.runs.length > 0 && (
                <details key={filter} open={filter === 'runHistory'}>
                  <summary>{t.history}</summary>
                  {task.runs.map((run, i) => (
                    <p key={i}>
                      {date(run.startedAt)} · {t[i === 0 && status ? status : run.status]}{' '}
                      {run.error}
                    </p>
                  ))}
                </details>
              )}
              <div className="schedule-actions">
                {deleting === task.id ? (
                  <>
                    <span>{t.confirm}</span>
                    <button
                      className="schedule-delete"
                      disabled={busy}
                      onClick={() => void perform(() => api.deleteSchedule(task.id))}
                    >
                      {t.remove}
                    </button>
                    <button disabled={busy} onClick={() => setDeleting(undefined)}>
                      {t.cancel}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      disabled={
                        busy || task.unavailable || !!session?.runState || status === 'running'
                      }
                      onClick={() => void perform(() => api.runSchedule(task.id))}
                    >
                      {t.run}
                    </button>
                    {!expired && (
                      <button
                        disabled={busy || task.unavailable}
                        onClick={() =>
                          void perform(() => api.setScheduleEnabled(task.id, !task.enabled))
                        }
                      >
                        {task.enabled ? t.pause : t.resume}
                      </button>
                    )}
                    <button disabled={busy} onClick={() => begin(task)}>
                      {t.editAction}
                    </button>
                    <button
                      disabled={busy || task.unavailable}
                      onClick={() => openChat(task.chatId)}
                    >
                      {t.open}
                    </button>
                    <button
                      className="schedule-delete"
                      disabled={busy}
                      onClick={() => setDeleting(task.id)}
                    >
                      {t.remove}
                    </button>
                  </>
                )}
              </div>
            </article>
          )
        })
      )}
    </section>
  )
}
