import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { Lang } from '@nawa/i18n'
import { CHAT_SKILL_LIMITS, snapshotAttachedSkills, type AgentRunOptions } from '@nawa/agent-core'
import type {
  ChatSkillRemoval,
  ChatSkillSummary,
  ChatSkillsApi,
} from '@nawa/agent-core/chat-skills-api'
import { ChatComposerMenu } from './ChatComposerMenu'
import { chatSkillsLabels } from './strings-chat-skills'
import './chat-skills.css'

const pendingLists = new WeakMap<ChatSkillsApi, Promise<ChatSkillSummary[]>>()
function listSkills(api: ChatSkillsApi): Promise<ChatSkillSummary[]> {
  const pending = pendingLists.get(api)
  if (pending) return pending
  const next = api.list().finally(() => {
    if (pendingLists.get(api) === next) pendingLists.delete(api)
  })
  pendingLists.set(api, next)
  return next
}
const skillsChanged = (api: ChatSkillsApi) => {
  pendingLists.delete(api)
  window.dispatchEvent(new Event('nawa:skills-changed'))
}

export function useChatSkills(resetKey?: string | number | null) {
  const [available, setAvailable] = useState(false)
  const [selected, setSelected] = useState<readonly string[]>([])
  const ref = useRef(selected)
  ref.current = selected
  const set = (ids: readonly string[]) => {
    ref.current = ids
    setSelected(ids)
  }
  const reset = () => set([])
  useEffect(() => {
    ref.current = []
    setSelected([])
  }, [resetKey]) // A different document cannot inherit draft skills.
  useEffect(() => {
    let alive = true
    void window.nawaChatSkills
      ?.available()
      .then((value) => {
        if (alive) setAvailable(value)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  return {
    available,
    selected,
    reset,
    restore: (ids: readonly string[]) =>
      set(
        [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))].slice(
          0,
          CHAT_SKILL_LIMITS.count,
        ),
      ),
    capture: () => [...ref.current],
    consume: (ids: readonly string[]) => set(ref.current.filter((id) => !ids.includes(id))),
    toggle: (id: string) => {
      if (ref.current.includes(id)) set(ref.current.filter((value) => value !== id))
      else if (ref.current.length < CHAT_SKILL_LIMITS.count) set([...ref.current, id])
    },
    prepare: prepareChatSkills,
  }
}
export type ChatSkillsDraft = ReturnType<typeof useChatSkills>

export function ChatSkillChips({
  ids,
  lang,
  onRemove,
}: {
  ids: readonly string[]
  lang: Lang
  onRemove?: (id: string) => void
}): ReactNode {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map())
  const selectionKey = ids.join('\n')
  useEffect(() => {
    const api = window.nawaChatSkills
    if (!api || !selectionKey) return
    let alive = true
    const refresh = () => {
      void listSkills(api)
        .then((entries) => {
          if (alive)
            setNames(
              (previous) =>
                new Map([...previous, ...entries.map((entry) => [entry.id, entry.name] as const)]),
            )
        })
        .catch(() => undefined)
    }
    refresh()
    window.addEventListener('nawa:skills-changed', refresh)
    return () => {
      alive = false
      window.removeEventListener('nawa:skills-changed', refresh)
    }
  }, [selectionKey])
  if (!ids.length) return null
  const t = chatSkillsLabels(lang)
  return (
    <div className="chat-skill-chips" aria-label={t.title}>
      {ids.map((id) => {
        const name = names.get(id) ?? id
        return (
          <span className="chat-skill-chip" key={id}>
            <span title={name}>
              <bdi>{name}</bdi>
            </span>
            {onRemove && (
              <button
                type="button"
                aria-label={`${t.detach}: ${name}`}
                onClick={() => onRemove(id)}
              >
                ×
              </button>
            )}
          </span>
        )
      })}
    </div>
  )
}

export function ChatSkillsMenu({
  draft,
  lang,
  disabled = false,
}: {
  draft: ChatSkillsDraft
  lang: Lang
  disabled?: boolean
}): ReactNode {
  const t = chatSkillsLabels(lang)
  const [entries, setEntries] = useState<ChatSkillSummary[] | null>(null)
  const [deleted, setDeleted] = useState<ChatSkillRemoval[]>([])
  const [query, setQuery] = useState('')
  const [office, setOffice] = useState(false)
  const [managing, setManaging] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<ChatSkillSummary | null>(null)
  const [working, setWorking] = useState(false)
  const workingRef = useRef(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState<'deleted' | 'restored' | ''>('')
  const generation = useRef(0)
  const alive = useRef(true)
  const cancel = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const confirmationId = useId()
  const api = window.nawaChatSkills
  const canRecover = !!(api?.deleted && api.restore)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    if (pendingDelete) cancel.current?.focus({ preventScroll: true })
  }, [pendingDelete])
  const refresh = async (includeDeleted = managing) => {
    if (!api) return
    const version = ++generation.current
    setError('')
    try {
      const list = await listSkills(api)
      if (version !== generation.current || !alive.current) return
      setEntries(list)
      if (includeDeleted && api.deleted) {
        const recent = await api.deleted()
        if (version === generation.current && alive.current) setDeleted(recent)
      }
    } catch (reason) {
      if (version === generation.current && alive.current) {
        setError(reason instanceof Error ? reason.message : String(reason))
        setEntries((previous) => previous ?? [])
      }
    }
  }
  const action = async (run: () => Promise<void>) => {
    if (workingRef.current || disabled) return
    workingRef.current = true
    setWorking(true)
    setError('')
    setStatus('')
    try {
      await run()
      if (api) skillsChanged(api)
      if (alive.current) await refresh(true)
    } catch (reason) {
      if (alive.current) setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      workingRef.current = false
      if (alive.current) setWorking(false)
    }
  }
  const manage = (next: boolean) => {
    setManaging(next)
    setPendingDelete(null)
    setQuery('')
    setError('')
    setStatus('')
    void refresh(next)
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
  }
  if (!draft.available) return null
  const shown = entries?.filter(
    (entry) =>
      (managing || !office || entry.relevant) &&
      `${entry.name} ${entry.description}`.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const requirements = (entry: ChatSkillSummary) =>
    entry.requirements && (
      <span className="chat-skills-requirements">
        {!!entry.requirements.tools.length && (
          <small>
            {t.tools}: <bdi>{entry.requirements.tools.join(', ')}</bdi>
          </small>
        )}
        {!!entry.requirements.mcp.length && (
          <small>
            {t.mcp}: <bdi>{entry.requirements.mcp.join(', ')}</bdi>
          </small>
        )}
      </span>
    )
  return (
    <ChatComposerMenu
      lang={lang}
      disabled={disabled}
      label={t.title}
      summary={draft.selected.length ? `${t.title} (${draft.selected.length})` : t.title}
      className="chat-skills-control"
      panelClassName="chat-skills-menu"
      onOpen={() => {
        setManaging(false)
        setPendingDelete(null)
        setStatus('')
        void refresh(false)
      }}
      icon={
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path d="M3 2h7l3 3v9H3zM9 2v4h4M5 8h6M5 11h4" />
        </svg>
      }
    >
      <div
        onKeyDown={(event) => {
          if (event.key === 'Escape' && pendingDelete && !working) {
            event.preventDefault()
            event.stopPropagation()
            setPendingDelete(null)
            heading.current?.focus({ preventScroll: true })
          }
        }}
      >
        <h3 ref={heading} tabIndex={-1} className="chat-skills-heading">
          {managing ? t.manage : t.title}
        </h3>
        {error && (
          <div role="alert" className="chat-skills-error">
            {error}
          </div>
        )}
        {status && (
          <p role="status" className="chat-skills-hint">
            {t[status]}
          </p>
        )}
        {pendingDelete ? (
          <section className="chat-skills-confirm" aria-labelledby={confirmationId}>
            <p id={confirmationId}>
              <strong>{t.deleteTitle}</strong>
            </p>
            <p>
              <bdi>{pendingDelete.name}</bdi>
            </p>
            <p>{t.deleteHint}</p>
            <div className="chat-skills-actions">
              <button
                ref={cancel}
                type="button"
                disabled={working}
                onClick={() => {
                  setPendingDelete(null)
                  setError('')
                  heading.current?.focus({ preventScroll: true })
                }}
              >
                {t.cancel}
              </button>
              <button
                type="button"
                className="chat-skills-delete"
                disabled={disabled || working || !canRecover}
                onClick={() =>
                  void action(async () => {
                    const item = await api!.remove(pendingDelete.id)
                    draft.consume([pendingDelete.id])
                    if (!alive.current) return
                    setPendingDelete(null)
                    if (item)
                      setDeleted((previous) => [
                        item,
                        ...previous.filter((entry) => entry.receipt !== item.receipt),
                      ])
                    setStatus('deleted')
                    heading.current?.focus({ preventScroll: true })
                  })
                }
              >
                {error ? t.retry : t.delete}
              </button>
            </div>
          </section>
        ) : (
          <>
            <input
              className="chat-skills-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t.search}
              placeholder={t.search}
            />
            {!managing && (
              <button
                type="button"
                className="chat-skills-filter"
                aria-pressed={office}
                onClick={() => setOffice((value) => !value)}
              >
                {t.office}
              </button>
            )}
            {managing && (
              <div className="chat-skills-import">
                <button
                  type="button"
                  disabled={disabled || working}
                  onClick={() =>
                    void action(async () => {
                      await api!.import('file')
                    })
                  }
                >
                  {t.file}
                </button>
                <button
                  type="button"
                  disabled={disabled || working}
                  onClick={() =>
                    void action(async () => {
                      await api!.import('folder')
                    })
                  }
                >
                  {t.folder}
                </button>
              </div>
            )}
            <div
              className="chat-skills-list"
              role="group"
              aria-label={managing ? t.manage : t.title}
            >
              {entries === null ? (
                <p>{t.loading}</p>
              ) : !shown?.length ? (
                !error && <p>{entries.length ? t.noMatch : managing ? t.manageEmpty : t.empty}</p>
              ) : (
                shown.map((entry) => (
                  <div className="chat-skills-row" key={entry.id}>
                    {managing ? (
                      <>
                        <div className="chat-skills-description">
                          <span>
                            <bdi>{entry.name}</bdi>
                          </span>
                          <small>{entry.description}</small>
                        </div>
                        <button
                          type="button"
                          className="chat-skills-delete"
                          disabled={disabled || working || !canRecover}
                          aria-label={`${t.delete}: ${entry.name}`}
                          title={!canRecover ? t.recoveryUnavailable : undefined}
                          onClick={() => {
                            setError('')
                            setPendingDelete(entry)
                          }}
                        >
                          {t.delete}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="chat-skills-choice"
                        role="checkbox"
                        aria-checked={draft.selected.includes(entry.id)}
                        disabled={
                          disabled ||
                          working ||
                          (!draft.selected.includes(entry.id) &&
                            draft.selected.length >= CHAT_SKILL_LIMITS.count)
                        }
                        onClick={() => draft.toggle(entry.id)}
                        title={entry.description}
                      >
                        <span>
                          <bdi>{entry.name}</bdi>
                        </span>
                        <small>{entry.description}</small>
                        {requirements(entry)}
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
            {error && (
              <button
                type="button"
                className="chat-skills-filter"
                disabled={working}
                onClick={() => void refresh()}
              >
                {t.retry}
              </button>
            )}
            {managing ? (
              <>
                {deleted.length > 0 && (
                  <section className="chat-skills-recovery" aria-label={t.recent}>
                    <h4>{t.recent}</h4>
                    <p className="chat-skills-hint">{t.recovery}</p>
                    {deleted.map((item) => (
                      <div className="chat-skills-row" key={item.receipt}>
                        <span className="chat-skills-description">
                          <bdi>{item.skill.name}</bdi>
                        </span>
                        <button
                          type="button"
                          disabled={disabled || working}
                          aria-label={`${t.undo}: ${item.skill.name}`}
                          onClick={() =>
                            void action(async () => {
                              await api!.restore!(item.receipt)
                              if (alive.current) setStatus('restored')
                            })
                          }
                        >
                          {t.undo}
                        </button>
                      </div>
                    ))}
                  </section>
                )}
                <button
                  type="button"
                  className="chat-skills-filter"
                  disabled={working}
                  onClick={() => manage(false)}
                >
                  {t.back}
                </button>
              </>
            ) : (
              <>
                {draft.selected.length >= CHAT_SKILL_LIMITS.count && (
                  <p role="status" className="chat-skills-hint">
                    {t.limit}
                  </p>
                )}
                <p className="chat-skills-hint">{t.hint}</p>
                {shown?.some((entry) => entry.requirements) && (
                  <p className="chat-skills-hint">{t.requirementsHint}</p>
                )}
                <button type="button" className="chat-skills-filter" onClick={() => manage(true)}>
                  {t.manage}
                </button>
              </>
            )}
          </>
        )}
      </div>
    </ChatComposerMenu>
  )
}

export async function prepareChatSkills(ids: readonly string[]): Promise<AgentRunOptions> {
  try {
    if (!ids.length) return {}
    if (!window.nawaChatSkills) throw new Error('Selected skills are unavailable.')
    return { skills: [...snapshotAttachedSkills(await window.nawaChatSkills.resolve(ids))] }
  } catch (error) {
    return { preflightError: error instanceof Error ? error.message : String(error) }
  }
}

export function chatSkillModelRequired(lang: Lang): string {
  return lang === 'ja'
    ? '添付したスキルを使うにはチャットモデルを選択してください。'
    : lang === 'ar'
      ? 'اختر نموذج محادثة لاستخدام المهارات المرفقة.'
      : 'Choose a chat model to use attached skills.'
}
