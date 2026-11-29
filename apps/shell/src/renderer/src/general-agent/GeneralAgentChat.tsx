import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { AiComposer, ChatModelPicker } from '@nawa/ui'
import { RichResponse } from '../chat/rich/RichResponse'
import type { AgentChat, AgentChatSummary, AgentEntry } from '../../../shared/general-agent-api'
import { Icon } from '../explorer/Icons'
import { useSidebarText } from '../explorer/sidebar-i18n'
import { useI18n } from '../locale'
import { generalAgentLabels } from './labels'
import './general-agent.css'
import { ActivityTimeline } from '../chat/activity/ActivityTimeline'
import { diagnosticText } from '../directory-actions/activity'
import { agentTurns } from './activity'
import { ApprovalDocument } from './ApprovalDocument'

const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))
const loadSettings = () => window.aiOffice.getAiSettings()

const TranscriptEntry = memo(function TranscriptEntry({
  role,
  text,
  you,
  chatId,
  turnId,
}: Pick<AgentEntry, 'role' | 'text' | 'tool'> & { you: string; chatId?: string; turnId?: string }) {
  const { lang } = useI18n()
  if (role === 'status')
    return (
      <div className="pi-status" dir="auto">
        {text}
      </div>
    )
  return (
    <div
      className={`ws-chat-msg ws-chat-${role}`}
      aria-label={role === 'assistant' ? 'Pi' : you}
      dir="auto"
    >
      {role === 'assistant' ? (
        <RichResponse
          text={text}
          lang={lang}
          scope={chatId && turnId ? { mode: 'agent', chatId, messageId: turnId } : undefined}
        />
      ) : (
        text
      )}
    </div>
  )
})

interface Props {
  visible: boolean
  focusTitleRequest?: number
  request?: { key: number; id: string | null }
  onSessionsChange?: (sessions: AgentChatSummary[]) => void
  onSessionChange?: (id: string | null) => void
  onOpenModels?: () => void
}

function sameSummary(a: AgentChatSummary | undefined, b: AgentChatSummary) {
  return (
    a?.id === b.id &&
    a.title === b.title &&
    a.cwd === b.cwd &&
    a.updatedAt === b.updatedAt &&
    a.modelId === b.modelId &&
    a.runState === b.runState
  )
}

// Keep pages explicitly opened by the user when a live snapshot replaces its newest page.
function mergeSnapshot(previous: AgentChat | null, next: AgentChat): AgentChat {
  if (!next.before || previous?.id !== next.id) return next
  if (!next.entries.length) return { ...next, entries: previous.entries, before: previous.before }
  const overlap = previous.entries.findIndex((entry) => entry.id === next.entries[0].id)
  if (overlap < 1) return next
  return {
    ...next,
    entries: [...previous.entries.slice(0, overlap), ...next.entries],
    before: previous.before,
  }
}

