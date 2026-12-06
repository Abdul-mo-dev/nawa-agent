import {
  Fragment,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  ChatNewButton,
  ChatOptionsMenu,
  ChatSkillChips,
  ChatSkillsMenu,
  useChatSkills,
} from '@nawa/ui'
import { RichResponse } from '../chat/rich/RichResponse'
import type { AgentChat, AgentChatSummary, AgentEntry } from '../../../shared/general-agent-api'
import { Icon } from '../explorer/Icons'
import { useSidebarText } from '../explorer/sidebar-i18n'
import { useI18n } from '../locale'
import { generalAgentLabels } from './labels'
import './general-agent.css'
import { ActivityTimeline } from '../chat/activity/ActivityTimeline'
import { diagnosticText } from '../../../application/directory-actions/activity'
import { agentTurns } from './activity'
import { ApprovalDocument } from './ApprovalDocument'
import { ChatHeaderTarget } from '../explorer/chat-header'
import {
  UniversalChatPanel,
  UniversalChatComposer,
  ChatHistoryControl,
  ChatEmpty,
} from '../chat/UniversalChatPanel'
import { selectionSnapshot } from '../../../application/ai/directory-selection'
import { usePanelActivity } from '../explorer/panel-state'
import { AgentHistoryPanel } from './AgentHistoryPanel'
import { DraftBuffer } from '../../../application/history/draft-buffer'
import {
  AgentTaskOptionsMenu,
  DEFAULT_AGENT_TASK_PREFERENCES,
  type AgentTaskPreferences,
} from './AgentTaskOptions'
import type { AgentTaskOptions } from '../../../shared/general-agent-context'
import '../directory-chat.css'
import '../history/history.css'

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
      aria-label={role === 'assistant' ? 'Nawa' : you}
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
  focusComposerRequest?: number
  request?: { key: number; id: string | null }
  onSessionsChange?: (sessions: AgentChatSummary[]) => void
  onSessionChange?: (id: string | null) => void
  onOpenModels?: () => void
  /** Undefined is the standalone picker; null selects the chat's private folder. */
  workspaceFolder?: string | null
  onAddFolder?: () => void
  onSelectFiles?: () => void
  scopePaths?: readonly string[]
  scopeDirs?: readonly string[]
}

