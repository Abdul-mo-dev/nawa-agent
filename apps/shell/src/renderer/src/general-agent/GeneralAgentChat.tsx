import { chatFailure, chatLabel, chatError } from '@nawa/ui/chat-feedback'
import { computerLabels } from './computer-labels'
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChatNewButton,
  ChatOptionsMenu,
  ChatModelPicker,
  useConversationActions,
  ChatMessageActions,
  CHAT_LABELS,
  exportConversation,
  useChatSkills,
} from '@nawa/ui'
import '@nawa/ui/chat-model-picker.css'
import { RichResponse } from '../chat/rich/RichResponse'
import type {
  AgentChat,
  AgentChatSummary,
  AgentHistoryScope,
  AgentEntry,
  AgentResources,
} from '../../../shared/general-agent-api'
import { Icon } from '../explorer/Icons'
import { useSidebarText } from '../explorer/sidebar-i18n'
import { useI18n } from '../locale'
import { generalAgentLabels } from './labels'
import './general-agent.css'
import { ActivityTimeline } from '../chat/activity/ActivityTimeline'
import { diagnosticText } from '../../../application/directory-actions/activity'
import { agentTurns } from './activity'
import { agentTaskLabels } from '../i18n/strings-general-agent-task'
import { AgentToolApproval } from './AgentToolApproval'
import { ChatHeaderTarget } from '../explorer/chat-header'
import {
  UniversalChatPanel,
  UniversalChatComposer,
  ChatHistoryControl,
  ChatEmpty,
  useChatHistoryState,
} from '../chat/UniversalChatPanel'
import { selectionSnapshot } from '../../../application/ai/directory-selection'
import { ChatResourceMenu } from '../chat/ChatResources'
import { usePanelActivity } from '../explorer/panel-state'
import { AgentHistoryPanel } from './AgentHistoryPanel'
import { DraftBuffer } from '../../../application/history/draft-buffer'
import {
  useAgentTaskControls,
  DEFAULT_AGENT_TASK_PREFERENCES,
  type AgentTaskPreferences,
} from './AgentTaskOptions'
import type { AgentTaskOptions } from '../../../shared/general-agent-context'
import { hasAgentDraftContent, type AgentDraftSettings } from '../../../shared/general-agent-draft'
import { resourceSelectionKey } from '../../../shared/resource-selection'
import { reuseUnchangedEntries } from '../../../shared/reuse-snapshot'
import { agentOutcomeNeedsAttention } from '../../../shared/general-agent-outcome'
import { JumpToLatest, useChatScroll } from '../chat/useChatScroll'
import { ArtifactResultsProvider } from '../chat/results/ArtifactResults'
import '../directory-chat.css'
import '../history/history.css'

const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))
const loadSettings = () => window.aiOffice.getAiSettings()
const NO_PATHS: readonly string[] = []