export function GeneralAgentChat({
  visible,
  focusTitleRequest,
  request,
  onSessionsChange,
  onSessionChange,
  onOpenModels,
}: Props) {
  const { lang } = useI18n()
  const t = generalAgentLabels(lang)
  const { s } = useSidebarText()
  const api = window.nawaGeneralAgent
  const [sessions, setSessions] = useState<AgentChatSummary[]>([])
  const [chat, setChat] = useState<AgentChat | null>(null)
  const [model, setModel] = useState('')
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const loadedList = useRef(false)
  const [pending, setPending] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  const focusedRequest = useRef(0)
  const scroll = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const previousScroll = useRef<{ height: number; top: number } | null>(null)
  const busy = useRef(false)
  const selected = useRef<string | null>(null)
  const expandedHistory = useRef(false)
  const summaryVersion = useRef(0)
  const selection = useRef(0)
  const sequence = useRef(0)
  const alive = useRef(false)
  const drafts = useRef(new Map<string | null, string>())
  const shown = useRef(visible)
  shown.current = visible
  const restoreModel = useRef(false)
  const initialized = useRef(false)
  const handledRequest = useRef<number | undefined>(undefined)
  const active = !!chat?.running
  const turns = useMemo(() => (chat ? agentTurns(chat) : []), [chat])

  useEffect(() => {
    if (!visible || !focusTitleRequest || focusedRequest.current === focusTitleRequest) return
    focusedRequest.current = focusTitleRequest
    title.current?.focus()
  }, [visible, focusTitleRequest])

  const apply = useCallback((record: AgentChat) => {
    if (selected.current !== record.id) return
    setChat((previous) => (expandedHistory.current ? mergeSnapshot(previous, record) : record))
    summaryVersion.current++
    if (restoreModel.current) {
      restoreModel.current = false
      setModel(record.modelId)
    }
    const { id, title, cwd, updatedAt, modelId } = record
    const runState = record.running ? (record.approvals.length ? 'waiting' : 'running') : undefined
    setSessions((old) => {
      const summary: AgentChatSummary = { id, title, cwd, updatedAt, modelId, runState }
      if (
        sameSummary(
          old.find((item) => item.id === id),
          summary,
        )
      )
        return old
      return [summary, ...old.filter((item) => item.id !== id)].sort(
        (a, b) => b.updatedAt - a.updatedAt,
      )
    })
  }, [])

  const refresh = useCallback(
    async (id: string) => {
      if (selected.current !== id) return
      const ticket = ++sequence.current
      try {
        const record = await api.get(id)
        if (alive.current && selected.current === id && ticket === sequence.current) {
          apply(record)
          setLoading(false)
          setLoadFailed(false)
        }
      } catch (cause) {
        if (alive.current && selected.current === id && ticket === sequence.current) {
          setError(errorMessage(cause))
          setLoadFailed(true)
          setLoading(false)
        }
      }
    },
    [api, apply],
  )

  const choose = useCallback(
    (id: string | null) => {
      if (id && selected.current === id) {
        void refresh(id)
        return
      }
      selected.current = id
      selection.current++
      expandedHistory.current = false
      sequence.current++
      pinned.current = true
      previousScroll.current = null
      restoreModel.current = !!id
      if (!id) drafts.current.delete(null)
      setDraft(drafts.current.get(id) ?? '')
      setError('')
      setLoadFailed(false)
      setChat(null)
      setModel('')
      setLoading(!!id)
      if (id) void refresh(id)
    },
    [refresh],
  )

  useEffect(() => {
    alive.current = true
    let live = true
    let listSequence = 0
    const list = async () => {
      const ticket = ++listSequence
      const version = summaryVersion.current
      try {
        const history = await api.list()
        if (live && ticket === listSequence) {
          setSessions((old) => {
            const current =
              version !== summaryVersion.current && old.find((item) => item.id === selected.current)
            const next = current
              ? [current, ...history.filter((item) => item.id !== current.id)].sort(
                  (a, b) => b.updatedAt - a.updatedAt,
                )
              : history
            return old.length === next.length &&
              next.every((item, index) => sameSummary(old[index], item))
              ? old
              : next
          })
          loadedList.current = true
          setReady(true)
        }
      } catch (cause) {
        if (live && ticket === listSequence) {
          setError(errorMessage(cause))
          if (!loadedList.current) {
            setLoadFailed(true)
            setLoading(false)
          }
        }
      }
    }
    const off = api.onChanged((id) => {
      if (selected.current === id && shown.current) {
        void refresh(id)
      } else void list()
    })
    void list()
    return () => {
      live = false
      alive.current = false
      off()
    }
  }, [api, refresh, retry])

  useEffect(() => {
    if (!ready) return
    if (request && handledRequest.current !== request.key) {
      handledRequest.current = request.key
      initialized.current = true
      choose(request.id)
    } else if (!initialized.current && visible) {
      initialized.current = true
      choose(sessions[0]?.id ?? null)
    }
  }, [choose, ready, request, sessions, visible])

  useEffect(() => {
    if (visible && selected.current) void refresh(selected.current)
  }, [visible, refresh])

  useEffect(() => {
    if (ready) onSessionsChange?.(sessions)
  }, [sessions, ready, onSessionsChange])
  useLayoutEffect(() => {
    const el = scroll.current
    if (!visible || !el) return
    const previous = previousScroll.current
    if (previous) {
      el.scrollTop = previous.top + el.scrollHeight - previous.height
      previousScroll.current = null
    } else if (pinned.current) el.scrollTop = el.scrollHeight
  }, [chat, visible])

  async function perform(action: () => Promise<void>) {
    if (busy.current) return
    busy.current = true
    setPending(true)
    setError('')
    const ticket = selection.current
    try {
      await action()
    } catch (cause) {
      if (alive.current && selection.current === ticket) setError(errorMessage(cause))
    } finally {
      busy.current = false
      if (alive.current) setPending(false)
    }
  }

  const changeDraft = (value: string) => {
    drafts.current.set(selected.current, value)
    setDraft(value)
  }
  async function ensureChat() {
    if (chat) return chat
    const ticket = selection.current
    const record = await api.create()
    if (alive.current && ticket === selection.current) {
      selected.current = record.id
      if (drafts.current.has(null)) {
        drafts.current.set(record.id, drafts.current.get(null)!)
        drafts.current.delete(null)
      }
      apply(record)
    }
    return record
  }
  function send() {
    const prompt = draft.trim()
    if (!prompt || active || loading || loadFailed) return
    void perform(async () => {
      const record = await ensureChat()
      await api.send(record.id, prompt, model)
      if (drafts.current.get(record.id) === draft) {
        drafts.current.delete(record.id)
        if (alive.current && selected.current === record.id) setDraft('')
      }
      await refresh(record.id)
    })
  }
  const chatId = chat?.id
  useEffect(() => {
    onSessionChange?.(chatId ?? null)
  }, [chatId, onSessionChange])
  const loadDetails = useCallback(
    async (entryId: string) => {
      if (!chatId) throw new Error('No conversation selected')
      const details = await api.getToolDetails(chatId, entryId)
      return {
        input: details.input && diagnosticText(details.input, 16_000),
        output: details.output && diagnosticText(details.output, 16_000),
      }
    },
    [api, chatId],
  )
  const earlier = () => {
    if (!chat?.before) return
    const { id, before } = chat
    expandedHistory.current = true
    const ticket = selection.current
    void perform(async () => {
      const page = await api.getHistory(id, before)
      if (selection.current !== ticket || selected.current !== id || !alive.current) return
      const el = scroll.current
      if (el) previousScroll.current = { height: el.scrollHeight, top: el.scrollTop }
      pinned.current = false
      setChat((current) => {
        if (current?.id !== id || current.before !== before) return current
        return { ...current, entries: [...page.entries, ...current.entries], before: page.before }
      })
    })
  }
  const controlsDisabled = loading || loadFailed || pending || active
  const history = (
    <>
      <button
        type="button"
        className="ai-header-btn"
        title={t.newChat}
        aria-label={t.newChat}
        disabled={loading || pending || !chat}
        onClick={() => {
          setError('')
          choose(null)
        }}
      >
        <Icon name="plus" size={17} />
      </button>
      <select
        className="pi-history"
        aria-label={t.history}
        value={chat?.id ?? ''}
        disabled={loading || pending || !sessions.length}
        onChange={(event) => {
          const id = event.currentTarget.value
          if (!id) return
          choose(id)
        }}
      >
        {!chat && <option value="">{t.newChat}</option>}
        {sessions.map((item) => (
          <option key={item.id} value={item.id}>
            {item.title}
          </option>
        ))}
      </select>
    </>
  )
  return (
    <div className="ws-chat workspace-chat-main nawa-chat-panel pi-chat">
      <header className="pi-screen-header">
        <h1 ref={title} tabIndex={-1}>
          {t.agent}
        </h1>
        <div className="pi-history-row">{history}</div>
      </header>
      <div className="pi-folder-row">
        <Icon name="folder" size={16} />
        <span title={chat?.cwd ?? t.defaultFolder}>
          <span className="pi-folder-label">{t.folder}</span>
          <bdi>{chat?.cwd ?? t.defaultFolder}</bdi>
        </span>
        <button
          type="button"
          className="pi-folder-button"
          disabled={controlsDisabled}
          title={t.chooseFolder}
          aria-label={t.chooseFolder}
          onClick={() =>
            void perform(async () => {
              const record = await ensureChat()
              apply(await api.pickFolder(record.id))
            })
          }
        >
          {t.chooseFolder}
        </button>
      </div>
      <div
        className="ws-chat-scroll"
        ref={scroll}
        onScroll={() => {
          const el = scroll.current
          if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
        }}
      >
        <div className="ws-chat-log" aria-label={t.agent}>
          {loading ? (
            <p role="status">{t.loading}</p>
          ) : (
            !chat?.entries.length &&
            !loadFailed && (
              <div className="ws-chat-empty">
                <Icon name="code" size={28} />
                <h2>{t.newChat}</h2>
                <p>{t.empty}</p>
              </div>
            )
          )}
          {chat?.before && (
            <button
              type="button"
              className="ws-chat-close pi-earlier"
              disabled={pending}
              onClick={earlier}
            >
              {t.previous}
            </button>
          )}
          {turns.map(({ user, activity, messages }) => (
            <Fragment key={activity.id}>
              {user && <TranscriptEntry {...user} you={t.you} />}
              <ActivityTimeline activity={activity} loadDetails={loadDetails} />
              {messages.map((entry) => (
                <TranscriptEntry
                  key={entry.id}
                  {...entry}
                  you={t.you}
                  chatId={chat?.id}
                  turnId={user?.id}
                />
              ))}
            </Fragment>
          ))}
        </div>
      </div>
      <footer className="ws-chat-footer">
        {active && (
          <div role="status" className="ex-sr-only">
            {chat?.approvals.length ? t.waiting : t.running}
          </div>
        )}
        {!!chat?.approvals.length && (
          <div className="pi-approvals">
            {chat.approvals.map((approval) => (
              <section key={approval.id} className="pi-approval" aria-label={t.approval}>
                <strong>
                  {t.approval} · <bdi>{approval.tool}</bdi>
                </strong>
                <div className="pi-approval-body" tabIndex={0} aria-label={t.approval}>
                  <div className="pi-approval-folder">
                    {t.folder} · <bdi>{chat.cwd}</bdi>
                  </div>
                  <pre dir="ltr">{approval.details}</pre>
                  <p>{t.permissions}</p>
                  <ApprovalDocument approval={approval} cwd={chat.cwd} onError={setError} />
                </div>
                <div className="pi-approval-actions">
                  {[false, true].map((allow) => (
                    <button
                      type="button"
                      key={String(allow)}
                      className={allow ? 'ex-primary' : 'ex-secondary'}
                      disabled={pending}
                      onClick={() =>
                        void perform(async () => {
                          await api.decide(chat.id, approval.id, allow)
                          await refresh(chat.id)
                        })
                      }
                    >
                      {allow ? t.allow : t.deny}
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
        {error && (
          <div className="ws-chat-notice" role="alert">
            {error}{' '}
            {onOpenModels && /model|provider|profile|api key/i.test(error) && (
              <button type="button" className="ws-chat-close" onClick={onOpenModels}>
                {t.modelSettings}
              </button>
            )}
            {loadFailed && (
              <button
                type="button"
                className="ws-chat-close"
                onClick={() => {
                  setError('')
                  if (ready && selected.current) void refresh(selected.current)
                  else setRetry((n) => n + 1)
                }}
              >
                {t.retry}
              </button>
            )}
          </div>
        )}
        <div className="ws-chat-composer">
          <AiComposer
            value={draft}
            ariaLabel={t.compose}
            placeholder={t.compose}
            hintIdle=""
            hintBusy=""
            iconOnly
            sendLabel={t.send}
            stopLabel={t.stop}
            busy={active}
            sendDisabled={loading || loadFailed || pending}
            onChange={changeDraft}
            onSend={send}
            onStop={() => {
              if (chat)
                void api
                  .stop(chat.id)
                  .then(() => refresh(chat.id))
                  .catch((cause) => {
                    if (alive.current && selected.current === chat.id) setError(errorMessage(cause))
                  })
            }}
            footerStart={
              <ChatModelPicker
                key={chat?.id || 'draft'}
                compact
                disabled={controlsDisabled}
                loadSettings={loadSettings}
                initialId={model}
                onChange={setModel}
                translate={s}
                onOpenSettings={onOpenModels}
              />
            }
          />
        </div>
      </footer>
    </div>
  )
}