function sameSummary(a: AgentChatSummary | undefined, b: AgentChatSummary) {
  return (
    a?.id === b.id &&
    a.title === b.title &&
    a.cwd === b.cwd &&
    a.updatedAt === b.updatedAt &&
    a.modelId === b.modelId &&
    a.archivedAt === b.archivedAt &&
    a.trashedAt === b.trashedAt &&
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
  focusComposerRequest,
  request,
  onSessionsChange,
  onSessionChange,
  onOpenModels,
  workspaceFolder,
  onAddFolder,
  onSelectFiles,
  scopePaths = [],
  scopeDirs = [],
}: Props) {
  const { lang } = useI18n()
  const t = generalAgentLabels(lang)
  const { s } = useSidebarText()
  const api = window.nawaGeneralAgent
  const headerTarget = useContext(ChatHeaderTarget)
  const headerAttached = !!headerTarget
  const modeActive = headerTarget?.active !== false
  const [historyOpen, setHistoryOpen] = useState(false)
  const onHistoryOpenChange = headerTarget?.onHistoryOpenChange
  useEffect(() => {
    if (!modeActive || headerTarget?.sharedHistory === 'consumer') return
    onHistoryOpenChange?.(historyOpen)
    return () => onHistoryOpenChange?.(false)
  }, [modeActive, historyOpen, onHistoryOpenChange, headerTarget?.sharedHistory])
  const historyAnchor = useRef<HTMLDivElement>(null)
  const [sessions, setSessions] = useState<AgentChatSummary[]>([])
  const [chat, setChat] = useState<AgentChat | null>(null)
  const [model, setModel] = useState('')
  const [taskOptions, setTaskOptions] = useState<AgentTaskPreferences>({
    ...DEFAULT_AGENT_TASK_PREFERENCES,
  })
  const skillDraft = useChatSkills()
  const skillDraftRef = useRef(skillDraft)
  skillDraftRef.current = skillDraft
  const changeTaskOptions = useCallback((update: Partial<AgentTaskPreferences>) => {
    setTaskOptions((current) => ({ ...current, ...update }))
  }, [])
  const [draft, setDraft] = useState('')
  const [draftReady, setDraftReady] = useState(false)
  const [draftError, setDraftError] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const loadedList = useRef(false)
  const [pending, setPending] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  const focusedRequest = useRef(0)
  const focusedComposerRequest = useRef(0)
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
  const drafts = useRef(new Map<string, DraftBuffer>())
  const activeDraft = useRef<DraftBuffer | null>(null)
  const draftSubscription = useRef<(() => void) | undefined>(undefined)
  const shown = useRef(visible)
  shown.current = visible
  const restoreModel = useRef(false)
  const initialized = useRef(false)
  const handledRequest = useRef<number | undefined>(undefined)
  const chooseRef = useRef<(id: string | null) => void>(() => {})
  const active = !!chat?.running
  const saveFailed = !!chat?.saveError
  const turns = useMemo(() => (chat ? agentTurns(chat) : []), [chat])
  const waiting = sessions.find((session) => session.runState === 'waiting')
  const running = sessions.find((session) => session.runState === 'running')
  const saveAttention = sessions.find((session) => session.runState === 'save-failed')
  usePanelActivity(
    'ai',
    'general-agent',
    saveAttention || draftError
      ? { kind: 'error', text: s('Save needs attention') }
      : waiting
        ? { kind: 'attention', text: t.waiting }
        : running
          ? { kind: 'busy', text: t.running }
          : null,
  )
  const bindDraft = useCallback((buffer: DraftBuffer) => {
    draftSubscription.current?.()
    activeDraft.current = buffer
    const update = () => {
      setDraft(buffer.getSnapshot().text)
      setDraftError(buffer.error)
    }
    update()
    draftSubscription.current = buffer.subscribe(update)
    setDraftReady(true)
  }, [])
  const draftId = selected.current ?? 'general:new'
  useEffect(() => {
    let live = true
    setDraftReady(false)
    setDraftError(null)
    const cached = drafts.current.get(draftId)
    void (cached ? Promise.resolve(cached) : DraftBuffer.load(draftId, window.nawaHistory))
      .then((buffer) => {
        if (!live) return
        drafts.current.set(draftId, buffer)
        bindDraft(buffer)
      })
      .catch((cause) => {
        if (live) setDraftError(errorMessage(cause))
      })
    return () => {
      live = false
      draftSubscription.current?.()
      draftSubscription.current = undefined
      const current = activeDraft.current
      if (current) void current.flush().catch(() => undefined)
    }
  }, [draftId, bindDraft, retry])
  useEffect(() => {
    if (!modeActive || (!headerAttached && !visible)) setHistoryOpen(false)
  }, [modeActive, headerAttached, visible])

  useEffect(() => {
    if (!visible || !focusTitleRequest || focusedRequest.current === focusTitleRequest) return
    focusedRequest.current = focusTitleRequest
    title.current?.focus()
  }, [visible, focusTitleRequest])
  useEffect(() => {
    if (
      !visible ||
      !focusComposerRequest ||
      focusedComposerRequest.current === focusComposerRequest
    )
      return
    const control = title.current?.parentElement?.querySelector<HTMLElement>('.nawa-chat-mode')
    if (control) {
      focusedComposerRequest.current = focusComposerRequest
      control.focus()
    }
  }, [visible, focusComposerRequest])

  const apply = useCallback((record: AgentChat) => {
    if (selected.current !== record.id) return
    setChat((previous) => (expandedHistory.current ? mergeSnapshot(previous, record) : record))
    summaryVersion.current++
    if (restoreModel.current) {
      restoreModel.current = false
      setModel(record.modelId)
      const context = [...record.entries]
        .reverse()
        .find((entry) => entry.role === 'user' && entry.activity?.context)?.activity?.context
      if (context)
        setTaskOptions({
          reasoning: context.reasoning.requested,
          projectInstructions: context.projectInstructions,
          approvalMode: context.approvalMode,
        })
    }
    const { id, title, cwd, updatedAt, modelId, archivedAt, trashedAt } = record
    const runState = record.saveError
      ? 'save-failed'
      : record.saving
        ? 'saving'
        : record.running
          ? record.approvals.length
            ? 'waiting'
            : 'running'
          : undefined
    setSessions((old) => {
      const summary: AgentChatSummary = {
        id,
        title,
        cwd,
        updatedAt,
        modelId,
        runState,
        archivedAt,
        trashedAt,
      }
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
          if (/general agent chat not found/i.test(errorMessage(cause))) {
            chooseRef.current(null)
            return
          }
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
      const nextDraft = drafts.current.get(id ?? 'general:new')
      if (nextDraft) bindDraft(nextDraft)
      else {
        setDraft('')
        setDraftReady(false)
      }
      setError('')
      setLoadFailed(false)
      setChat(null)
      setModel('')
      setTaskOptions({ ...DEFAULT_AGENT_TASK_PREFERENCES })
      skillDraftRef.current.reset()
      setLoading(!!id)
      if (id) void refresh(id)
    },
    [refresh, bindDraft],
  )
  chooseRef.current = choose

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
    if (draftReady) activeDraft.current?.edit(value)
  }
  async function ensureChat() {
    if (chat) return chat
    const ticket = selection.current
    const sourceDraft = activeDraft.current
    const record = await api.create()
    const nextDraft = await DraftBuffer.load(record.id, window.nawaHistory)
    if (sourceDraft) nextDraft.edit(sourceDraft.getSnapshot().text)
    await nextDraft.flush()
    drafts.current.set(record.id, nextDraft)
    if (alive.current && ticket === selection.current) {
      // Include typing that arrived during chat creation, then redirect future edits atomically.
      if (sourceDraft) nextDraft.edit(sourceDraft.getSnapshot().text)
      selected.current = record.id
      bindDraft(nextDraft)
      apply(record)
      if (sourceDraft?.getSnapshot().id === 'general:new')
        void sourceDraft
          .capture()
          .then((snapshot) => sourceDraft.consume(snapshot.revision))
          .catch(() => undefined)
    }
    return record
  }
  function send() {
    const prompt = draft.trim()
    if (
      !prompt ||
      active ||
      saveFailed ||
      loading ||
      loadFailed ||
      !draftReady ||
      !activeDraft.current
    )
      return
    const ticket = selection.current
    const folderForTurn = workspaceFolder
    const resources = selectionSnapshot(folderForTurn ?? null, scopePaths, scopeDirs)
    const modelForTurn = model
    const selectedSkills = skillDraft.capture()
    const optionsForTurn: AgentTaskOptions = { ...taskOptions, skillIds: selectedSkills }
    void perform(async () => {
      const submitted = await activeDraft.current!.capture()
      if (!alive.current || ticket !== selection.current) return
      const record = await ensureChat()
      if (!alive.current || ticket !== selection.current) return
      const writer = drafts.current.get(record.id)!
      const captured = await writer.capture()
      // One backend transaction binds the working folder, resource snapshot and task.
      await api.send(
        record.id,
        prompt,
        modelForTurn,
        folderForTurn !== undefined
          ? resources
          : resources.files.length || resources.directories.length
            ? { files: resources.files, directories: resources.directories }
            : undefined,
        optionsForTurn,
      )
      if (alive.current && ticket === selection.current && selected.current === record.id)
        skillDraftRef.current.consume(selectedSkills)
      if (captured.text === submitted.text) await writer.consume(captured.revision)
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
  const resources = selectionSnapshot(workspaceFolder ?? null, scopePaths, scopeDirs)
  const controlsDisabled = loading || loadFailed || pending || active || saveFailed || !draftReady
  const newChatAction = (
    <ChatNewButton
      lang={lang}
      label={t.newChat}
      disabled={loading || pending || saveFailed || !chat}
      onClick={() => {
        setError('')
        choose(null)
      }}
    />
  )
  const historyControl = (
    <ChatHistoryControl
      anchorRef={historyAnchor}
      open={historyOpen}
      onToggle={() => {
        if (!historyOpen) headerTarget?.onPrepareHistory?.()
        setHistoryOpen((open) => !open)
      }}
    >
      {historyOpen && (
        <AgentHistoryPanel
          sessions={sessions}
          currentId={chat?.id ?? null}
          anchorRef={historyAnchor}
          placement={headerTarget?.historyPlacement ?? 'below'}
          onOpen={(id) => {
            choose(id)
            setHistoryOpen(false)
            headerTarget?.onShowChat?.()
          }}
          onNew={() => {
            choose(null)
            setHistoryOpen(false)
            headerTarget?.onShowChat?.()
          }}
          onClose={() => setHistoryOpen(false)}
        />
      )}
    </ChatHistoryControl>
  )
  const optionsAction = headerTarget && (
    <ChatOptionsMenu lang={lang} className="ex-tool">
      {(closeMenu) => (
        <>
          {headerTarget.panelActions(closeMenu)}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              closeMenu()
              if (headerTarget.sharedHistory === 'consumer') headerTarget.onOpenSharedHistory?.()
              else {
                headerTarget.onPrepareHistory?.()
                setHistoryOpen(true)
              }
            }}
          >
            <Icon name="recent" size={16} />
            {s('Manage history')}
          </button>
        </>
      )}
    </ChatOptionsMenu>
  )
  const transcript = (
    <>
      {loading ? (
        <p role="status">{t.loading}</p>
      ) : (
        !chat?.entries.length && !loadFailed && <ChatEmpty>{t.empty}</ChatEmpty>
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
    </>
  )
  const footer = (
    <>
      {!!(chat?.archivedAt || chat?.trashedAt) && (
        <div role="status" className="ws-chat-notice">
          {s('Restore this conversation before sending.')}{' '}
          <button
            type="button"
            className="ws-chat-close"
            disabled={pending}
            onClick={() =>
              void perform(async () => {
                if (chat.trashedAt) await api.restore(chat.id)
                else await api.archive(chat.id, false)
                await refresh(chat.id)
              })
            }
          >
            {s('Restore')}
          </button>
        </div>
      )}
      {chat?.saving && (
        <p role="status" className="ws-chat-notice">
          {s('Saving conversation')}
        </p>
      )}
      {chat?.saveError && (
        <div role="alert" className="ws-chat-notice">
          {s('Save needs attention')}: {chat.saveError}{' '}
          <button
            type="button"
            className="ws-chat-close"
            disabled={pending}
            onClick={() =>
              void perform(async () => {
                await api.retrySave(chat.id)
                await refresh(chat.id)
              })
            }
          >
            {s('Retry saving')}
          </button>
        </div>
      )}
      {draftError && (
        <div role="alert" className="ws-chat-notice">
          {s('Save needs attention')}: {draftError}{' '}
          <button
            type="button"
            className="ws-chat-close"
            onClick={() => {
              if (draftReady && activeDraft.current)
                void activeDraft.current
                  .flush()
                  .catch((cause) => setDraftError(errorMessage(cause)))
              else setRetry((value) => value + 1)
            }}
          >
            {s('Retry saving')}
          </button>
        </div>
      )}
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
      <UniversalChatComposer
        resourceKey={chat?.id ?? 'draft'}
        extraControls={
          <>
            <ChatSkillsMenu draft={skillDraft} lang={lang} disabled={controlsDisabled} />
            <AgentTaskOptionsMenu
              lang={lang}
              modelId={model}
              loadSettings={loadSettings}
              value={taskOptions}
              onChange={changeTaskOptions}
              disabled={controlsDisabled}
              workingFolder={workspaceFolder === undefined ? chat?.cwd : workspaceFolder}
              onOpenModels={onOpenModels}
            />
          </>
        }
        attachments={
          <ChatSkillChips
            ids={skillDraft.selected}
            lang={lang}
            onRemove={controlsDisabled ? undefined : (id) => skillDraft.consume([id])}
          />
        }
        labels={{ send: t.send, stop: t.stop }}
        onSelectFiles={onSelectFiles}
        onAddFolder={onAddFolder}
        resources={{
          selection: resources,
          disabled: controlsDisabled,
          model: {
            lang,
            compact: true,
            disabled: controlsDisabled,
            loadSettings,
            initialId: model,
            onChange: setModel,
            translate: s,
            emptyHint: s('Add saved models in Models.'),
            onOpenSettings: onOpenModels,
          },
          sourceOverride:
            workspaceFolder === undefined ? (
              <div className="nawa-composer-source-status pi-folder-row">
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
            ) : undefined,
        }}
        notice={
          active &&
          workspaceFolder !== undefined &&
          chat &&
          workspaceFolder !== chat.cwd && (
            <p className="pi-running-folder" role="status">
              {t.runningFolder}: <bdi>{chat.cwd}</bdi>. {t.nextFolder}
            </p>
          )
        }
        composer={{
          value: draft,
          busy: active,
          readOnly: !draftReady,
          sendDisabled:
            loading ||
            loadFailed ||
            pending ||
            saveFailed ||
            !draftReady ||
            !!draftError ||
            !!chat?.archivedAt ||
            !!chat?.trashedAt,
          onChange: changeDraft,
          onSend: send,
          onStop: () => {
            if (chat)
              void api
                .stop(chat.id)
                .then(() => refresh(chat.id))
                .catch((cause) => {
                  if (alive.current && selected.current === chat.id) setError(errorMessage(cause))
                })
          },
        }}
      />
    </>
  )
  return (
    <UniversalChatPanel
      runtime="agent"
      empty={!loading && !loadFailed && !chat?.entries.length}
      patterns={!loading && !loadFailed}
      label={t.agent}
      headingRef={title}
      newChat={newChatAction}
      history={historyControl}
      options={optionsAction}
      scrollRef={scroll}
      onScroll={() => {
        const el = scroll.current
        if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
      }}
      footer={footer}
    >
      {transcript}
    </UniversalChatPanel>
  )
}