const TranscriptEntry = memo(function TranscriptEntry({
  role,
  text,
  you,
  chatId,
  turnId,
  showActions = false,
}: Pick<AgentEntry, 'role' | 'text' | 'tool'> & {
  you: string
  chatId?: string
  turnId?: string
  showActions?: boolean
}) {
  const { lang } = useI18n()
  if (role === 'status')
    return (
      <div className="pi-status" dir="auto">
        {text.startsWith('Pi:')
          ? chatError(lang, text)
          : text.startsWith('Unable to save')
            ? chatLabel(lang, 'save')
            : text}
      </div>
    )
  return (
    <div
      className={`ws-chat-msg ws-chat-${role}`}
      aria-label={role === 'assistant' ? 'Nawa' : you}
      dir="auto"
    >
      {role === 'assistant' ? (
        <>
          <RichResponse
            text={text}
            lang={lang}
            scope={chatId && turnId ? { mode: 'agent', chatId, messageId: turnId } : undefined}
          />
          {showActions && <ChatMessageActions text={text} lang={lang} />}
        </>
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
  onSessionChange?: (id: string | null, agent: AgentHistoryScope) => void
  onReplaceChat?: ((id: string) => void) | undefined
  onOpenModels?: () => void
  /** Undefined is the standalone picker; null selects the chat's private folder. */
  workspaceFolder?: string | null
  workspacePicker?: {
    folders: readonly { name: string; path: string }[]
    remove: (path: string | null) => void
    pick: () => Promise<string | null>
    owner: string | undefined
    show: (
      owner: string,
      path: string | null,
      files: readonly string[],
      directories: readonly string[],
    ) => void
  }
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
  request,
  onSessionsChange,
  onSessionChange,
  onReplaceChat,
  onOpenModels,
  workspaceFolder: suppliedFolder,
  workspacePicker,
  onAddFolder,
  onSelectFiles,
  scopePaths = NO_PATHS,
  scopeDirs = NO_PATHS,
}: Props) {
  const { lang } = useI18n()
  const t = generalAgentLabels(lang)
  const { s } = useSidebarText()
  const api = window.nawaGeneralAgent
  const task = agentTaskLabels(lang)
  const [focusTask, setFocusTask] = useState<{ chatId: string; id: string } | null>(null)
  const headerTarget = useContext(ChatHeaderTarget)
  const headerAttached = !!headerTarget
  const modeActive = headerTarget?.active !== false
  const [historyOpen, setHistoryOpen] = useChatHistoryState(
    modeActive && headerTarget?.sharedHistory !== 'consumer',
  )
  const historyAnchor = useRef<HTMLDivElement>(null)
  const [sessions, setSessions] = useState<AgentChatSummary[]>([])
  const [chat, setChat] = useState<AgentChat | null>(null)
  const [model, setModel] = useState('')
  const [taskOptions, setTaskOptions] = useState<AgentTaskPreferences>({
    ...DEFAULT_AGENT_TASK_PREFERENCES,
  })
  const skillSelection = useChatSkills()
  const configurationReady = useRef(false)
  const choices = useRef<AgentDraftSettings>({
    version: 1,
    modelId: '',
    options: { ...DEFAULT_AGENT_TASK_PREFERENCES, skillIds: [] },
  })
  const saveChoices = useCallback((update: Partial<AgentDraftSettings>) => {
    if (!configurationReady.current || !activeDraft.current) return
    const next = { ...choices.current, ...update }
    choices.current = next
    activeDraft.current.replace(activeDraft.current.getSnapshot().text, next)
  }, [])
  const skillDraft = {
    ...skillSelection,
    toggle: (id: string) => {
      skillSelection.toggle(id)
      saveChoices({ options: { ...choices.current.options, skillIds: skillSelection.capture() } })
    },
    consume: (ids: readonly string[]) => {
      skillSelection.consume(ids)
      saveChoices({ options: { ...choices.current.options, skillIds: skillSelection.capture() } })
    },
  }
  const skillDraftRef = useRef(skillDraft)
  skillDraftRef.current = skillDraft
  const changeTaskOptions = useCallback(
    (update: Partial<AgentTaskPreferences>) => {
      setTaskOptions((current) => ({ ...current, ...update }))
      saveChoices({ options: { ...choices.current.options, ...update } })
    },
    [saveChoices],
  )
  const [draft, setDraft] = useState('')
  const [draftReady, setDraftReady] = useState(false)
  const [draftError, setDraftError] = useState<string | null>(null)
  const [draftAgent, setDraftAgent] = useState<AgentDraftSettings>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const loadedList = useRef(false)
  const [pending, setPending] = useState(false)
  const [preparation, setPreparation] = useState<{
    ticket: number
    id?: string
    cancelled: boolean
  } | null>(null)
  const preparingTask = useRef<{ ticket: number; id?: string; cancelled: boolean } | null>(null)
  const [stoppingId, setStoppingId] = useState<string | null>(null)
  const [composerNotice, setComposerNotice] = useState<
    'cancelled' | 'waitingDraft' | 'retry' | null
  >(null)
  const composerInput = useRef<HTMLTextAreaElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const focusedRequest = useRef(0)
  const scroll = useRef<HTMLDivElement>(null)
  const transcriptContent = useRef<HTMLDivElement>(null)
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
  const [deskDiveState, setDeskDiveState] = useState<'paused' | 'reviewing'>()
  const [stopShortcut, setStopShortcut] = useState<string>()
  const [computer, setComputer] = useState<string[]>([])
  useEffect(() => {
    if (!visible || !api?.computerStatus) return
    let live = true
    const update = () =>
      void api
        .computerStatus()
        .then(({ servers: names, shortcut, deskDive }) => {
          if (!live) return
          setDeskDiveState(deskDive)
          setStopShortcut(shortcut)
          setComputer((previous) => (previous.join(',') === names.join(',') ? previous : names))
        })
        .catch(() => {})
    update()
    const timer = setInterval(update, active ? 700 : 2000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [api, active, visible])
  const preparing =
    !!preparation &&
    (preparation.id
      ? preparation.id === selected.current
      : preparation.ticket === selection.current)
  const stopping =
    !!(preparing && preparation?.cancelled) || !!(chat && stoppingId === chat.id && active)
  const composerBusy = active || preparing
  const saveFailed = !!chat?.saveError
  const turns = useMemo(() => (chat ? agentTurns(chat) : []), [chat])
  const scrollState = useChatScroll({
    viewportRef: scroll,
    contentRef: transcriptContent,
    active: visible,
    resetKey: chat?.id ?? 'general:new',
    updateKey: chat,
  })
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
        : running || preparation
          ? { kind: 'busy', text: preparation ? t.preparing : t.running }
          : null,
  )
  const bindDraft = useCallback((buffer: DraftBuffer) => {
    draftSubscription.current?.()
    activeDraft.current = buffer
    const update = () => {
      const snapshot = buffer.getSnapshot()
      setDraft(snapshot.text)
      setDraftAgent(snapshot.agent)
      if (snapshot.agent) {
        choices.current = snapshot.agent
        setModel(snapshot.agent.modelId)
        setTaskOptions(snapshot.agent.options)
        skillDraftRef.current.restore(snapshot.agent.options.skillIds)
      }
      setDraftError(buffer.error)
    }
    update()
    draftSubscription.current = buffer.subscribe(update)
    setDraftReady(true)
  }, [])
  // Only the composer can attach a workspace to a shell agent. Keep the choice
  // with its conversation when the submitted draft is consumed.
  const conversationFolders = useRef(new Map<string, string>())
  const draftId = selected.current ?? 'general:new'
  const workspaceFolder = workspacePicker
    ? (draftAgent?.resources?.opened ?? conversationFolders.current.get(draftId) ?? null)
    : suppliedFolder
  const ownsSelection = !workspacePicker || workspacePicker.owner === draftId
  const liveResources = useMemo<AgentResources>(() => {
    if (!ownsSelection) return selectionSnapshot(null, [], [])
    const scope = selectionSnapshot(workspaceFolder ?? null, scopePaths, scopeDirs)
    return workspaceFolder === undefined
      ? { files: scope.files, directories: scope.directories }
      : scope
  }, [workspaceFolder, scopePaths, scopeDirs, ownsSelection])
  const draftResources =
    workspacePicker ||
    hasAgentDraftContent({ text: draft, agent: draftAgent }) ||
    skillSelection.selected.length
      ? draftAgent?.resources
      : undefined
  configurationReady.current =
    !loading &&
    draftReady &&
    !chat?.archivedAt &&
    !chat?.trashedAt &&
    activeDraft.current?.getSnapshot().id === (selected.current ?? 'general:new')
  const taskResources = draftResources ?? liveResources
  choices.current = {
    version: 1,
    modelId: model,
    options: { ...taskOptions, skillIds: skillSelection.selected },
    // Older drafts may omit opened. Null explicitly selects this chat's private directory.
    resources: workspacePicker
      ? { ...taskResources, opened: workspaceFolder ?? null }
      : taskResources,
  }
  const liveResourceKey = resourceSelectionKey(
    selectionSnapshot(workspacePicker ? null : (workspaceFolder ?? null), scopePaths, scopeDirs),
  )
  const previousLiveResourceKey = useRef(liveResourceKey)
  const showWorkspace = workspacePicker?.show
  useEffect(() => {
    if (!showWorkspace || !draftReady) return
    const draft = activeDraft.current?.getSnapshot()
    if (draft?.id !== draftId) return
    const saved = draft.agent?.resources
    showWorkspace(draftId, workspaceFolder ?? null, saved?.files ?? [], saved?.directories ?? [])
  }, [draftReady, draftId, showWorkspace, workspaceFolder])
  useEffect(() => {
    if (previousLiveResourceKey.current === liveResourceKey) return
    previousLiveResourceKey.current = liveResourceKey
    // An explicit workspace selection change edits the visible draft. Merely
    // restoring a conversation or remounting must retain its recorded context.
    if (configurationReady.current && !preparingTask.current && ownsSelection)
      saveChoices({ resources: liveResources })
  }, [liveResourceKey, liveResources, saveChoices, ownsSelection])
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
  }, [modeActive, headerAttached, visible, setHistoryOpen])

  useEffect(() => {
    if (!visible || !focusTitleRequest || focusedRequest.current === focusTitleRequest) return
    focusedRequest.current = focusTitleRequest
    title.current?.focus()
  }, [visible, focusTitleRequest])

  const apply = useCallback((record: AgentChat) => {
    if (selected.current !== record.id) return
    setChat((previous) => {
      const next = expandedHistory.current ? mergeSnapshot(previous, record) : record
      return previous?.id === next.id
        ? { ...next, entries: reuseUnchangedEntries(previous.entries, next.entries) }
        : next
    })
    summaryVersion.current++
    if (restoreModel.current) {
      restoreModel.current = false
      const draft = drafts.current.get(record.id)?.getSnapshot()
      if (!draft?.agent) {
        setModel(record.modelId)
        const context = [...record.entries]
          .reverse()
          .find((entry) => entry.role === 'user' && entry.activity?.context)?.activity?.context
        if (context)
          setTaskOptions({
            reasoning: context.reasoning.requested,
            projectInstructions: context.projectInstructions,
            approvalMode: context.approvalMode,
            computerModelId: context.computerModelId,
          })
      }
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
        specialistId: record.specialistId,
        specialistName: record.specialistName,
        builtinRole: record.builtinRole,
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
      setFocusTask(null)
      if (id && selected.current === id) {
        void refresh(id)
        return
      }
      selected.current = id
      selection.current++
      expandedHistory.current = false
      sequence.current++
      restoreModel.current = !!id
      const nextDraft = drafts.current.get(id ?? 'general:new')
      setError('')
      setLoadFailed(false)
      setChat(null)
      setModel('')
      setTaskOptions({ ...DEFAULT_AGENT_TASK_PREFERENCES })
      skillDraftRef.current.reset()
      setDraftAgent(undefined)
      setComposerNotice(null)
      if (nextDraft) bindDraft(nextDraft)
      else {
        setDraft('')
        setDraftReady(false)
      }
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

  const perform = useCallback(async (action: () => Promise<void>) => {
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
  }, [])

  const changeDraft = (value: string) => {
    if (draftReady && !chat?.archivedAt && !chat?.trashedAt)
      activeDraft.current?.replace(value, choices.current)
  }
  async function ensureChat() {
    if (chat) return chat
    const ticket = selection.current
    const sourceDraft = activeDraft.current
    const record = await api.create()
    const nextDraft = await DraftBuffer.load(record.id, window.nawaHistory)
    if (sourceDraft)
      nextDraft.replace(sourceDraft.getSnapshot().text, sourceDraft.getSnapshot().agent)
    await nextDraft.flush()
    drafts.current.set(record.id, nextDraft)
    if (alive.current && ticket === selection.current) {
      // Include typing that arrived during chat creation, then redirect future edits atomically.
      if (sourceDraft)
        nextDraft.replace(sourceDraft.getSnapshot().text, sourceDraft.getSnapshot().agent)
      selected.current = record.id
      bindDraft(nextDraft)
      apply(record)
      if (sourceDraft?.getSnapshot().id === 'general:new')
        await sourceDraft.capture().then((snapshot) => sourceDraft.consume(snapshot.revision))
    }
    return record
  }
  function send() {
    const prompt = draft.trim()
    if (
      !prompt ||
      busy.current ||
      active ||
      saveFailed ||
      loading ||
      loadFailed ||
      !draftReady ||
      pending ||
      chat?.saving ||
      chat?.archivedAt ||
      chat?.trashedAt ||
      !activeDraft.current
    )
      return
    const ticket = selection.current
    const resources = choices.current.resources
    const modelForTurn = model
    const selectedSkills = skillDraft.capture()
    const optionsForTurn: AgentTaskOptions = { ...taskOptions, skillIds: selectedSkills }
    const start = { ticket, id: chat?.id, cancelled: false, accepted: false }
    preparingTask.current = start
    setPreparation({ ticket, id: start.id, cancelled: false })
    setStoppingId(null)
    setComposerNotice(null)
    scrollState.followLatest()
    void perform(async () => {
      try {
        const submitted = await activeDraft.current!.capture()
        if (!alive.current || ticket !== selection.current || start.cancelled) return
        const record = await ensureChat()
        start.id = record.id
        if (alive.current) setPreparation({ ticket, id: record.id, cancelled: start.cancelled })
        if (!alive.current || ticket !== selection.current || start.cancelled) return
        const writer = drafts.current.get(record.id)!
        const captured = await writer.capture()
        if (start.cancelled) return
        // One backend transaction binds the working folder, resource snapshot and task.
        await api.send(
          record.id,
          prompt,
          modelForTurn,
          resources &&
            ('opened' in resources || resources.files.length || resources.directories.length)
            ? resources
            : undefined,
          optionsForTurn,
        )
        if (workspacePicker && resources?.opened)
          conversationFolders.current.set(record.id, resources.opened)
        start.accepted = true
        if (captured.text === submitted.text) await writer.consume(captured.revision)
        const retained = writer.getSnapshot()
        if (retained.agent)
          writer.replace(retained.text, {
            ...retained.agent,
            options: {
              ...retained.agent.options,
              skillIds: retained.agent.options.skillIds.filter(
                (id) => !selectedSkills.includes(id),
              ),
            },
          })
        if (alive.current && ticket === selection.current && selected.current === record.id) {
          skillDraftRef.current.restore(writer.getSnapshot().agent?.options.skillIds ?? [])
          if (!retained.agent && optionsForTurn.execution)
            setTaskOptions(({ execution: _execution, ...rest }) => rest)
        }
        await refresh(record.id)
      } catch (cause) {
        if (!start.cancelled) throw cause
      } finally {
        if (preparingTask.current === start) {
          preparingTask.current = null
          if (alive.current) {
            setPreparation(null)
            if (
              start.cancelled &&
              !start.accepted &&
              (ticket === selection.current || start.id === selected.current)
            )
              setComposerNotice('cancelled')
          }
        }
      }
    })
  }
  function stopTask(includeBackgroundPreparation = false) {
    const start = preparingTask.current
    const isPreparing =
      start &&
      (includeBackgroundPreparation ||
        start.id === selected.current ||
        start.ticket === selection.current)
    const id = isPreparing ? start.id : chat?.id
    if (isPreparing) {
      start.cancelled = true
      setPreparation({ ticket: start.ticket, id: start.id, cancelled: true })
    }
    if (!id) return
    setStoppingId(id)
    void api
      .stop(id)
      .then(() => refresh(id))
      .catch((cause) => {
        if (alive.current && selected.current === id) {
          setStoppingId(null)
          setError(errorMessage(cause))
        }
      })
  }
  const freshChat = () =>
    void perform(async () => {
      const ticket = selection.current
      // Dedicated tabs own saved conversations and never share the sidebar's blank draft.
      if (chat?.specialistId || onReplaceChat || (workspacePicker && selected.current)) {
        const next = chat?.specialistId
          ? await api.startSpecialist(chat.specialistId)
          : await api.create()
        if (!alive.current || ticket !== selection.current) return
        onReplaceChat?.(next.id)
        choose(next.id)
        setHistoryOpen(false)
        requestAnimationFrame(() => composerInput.current?.focus())
        return
      }
      // Preserve an unfinished new-chat draft as a real history item before making
      // the New action fresh. Existing conversation drafts already have an owner.
      const blank =
        drafts.current.get('general:new') ??
        (await DraftBuffer.load('general:new', window.nawaHistory))
      drafts.current.set('general:new', blank)
      await blank.flush()
      const prior = blank.getSnapshot()
      if (hasAgentDraftContent(prior) && selected.current === null) {
        const record = await ensureChat()
        await api.rename(record.id, prior.text.trim().slice(0, 80) || t.savedDraft)
      } else if (hasAgentDraftContent(prior)) {
        const record = await api.create()
        const saved = await DraftBuffer.load(record.id, window.nawaHistory)
        saved.replace(prior.text, prior.agent)
        await saved.flush()
        drafts.current.set(record.id, saved)
        await api.rename(record.id, prior.text.trim().slice(0, 80) || t.savedDraft)
        await blank.consume(prior.revision)
      } else if (prior.agent) {
        blank.replace('', undefined)
        await blank.flush()
      }
      if (!alive.current || ticket !== selection.current) return
      // A new shell chat gets its own draft and never reuses the previous folder selection.
      const next = workspacePicker ? await api.create() : null
      if (!alive.current || ticket !== selection.current) return
      choose(next?.id ?? null)
      setHistoryOpen(false)
      requestAnimationFrame(() => composerInput.current?.focus())
    })
  const editAndRetry = (original: AgentEntry, resume = false) =>
    void perform(async () => {
      if (!activeDraft.current || active || !draftReady || chat?.archivedAt || chat?.trashedAt)
        return
      const writer = activeDraft.current
      const ticket = selection.current
      const user = resume ? await api.recovery(chat!.id, original.id) : original
      if (!alive.current || ticket !== selection.current) return
      const prior = await writer.capture()
      if (hasAgentDraftContent(prior)) {
        const preserved = await api.create()
        const saved = await DraftBuffer.load(preserved.id, window.nawaHistory)
        saved.replace(prior.text, prior.agent)
        await saved.flush()
        await api.rename(preserved.id, prior.text.trim().slice(0, 80) || t.savedDraft)
        drafts.current.set(preserved.id, saved)
      }
      if (!alive.current || ticket !== selection.current) return
      const context = user.activity?.context
      const settings: AgentDraftSettings = {
        version: 1,
        modelId: context?.model.profileId ?? chat?.modelId ?? '',
        options: {
          reasoning: context?.reasoning.requested ?? 'default',
          skillIds: context?.skills.map((skill) => skill.id) ?? [],
          projectInstructions: context?.projectInstructions ?? true,
          approvalMode: context?.approvalMode ?? 'ask',
          computerModelId: context?.computerModelId,
          ...(context?.execution ? { execution: context.execution } : {}),
        },
        resources: user.activity?.resources ?? { files: [], directories: [] },
      }
      writer.replace(user.text, settings)
      await writer.flush()
      setComposerNotice('retry')
      requestAnimationFrame(() => composerInput.current?.focus())
    })
  const chatId = chat?.id
  const { specialistName, specialistId, builtinRole } = chat ?? {}
  useEffect(() => {
    if (!chatId && selected.current) return
    onSessionChange?.(
      chatId ?? null,
      builtinRole === 'computer'
        ? { kind: 'computer' }
        : specialistName
          ? { kind: 'specialist', name: specialistName, id: specialistId ?? undefined }
          : { kind: 'general' },
    )
  }, [chatId, specialistName, specialistId, builtinRole, onSessionChange])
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
  const { capturePrependAnchor } = scrollState
  const earlier = useCallback(() => {
    if (!chat?.before) return
    const { id, before } = chat
    expandedHistory.current = true
    const ticket = selection.current
    void perform(async () => {
      const page = await api.getHistory(id, before)
      if (selection.current !== ticket || selected.current !== id || !alive.current) return
      capturePrependAnchor()
      setChat((current) => {
        if (current?.id !== id || current.before !== before) return current
        return { ...current, entries: [...page.entries, ...current.entries], before: page.before }
      })
    })
  }, [api, chat, perform, capturePrependAnchor])
  useEffect(() => {
    if (!focusTask || chat?.id !== focusTask.chatId || loading || pending || loadFailed || error)
      return
    const target = transcriptContent.current?.querySelector<HTMLElement>(
      '[data-task-id="' + focusTask.id + '"]',
    )
    if (target) {
      const frame = requestAnimationFrame(() => {
        target.scrollIntoView?.({ block: 'start' })
        setFocusTask(null)
      })
      return () => cancelAnimationFrame(frame)
    }
    if (chat.before) earlier()
    else setFocusTask(null)
  }, [focusTask, chat, loading, pending, loadFailed, error, earlier])
  const resources = draftResources
    ? selectionSnapshot(
        draftResources.opened ?? null,
        draftResources.files,
        draftResources.directories,
      )
    : selectionSnapshot(
        liveResources.opened ?? null,
        liveResources.files,
        liveResources.directories,
      )
  const chooseWorkspace = (path: string | null) => {
    conversationFolders.current.delete(draftId)
    saveChoices({ resources: selectionSnapshot(path, resources.files, resources.directories) })
  }
  const savedResourceDiffers =
    !workspacePicker &&
    !!draftResources &&
    resourceSelectionKey(resources) !==
      resourceSelectionKey(selectionSnapshot(workspaceFolder ?? null, scopePaths, scopeDirs))
  const workingFolder =
    draftResources && 'opened' in draftResources
      ? draftResources.opened
      : workspaceFolder === undefined
        ? chat?.cwd
        : workspaceFolder
  const controlsDisabled =
    loading ||
    loadFailed ||
    pending ||
    active ||
    saveFailed ||
    !!chat?.saving ||
    !draftReady ||
    !!chat?.archivedAt ||
    !!chat?.trashedAt
  const folderSource =
    workspaceFolder === undefined ? (
      <div className="nawa-composer-source-status pi-folder-row">
        {workingFolder && (
          <>
            <Icon name="folder" size={16} />
            <span title={workingFolder}>
              <span className="pi-folder-label">{t.folder}</span>
              <bdi>{workingFolder}</bdi>
            </span>
          </>
        )}
        <button
          type="button"
          className="pi-folder-button"
          disabled={controlsDisabled}
          title={t.chooseFolder}
          aria-label={t.chooseFolder}
          onClick={() =>
            void perform(async () => {
              const record = await ensureChat()
              const picked = await api.pickFolder(record.id)
              apply(picked)
              if (picked.cwd !== record.cwd) {
                const current = choices.current.resources
                saveChoices({
                  resources: {
                    files: current?.files ?? [],
                    directories: current?.directories ?? [],
                  },
                })
              }
            })
          }
        >
          {t.chooseFolder}
        </button>
      </div>
    ) : null
  const addFolderControl = workspacePicker
    ? () => {
        const ticket = selection.current
        void perform(async () => {
          const path = await workspacePicker.pick()
          if (path && ticket === selection.current && alive.current) chooseWorkspace(path)
        })
      }
    : onAddFolder
  const headerControls = (
    <>
      {folderSource}
      {(!folderSource || onSelectFiles || addFolderControl) && (
        <ChatResourceMenu
          key={chat?.id ?? 'draft'}
          selection={resources}
          disabled={controlsDisabled}
          folders={workspacePicker?.folders}
          onChooseFolder={chooseWorkspace}
          onDetachFolder={workspacePicker ? () => chooseWorkspace(null) : undefined}
          onRemoveContext={
            workspacePicker
              ? (path) => {
                  workspacePicker.remove(path)
                  if (path === null) conversationFolders.current.delete(draftId)
                  saveChoices({
                    resources: selectionSnapshot(
                      path === null ? null : resources.opened,
                      resources.files.filter((item) => path !== null && item !== path),
                      resources.directories.filter((item) => path !== null && item !== path),
                    ),
                  })
                }
              : undefined
          }
          onSelectFiles={onSelectFiles}
          onAddFolder={addFolderControl}
        />
      )}
      <ChatModelPicker
        panel="agent"
        lang={lang}
        compact
        placement="below"
        reasoning={taskOptions.reasoning}
        disabled={controlsDisabled}
        loadSettings={loadSettings}
        initialId={model}
        onChange={(id, reasoning) => {
          setModel(id)
          if (reasoning !== undefined) {
            setTaskOptions((current) => ({ ...current, reasoning }))
            saveChoices({ modelId: id, options: { ...choices.current.options, reasoning } })
          } else saveChoices({ modelId: id })
        }}
        translate={s}
        emptyHint={s('Add saved models in Models.')}
        onOpenSettings={onOpenModels}
      />
    </>
  )
  const newChatAction = (
    <ChatNewButton
      lang={lang}
      label={t.newChat}
      disabled={loading || pending || saveFailed || !draftReady}
      onClick={freshChat}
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
      {historyOpen &&
        (headerTarget?.historyOpen === undefined ||
          headerTarget.historyPanel ||
          headerTarget.historyAnchor) && (
          <AgentHistoryPanel
            sessions={sessions}
            currentId={chat?.id ?? null}
            anchorRef={headerTarget?.historyAnchor ?? historyAnchor}
            placement={headerTarget?.historyPlacement ?? 'below'}
            panelTarget={headerTarget?.historyPanel}
            onOpen={(id) => {
              choose(id)
              setHistoryOpen(false)
              headerTarget?.onShowChat?.()
            }}
            onNew={() => {
              freshChat()
              headerTarget?.onShowChat?.()
            }}
            onClose={() => setHistoryOpen(false)}
          />
        )}
    </ChatHistoryControl>
  )
  const agentControls = useAgentTaskControls({
    lang,
    modelId: model,
    allowComputerModel: !chat?.specialistName,
    loadSettings,
    value: taskOptions,
    onOpenTask: (selectedTask) => {
      choose(selectedTask.chatId)
      setFocusTask(selectedTask)
    },
    onChange: changeTaskOptions,
    disabled: controlsDisabled,
    workingFolder,
    onOpenModels,
  })
  const chatActions = useConversationActions({
    lang,
    pinKey: 'agent:' + chat?.id,
    title: chat?.title ?? '',
    archived: !!chat?.archivedAt,
    disabled: pending || active || loading || !draftReady || saveFailed || !!chat?.saving,
    rename: (title) =>
      chat &&
      void perform(async () => {
        await activeDraft.current?.flush()
        await api.rename(chat.id, title)
        await refresh(chat.id)
      }),
    archive: () =>
      chat &&
      void perform(async () => {
        await activeDraft.current?.flush()
        await api.archive(chat.id, !chat.archivedAt)
        await refresh(chat.id)
      }),
    trash: () =>
      chat &&
      void perform(async () => {
        await activeDraft.current?.flush()
        await api.delete(chat.id)
        setSessions((old) => old.filter((item) => item.id !== chat.id))
        if (selected.current === chat.id) choose(null)
      }),
  })
  const optionsAction = (
    <ChatOptionsMenu lang={lang} className="ex-tool">
      {(closeMenu) => (
        <>
          {headerTarget?.panelActions(closeMenu)}
          {!!chat?.entries.length && !chat.trashedAt && chatActions.menuItems}
          {agentControls.menuItems}
          {!!chat?.entries.length &&
            (['md', 'archive'] as const).map((format) => (
              <button
                key={format}
                type="button"
                role="menuitem"
                disabled={pending || loading || !api.export}
                onClick={() => {
                  if (format === 'archive' && !window.confirm(chatLabel(lang, 'confirm'))) return
                  void perform(async () => {
                    const exported = await api.export(chat.id)
                    exportConversation(
                      exported.chat.title,
                      exported.entries.flatMap((entry) =>
                        entry.role === 'user' || entry.role === 'assistant'
                          ? [{ role: entry.role, text: entry.text }]
                          : [],
                      ),
                      format,
                      format === 'archive' ? exported : undefined,
                    )
                  })
                }}
              >
                <Icon name="download" size={16} />
                {format === 'archive' ? t.debugExport : CHAT_LABELS[lang].export}
              </button>
            ))}
          {headerTarget?.historyOpen === undefined && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                closeMenu()
                if (headerTarget?.sharedHistory === 'consumer') headerTarget.onOpenSharedHistory?.()
                else {
                  headerTarget?.onPrepareHistory?.()
                  setHistoryOpen(true)
                }
              }}
            >
              <Icon name="recent" size={16} />
              {s('Manage history')}
            </button>
          )}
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
      {turns.map(({ user, originUserId, activity, messages, outputs, outputRevision }) => {
        const lastAnswer = [...messages].reverse().find((entry) => entry.role === 'assistant')
        const settled = activity.status !== 'running' && activity.status !== 'waiting'
        return (
          <ArtifactResultsProvider
            key={activity.id}
            chatId={chat?.id}
            turnId={originUserId}
            cwd={activity.scope?.cwd}
            receipts={outputs}
            revision={outputRevision}
            terminal={settled}
            active={visible && modeActive}
          >
            {user && (
              <>
                <div data-task-id={user.id} />
                <TranscriptEntry {...user} you={t.you} />
              </>
            )}
            {messages
              .filter((entry) => entry.id !== 'storage-error' || !chat?.saveError)
              .map((entry) => (
                <TranscriptEntry
                  key={entry.id}
                  {...entry}
                  you={t.you}
                  chatId={chat?.id}
                  turnId={originUserId}
                  showActions={settled && entry.id === lastAnswer?.id}
                />
              ))}
            {user?.activity &&
              (user.activity.checkpoint ||
                (user.activity.usage && user.activity.context?.execution) ||
                activity.steps.some(
                  (step) => step.commandGrant === 'reused' || step.computerGrant === 'reused',
                )) && (
                <details className="pi-progress">
                  <summary>
                    {task.progress}
                    {user.activity.checkpoint &&
                      ' · ' +
                        user.activity.checkpoint.completed +
                        '/' +
                        user.activity.checkpoint.steps.length}
                  </summary>
                  {user.activity.checkpoint && (
                    <>
                      <ol>
                        {user.activity.checkpoint.steps.map((step, i) => (
                          <li key={i}>
                            {i < user.activity!.checkpoint!.completed ? '✓ ' : ''}
                            <bdi>{step}</bdi>
                          </li>
                        ))}
                      </ol>
                      <p dir="auto">{user.activity.checkpoint.note}</p>
                    </>
                  )}
                  {user.activity.usage && (
                    <p>
                      {task.usage} · {user.activity.usage.requests} / {user.activity.usage.tokens}
                    </p>
                  )}
                  {activity.steps
                    .filter(
                      (step) => step.commandGrant === 'reused' || step.computerGrant === 'reused',
                    )
                    .map((step) => (
                      <p key={step.id}>
                        {task.reused} ·{' '}
                        {step.computerGrant === 'reused'
                          ? computerLabels[lang].window
                          : chatLabel(lang, 'terminal')}
                      </p>
                    ))}
                </details>
              )}
            <ActivityTimeline
              verification={user?.activity?.verification?.status}
              activity={activity}
              loadDetails={loadDetails}
            />
            {user?.activity &&
              settled &&
              (['failed', 'cancelled', 'incomplete'].includes(activity.status) ||
                agentOutcomeNeedsAttention(activity.taskOutcome)) && (
                <div className="pi-retry-actions">
                  {['failed', 'cancelled', 'incomplete'].includes(activity.status) && (
                    <button
                      type="button"
                      className="ws-chat-close"
                      disabled={controlsDisabled}
                      onClick={() => editAndRetry(user, true)}
                    >
                      {task.resume}
                    </button>
                  )}
                  <button
                    type="button"
                    className="ws-chat-close"
                    disabled={controlsDisabled}
                    onClick={() => editAndRetry(user)}
                  >
                    {t.editAndRetry}
                  </button>
                </div>
              )}
          </ArtifactResultsProvider>
        )
      })}
    </>
  )
  const footer = (
    <>
      {preparation && !preparing && (
        <div role="status" className="ws-chat-notice">
          {preparation.cancelled ? t.stopping : t.backgroundPreparation}{' '}
          <button
            type="button"
            className="ws-chat-close"
            disabled={preparation.cancelled}
            onClick={() => stopTask(true)}
          >
            {t.cancelPreparation}
          </button>
        </div>
      )}
      {(preparing || stopping) && (
        <p role="status" className="ws-chat-notice">
          {stopping ? t.stopping : t.preparing}
        </p>
      )}
      {composerBusy && !stopping && !!draft.trim() && (
        <p role="status" className="ws-chat-notice">
          {t.waitingDraft}
        </p>
      )}
      {composerNotice && !composerBusy && (
        <p role="status" className="ws-chat-notice">
          {composerNotice === 'cancelled'
            ? t.preparationCancelled
            : composerNotice === 'retry'
              ? t.retryDraft
              : t.draftReadyToSend}
        </p>
      )}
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
          {s('Save needs attention')}: {chatError(lang, chat.saveError, 'save')}{' '}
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
          {s('Save needs attention')}: {chatError(lang, draftError, 'save')}{' '}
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
      {computer.length > 0 && (
        <div className="pi-computer-live" role="status">
          <span>
            {chat?.desktopControl ? computerLabels[lang].taskActive : computerLabels[lang].live} ·{' '}
            <bdi>{chat?.desktopControl ?? computer.join(', ')}</bdi>
            {chat?.computerProgress && computer.includes(chat.computerProgress.server) && (
              <>
                {' · '}
                <bdi>{chat.computerProgress.tool}</bdi>
                {chat.computerProgress.windowId && (
                  <>
                    {' '}
                    · {computerLabels[lang].window} <bdi>{chat.computerProgress.windowId}</bdi>
                  </>
                )}
              </>
            )}
            {deskDiveState && <> · {computerLabels[lang][deskDiveState]}</>}
          </span>
          <button
            type="button"
            className="ex-secondary"
            title={computerLabels[lang].emergency}
            onClick={() =>
              void api
                .manageMcp({ action: 'stopComputer' })
                .then(() => setComputer([]))
                .catch((cause) => setError(errorMessage(cause)))
            }
          >
            {computerLabels[lang].stop}
            {stopShortcut && (
              <>
                {' '}
                · <bdi>{stopShortcut}</bdi>
              </>
            )}
          </button>
        </div>
      )}
      {!!chat?.jobs?.length && (
        <div className="pi-jobs">
          {chat.jobs.map((job) => (
            <div key={job.id} className="pi-job">
              <details>
                <summary>
                  {chatLabel(lang, 'running')} · {chatLabel(lang, 'terminal')}
                </summary>
                <pre dir="ltr">{job.command}</pre>
                <pre dir="ltr">{job.tail}</pre>
              </details>
              <button
                type="button"
                className="ws-chat-close"
                onClick={() =>
                  void api
                    .stopCommand(chat.id, job.id)
                    .catch((cause) => setError(errorMessage(cause)))
                }
              >
                {task.stopCommand}
              </button>
            </div>
          ))}
        </div>
      )}
      {!!chat?.approvals.length && (
        <div className="pi-approvals">
          {chat.approvals.map((approval) => (
            <AgentToolApproval
              key={approval.id}
              approval={approval}
              cwd={chat.cwd}
              disabled={pending || stopping}
              onError={setError}
              onDecision={(allow, repeat, reviewed) =>
                void perform(async () => {
                  if (reviewed) await api.decide(chat.id, approval.id, allow, false, reviewed)
                  else if (repeat) await api.decide(chat.id, approval.id, allow, repeat)
                  else await api.decide(chat.id, approval.id, allow)
                  await refresh(chat.id)
                })
              }
            />
          ))}
        </div>
      )}
      {error && (
        <div className="ws-chat-notice" role="alert">
          {chatError(lang, error)}{' '}
          {onOpenModels && chatFailure(error) === 'model' && (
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
        labels={{ send: t.send, stop: preparing && !active ? t.cancelPreparation : t.stop }}
        notice={
          <>
            {agentControls.notice && <p role="status">{agentControls.notice}</p>}
            {savedResourceDiffers && (
              <p className="pi-running-folder" role="status">
                {t.savedContext}
                {resources.opened && (
                  <>
                    : <bdi>{resources.opened}</bdi>
                  </>
                )}
                <button
                  type="button"
                  className="ws-chat-close"
                  disabled={controlsDisabled}
                  onClick={() => saveChoices({ resources: liveResources })}
                >
                  {t.useCurrentContext}
                </button>
              </p>
            )}
            {active && workspaceFolder && chat && workspaceFolder !== chat.cwd && (
              <p className="pi-running-folder" role="status">
                {t.runningFolder}: <bdi>{chat.cwd}</bdi>. {t.nextFolder}
              </p>
            )}
          </>
        }
        composer={{
          value: draft,
          busy: composerBusy,
          textareaRef: composerInput,
          readOnly:
            !draftReady || (pending && !preparing) || !!chat?.archivedAt || !!chat?.trashedAt,
          sendDisabled:
            loading ||
            loadFailed ||
            pending ||
            saveFailed ||
            !!chat?.saving ||
            !draftReady ||
            !!draftError ||
            !!chat?.archivedAt ||
            !!chat?.trashedAt,
          onChange: changeDraft,
          onSend: send,
          onQueue: () => {
            if (draft.trim()) setComposerNotice('waitingDraft')
          },
          onStop: () => stopTask(),
        }}
      />
    </>
  )
  return (
    <UniversalChatPanel
      runtime="agent"
      displayTitle={chat?.entries.length ? chat.title : (chat?.specialistName ?? undefined)}
      empty={!loading && !loadFailed && !chat?.entries.length}
      patterns={!loading && !loadFailed}
      label={chat?.specialistName ?? t.agent}
      headingRef={title}
      newChat={newChatAction}
      headerControls={headerControls}
      history={historyControl}
      options={optionsAction}
      before={
        <>
          {agentControls.panel}
          {chatActions.prompt}
        </>
      }
      scrollRef={scroll}
      contentRef={transcriptContent}
      onScroll={scrollState.onScroll}
      scrollControl={
        scrollState.showJumpToLatest && <JumpToLatest onClick={scrollState.jumpToLatest} />
      }
      footer={footer}
    >
      {transcript}
    </UniversalChatPanel>
  )
}
