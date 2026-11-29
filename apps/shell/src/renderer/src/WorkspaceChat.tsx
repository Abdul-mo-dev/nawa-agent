// Modified for Nawa: product branding and upgrade compatibility.
import { WorkflowController } from './directory-actions/workflow-controller'
import { AnswerSourceStatus, SourceStatusBar } from './SourceStatus'

import { WorkflowCard } from './directory-actions/WorkflowCard'
import { directoryInspectionSkill } from './directory-actions/inspection-skill'
import { format } from '@nawa/i18n'
import { analyticsResultStrings } from './i18n/strings-analytics-result'
import { analyticsSkill } from './analytics/skill'
import { selectedTableTaskContext } from './analytics/task-context'
import { PrepareExportButton } from './analytics/PrepareExportButton'
import { prepareMyAgentKnowledgeSkill } from './rag/myagent-skill'
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { ChatHeaderTarget } from './explorer/chat-header'
import {
  AgentLoop,
  agentRunCompletion,
  type AgentMessage,
  type AgentTransport,
} from '@nawa/agent-core'
import { applyChatModel, chatModelLabel, agentPolicyOf } from '@nawa/ai-provider/browser'
import {
  AiComposer,
  Markdown,
  ChatModelPicker,
  ChatPanelHeader,
  ChatOptionsMenu,
  ChatBranchMenu,
  ChatNewButton,
  ChatMessageActions,
  CHAT_LABELS,
  questionIndex,
  turnEnd,
  isFinalAnswer,
  exportConversation,
  AiQueueStrip,
  AI_QUEUE_LABELS,
  useChatRunQueue,
  agentStatusText,
} from '@nawa/ui'
import '@nawa/ui/ai-queue-strip.css'
import '@nawa/ui/markdown.css'
import '@nawa/ui/chat-model-picker.css'
import type {
  ConversationRecord,
  HistoryComparison,
  HistoryMessage,
  HistoryScope,
} from '../../shared/conversation-api'
import type { DirectoryActivity } from '../../shared/directory-activity'
import type { DirectoryCitation, DirectoryValidation } from '../../shared/directory-evidence'
import { directoryRoute, routedDirectorySkill } from './directory-actions/routing'
import { analyticalHistoryContext } from './analytics/history-context'
import { workbookOverviewMetadata } from './directory-actions/workbook-metadata'
import { directoryCommitText } from '../../shared/directory-actions-api'
import { isWithin, pathKey } from './explorer/model'
import {
  historicalIntent,
  historyCandidates,
  restoreCompletedHistory,
  actionCheckpoints,
  isResumeRequest,
} from './directory-actions/evidence'
import { ActivityTimeline } from './directory-actions/ActivityTimeline'
import { WORKSHEET_BOUNDS_GUIDANCE } from './directory-actions/inspection-evidence'
import {
  activityTargets,
  activityToolName,
  diagnosticText,
  finishActivity,
  finishActivityStep,
  startActivityStep,
  TextFrameBuffer,
} from './directory-actions/activity'
import { createDirectorySkill } from './ai/directory-skill'
import { selectionKey, selectionSnapshot, type DirectorySelection } from './ai/directory-selection'
import { createShellTransport } from './ai/transport'
import { Icon } from './explorer/Icons'
import {
  ConversationBuffer,
  flushDetachedBuffers,
  initializeHistory,
  retainUntilSaved,
} from './history/conversation-buffer'
import { HistoryPanel } from './history/HistoryPanel'
import { ApprovalCard } from './directory-actions/ApprovalCard'
import {
  ApprovalController,
  DirectoryActionClient,
  directoryMutationSkill,
} from './directory-actions/controller'
import { ChangeNotice } from './history/ChangeNotice'
import { PanelDialog } from './explorer/PanelDialog'
import { usePanelActivity } from './explorer/panel-state'
import { useSidebarText } from './explorer/sidebar-i18n'
import { aiLangDirective, useI18n } from './locale'
import './history/history.css'
import './directory-chat.css'

interface WorkspaceChatProps {
  folder: string | null
  folderName: string
  registeredRoots: string[]
  onAddFolder?: () => void
  onSelectFiles?: () => void
  onNavigateToFolder?: (path: string | null) => boolean
  scopePaths: string[]
  scopeDirs?: string[]
  onOpenFile: (path: string) => void
  onClose: () => void
}
interface SessionControls {
  leave: () => Promise<void>
  model: () => string
}
const emptyControls: SessionControls = { leave: async () => {}, model: () => '' }
const messageText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))
type PendingSend = {
  question: string
  displayText?: string
  scope?: HistoryScope
  userId?: string
  answerOnly?: boolean
  previousAnswer?: string
}

/** Unchanged transcript rows do not re-render Markdown for every streamed token. */
const DirectoryMessage = memo(function DirectoryMessage({
  message,
  onReview,
  onCitation,
  actions,
}: {
  message: HistoryMessage
  onReview?: () => void
  onCitation: (citation: DirectoryCitation) => void
  actions?: (renderMessage?: (editor: ReactNode) => ReactNode) => ReactNode
}) {
  const { s } = useSidebarText()
  // Activity has its own quiet row, never an empty message attributed to Nawa.
  // This also fixes the display of activity-only records already saved in history.
  if (!message.text && !message.activity) return null
  const renderMessage = (editor: ReactNode) => (
    <div
      className={`ws-chat-msg ws-chat-${message.role}${message.error ? ' ws-chat-error' : ''}`}
      aria-label={message.role === 'user' ? s('You') : 'Nawa'}
      title={[message.modelLabel, new Date(message.createdAt).toLocaleString()]
        .filter(Boolean)
        .join(' · ')}
    >
      <div dir="auto">
        {message.role === 'assistant' ? (
          <Markdown
            text={message.text}
            nav={{
              scheme: 'RAG:',
              isAllowed: (href) => !!message.citations?.some((c) => c.id === href),
              onNavigate: (href) => {
                const citation = message.citations?.find((c) => c.id === href)
                if (citation) onCitation(citation)
              },
            }}
          />
        ) : (
          (editor ?? message.text)
        )}
      </div>
      {message.role !== 'user' && actions?.()}
      {message.role === 'assistant' &&
        message.request?.outcome === 'completed' &&
        !!message.request.evidence?.length && (
          <AnswerSourceStatus evidence={message.request.evidence} at={message.createdAt} />
        )}
    </div>
  )
  return (
    <>
      {message.activity && <ActivityTimeline activity={message.activity} onReview={onReview} />}
      {message.text &&
        (message.role === 'user' && actions ? actions(renderMessage) : renderMessage(null))}
    </>
  )
})

export function WorkspaceChat(props: WorkspaceChatProps) {
  return <HistoryWorkspace key={props.folder ?? 'nawa-main-selection'} {...props} />
}

function HistoryWorkspace(props: WorkspaceChatProps) {
  const { s } = useSidebarText()
  const { lang } = useI18n()
  const [session, setSession] = useState<ConversationRecord | null>(null)
  const [mountVersion, setMountVersion] = useState(0)
  const [historyVersion, setHistoryVersion] = useState(0)
  const [historyOpen, setHistoryOpen] = useState(false)
  const historyAnchorRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [transitioning, setTransitioning] = useState(false)
  const [retry, setRetry] = useState(0)
  const [pendingSend, setPendingSend] = useState<PendingSend | undefined>()
  const [lastDeletedId, setLastDeletedId] = useState<string | null>(null)
  const controls = useRef<SessionControls>(emptyControls)
  const transitionLock = useRef(false)
  const alive = useRef(true)
  const folderKey = props.folder ?? 'nawa-main-selection'
  const remember = (record: ConversationRecord) => {
    try {
      localStorage.setItem(
        `nawa.history-active:${record.folder ?? 'nawa-main-selection'}`,
        record.id,
      )
    } catch {
      /* UI preference only. */
    }
  }
  const activate = (record: ConversationRecord, pending?: PendingSend) => {
    if (!alive.current) return
    setSession(record)
    setPendingSend(pending)
    setMountVersion((value) => value + 1)
    remember(record)
    setHistoryVersion((value) => value + 1)
  }
  useEffect(() => {
    alive.current = true
    let live = true
    setLoading(true)
    setError(null)
    void (async () => {
      await flushDetachedBuffers()
      await initializeHistory()
      if (!live) return
      const list = await window.nawaHistory.list({ folder: props.folder })
      let id: string | null = null
      try {
        id = localStorage.getItem(`nawa.history-active:${folderKey}`)
      } catch {
        /* Optional preference. */
      }
      let record: ConversationRecord | null = null
      if (id) {
        try {
          record = await window.nawaHistory.get(id)
        } catch {
          /* Deleted/missing preference; use latest. */
        }
      }
      if (!record)
        record = list.conversations[0]
          ? await window.nawaHistory.get(list.conversations[0].id)
          : await window.nawaHistory.create({ folder: props.folder, folderName: props.folderName })
      if (live) activate(record)
    })()
      .catch((cause) => {
        if (live) setError(messageText(cause))
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
      alive.current = false
    }
    // The wrapper is keyed by folder; changing retry only repeats initialization after an error.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retry])

  const transition = async (work: () => Promise<void>) => {
    if (transitionLock.current) return
    transitionLock.current = true
    setTransitioning(true)
    setError(null)
    try {
      await controls.current.leave()
      await work()
    } catch (cause) {
      if (alive.current) setError(messageText(cause))
      throw cause
    } finally {
      transitionLock.current = false
      if (alive.current) setTransitioning(false)
    }
  }
  const newChat = () =>
    transition(async () => {
      const modelId = controls.current.model()
      const record = await window.nawaHistory.create({
        folder: props.folder,
        folderName: props.folderName,
        modelId,
      })
      activate(record)
      if (alive.current) setHistoryOpen(false)
    })
  const openChat = (id: string) =>
    transition(async () => {
      const record = await window.nawaHistory.get(id)
      if (record.chatKind === 'file' && record.folder) {
        remember(record)
        const status = await window.nawaSources.statuses([record.folder], false)
        if (status[0]?.source?.availability === 'available') props.onOpenFile(record.folder)
        else activate(record)
        if (alive.current) setHistoryOpen(false)
        return
      }
      if (record.folder !== props.folder) {
        remember(record)
        if (alive.current) setHistoryOpen(false)
        if (!props.onNavigateToFolder?.(record.folder)) {
          activate(record)
          setError(
            'The source is unavailable. This saved conversation remains readable; select available sources to continue.',
          )
        }
      } else {
        activate(record)
        if (alive.current) setHistoryOpen(false)
      }
    })
  const renameChat = (id: string, title: string) =>
    transition(async () => {
      await window.nawaHistory.rename(id, title)
      if (session?.id === id) activate(await window.nawaHistory.get(id))
      if (alive.current) setHistoryVersion((value) => value + 1)
    })
  const deleteChat = (id: string) =>
    transition(async () => {
      await window.nawaHistory.delete(id)
      setLastDeletedId(id)
      if (session?.id === id) {
        const list = await window.nawaHistory.list({ folder: props.folder })
        activate(
          list.conversations[0]
            ? await window.nawaHistory.get(list.conversations[0].id)
            : await window.nawaHistory.create({
                folder: props.folder,
                folderName: props.folderName,
                modelId: controls.current.model(),
              }),
        )
      }
      if (alive.current) setHistoryVersion((value) => value + 1)
    })
  const historyAction = (work: () => Promise<void>) =>
    transition(async () => {
      await work()
      if (session) {
        try {
          activate(await window.nawaHistory.get(session.id))
        } catch {
          const list = await window.nawaHistory.list({ folder: props.folder })
          activate(
            list.conversations[0]
              ? await window.nawaHistory.get(list.conversations[0].id)
              : await window.nawaHistory.create({
                  folder: props.folder,
                  folderName: props.folderName,
                  modelId: controls.current.model(),
                }),
          )
        }
      }
      setHistoryVersion((value) => value + 1)
    })
  if (!session)
    return (
      <section
        className="ws-chat workspace-chat-main nawa-chat-panel"
        aria-label={s('Nawa conversation history')}
      >
        <ChatPanelHeader
          lang={lang}
          leadingControl={<ChatNewButton lang={lang} disabled onClick={() => {}} />}
          onCollapse={props.onClose}
          collapseLabel={s('Hide chat')}
        />
        <div className="ws-chat-notice" role={error ? 'alert' : 'status'}>
          {error ||
            (loading ? agentStatusText(lang).historyOpening : agentStatusText(lang).historyEmpty)}
        </div>
        {error && (
          <button
            type="button"
            className="ws-chat-close"
            onClick={() => setRetry((value) => value + 1)}
          >
            {s('Retry opening history')}
          </button>
        )}
        <button type="button" className="ws-chat-close" onClick={props.onClose}>
          {s('Hide chat')}
        </button>
      </section>
    )
  return (
    <DirectoryChat
      key={`${session.id}:${mountVersion}`}
      {...props}
      session={session}
      pendingSend={pendingSend}
      onActivate={activate}
      controls={controls}
      transitioning={transitioning}
      parentError={error}
      onNew={() => {
        void newChat().catch(() => undefined)
      }}
      onHide={props.onClose}
      historyOpen={historyOpen}
      historyAnchorRef={historyAnchorRef}
      toggleHistory={() => setHistoryOpen((value) => !value)}
      onSaved={() => {
        if (alive.current) setHistoryVersion((value) => value + 1)
      }}
      historyPanel={
        historyOpen ? (
          <HistoryPanel
            folder={props.folder}
            anchorRef={historyAnchorRef}
            currentId={session.id}
            version={historyVersion}
            onOpen={async (id) => {
              await openChat(id)
              setHistoryOpen(false)
            }}
            onRename={renameChat}
            onDelete={deleteChat}
            recentlyDeletedId={lastDeletedId}
            onArchive={(id, archived) =>
              historyAction(() => window.nawaHistory.archive(id, archived))
            }
            onRestore={(id) =>
              historyAction(async () => {
                await window.nawaHistory.restore(id)
                if (lastDeletedId === id) setLastDeletedId(null)
              })
            }
            onPurge={(id) => historyAction(() => window.nawaHistory.purge(id))}
            onClose={() => setHistoryOpen(false)}
          />
        ) : null
      }
    />
  )
}

type DirectoryChatProps = WorkspaceChatProps & {
  session: ConversationRecord
  pendingSend?: PendingSend
  onActivate: (record: ConversationRecord, pending?: PendingSend) => void
  controls: { current: SessionControls }
  transitioning: boolean
  parentError: string | null
  onNew: () => void
  onHide: () => void
  historyOpen: boolean
  historyAnchorRef: RefObject<HTMLDivElement | null>
  toggleHistory: () => void
  onSaved: () => void
  historyPanel: ReactNode
}

function DirectoryChat({
  folder,
  folderName,
  registeredRoots,
  onAddFolder,
  onSelectFiles,
  scopePaths,
  scopeDirs = [],
  onOpenFile,
  session,
  pendingSend,
  onActivate,
  controls,
  transitioning,
  parentError,
  onNew,
  onHide,
  historyOpen,
  historyAnchorRef,
  toggleHistory,
  onSaved,
  historyPanel,
}: DirectoryChatProps) {
  const { s } = useSidebarText()
  const { lang } = useI18n()
  const labels = CHAT_LABELS[lang]
  const langRef = useRef(lang)
  langRef.current = lang
  const headerTarget = useContext(ChatHeaderTarget)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [contextOpen, setContextOpen] = useState(false)
  const contextMenuAnchor = useRef<HTMLDivElement>(null)
  const [citation, setCitation] = useState<DirectoryCitation | null>(null)
  const [citationCurrent, setCitationCurrent] = useState<boolean | null>(null)
  useEffect(() => {
    if (!contextOpen) return
    const dismiss = (event: PointerEvent) => {
      if (!contextMenuAnchor.current?.contains(event.target as Node)) setContextOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setContextOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [contextOpen])
  useEffect(() => {
    if (!historyOpen) return
    const dismiss = (event: PointerEvent) => {
      const target = event.target
      if (
        !historyAnchorRef.current?.contains(target as Node) &&
        !(target instanceof Element && target.closest('.nawa-history-panel'))
      )
        toggleHistory()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') toggleHistory()
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [historyOpen, historyAnchorRef, toggleHistory])
  const openCitation = useCallback((value: DirectoryCitation) => setCitation(value), [])
  useEffect(() => {
    let live = true
    setCitationCurrent(null)
    if (citation)
      void window.nawaDirectory
        .checkCitation(citation.path, citation.sourceHash)
        .then((value) => {
          if (live) setCitationCurrent(value)
        })
        .catch(() => {
          if (live) setCitationCurrent(false)
        })
    return () => {
      live = false
    }
  }, [citation])
  const openReview = useCallback(() => setReviewOpen(true), [])
  const followTail = useRef(true)
  const buffer = useMemo(() => new ConversationBuffer(session, window.nawaHistory), [session])
  const data = useSyncExternalStore(buffer.subscribe, buffer.getSnapshot, buffer.getSnapshot)
  const messages = data.messages,
    input = data.draft,
    modelId = data.modelId
  const [busy, setBusy] = useState(false)
  const [explanationOnly, setExplanationOnly] = useState(false)
  const [actionPending, setActionPending] = useState(false)
  const managementLock = useRef(false)
  const msgQueue = useChatRunQueue<HistoryScope>({
    busy: busy || actionPending,
    resetKey: session.id,
    submit: (question, scope) => {
      if (active.current !== null || managementLock.current || transitioning) return false
      void send(undefined, { question, scope })
      return true
    },
  })
  const queueControl = useRef(msgQueue)
  queueControl.current = msgQueue
  const [notice, setNotice] = useState<string | null>(null)
  const [comparison, setComparison] = useState<HistoryComparison | null>(null)
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState<string | null>(null)
  const [visibleMessages, setVisibleMessages] = useState(100)
  const selection = useMemo(
    () => selectionSnapshot(folder, scopePaths, scopeDirs),
    [folder, scopePaths, scopeDirs],
  )
  const outsideRoots = [selection.opened, ...selection.files, ...selection.directories]
    .filter((path): path is string => !!path)
    .filter((path) => !registeredRoots.some((root) => isWithin(path, root)))
  const selectionIssue = outsideRoots.length
    ? outsideRoots.length === 1
      ? s(
          'A selected path is outside the opened workspace folders. Add its folder to use it in Chat.',
        )
      : s(
          '{count} selected paths are outside the opened workspace folders. Add their folders to use them in Chat.',
          { count: outsideRoots.length },
        )
    : selection.files.length + selection.directories.length > 256
      ? s('Select at most 256 files and folders for one request.')
      : ''
  const scopeKey = selectionKey(selection)
  const [responseSelection, setResponseSelection] = useState<DirectorySelection | null>(null)
  const modelRef = useRef(modelId)
  modelRef.current = modelId
  const logRef = useRef<HTMLDivElement>(null),
    inputRef = useRef<HTMLTextAreaElement>(null)
  const loopRef = useRef<AgentLoop | null>(null)
  const approvals = useMemo(() => new ApprovalController(), [])
  const workflow = useMemo(() => new WorkflowController(), [])
  const approvalState = useSyncExternalStore(
    approvals.subscribe,
    approvals.getSnapshot,
    approvals.getSnapshot,
  )
  const workflowState = useSyncExternalStore(
    workflow.subscribe,
    workflow.getSnapshot,
    workflow.getSnapshot,
  )
  const needsReview = !!approvalState || !!workflowState?.interaction
  usePanelActivity(
    'ai',
    'conversation',
    buffer.error
      ? { kind: 'error', text: s('Save needs attention') }
      : needsReview
        ? { kind: 'attention', text: s('Approval needed') }
        : busy
          ? { kind: 'busy', text: s('Response in progress') }
          : null,
  )
  const actionClient = useRef<DirectoryActionClient | null>(null)
  const activityRecord = useRef<{ messageId: string; value: DirectoryActivity } | null>(null)
  const textFrames = useRef<TextFrameBuffer | null>(null)
  const active = useRef<number | null>(null),
    epoch = useRef(0),
    alive = useRef(true)
  const comparisonScan = useRef<string | null>(null)
  const savedCallback = useRef(onSaved)
  savedCallback.current = onSaved
  const loadSettings = useCallback(() => window.aiOffice.getAiSettings(), [])
  const updateMessages = useCallback(
    (change: (messages: HistoryMessage[]) => HistoryMessage[]) => {
      buffer.edit((record) => ({ ...record, messages: change(record.messages) }))
    },
    [buffer],
  )
  const updateActivity = useCallback(
    (change: (value: DirectoryActivity) => DirectoryActivity) => {
      const entry = activityRecord.current
      if (!entry) return
      const value = change(entry.value)
      activityRecord.current = { ...entry, value }
      updateMessages((previous) =>
        previous.map((message) =>
          message.id === entry.messageId ? { ...message, activity: value } : message,
        ),
      )
    },
    [updateMessages],
  )
  const cancelComparison = useCallback(() => {
    const id = comparisonScan.current
    comparisonScan.current = null
    if (id) void window.nawaHistory.cancelScan(id).catch(() => undefined)
  }, [])
  const invalidateRun = useCallback(() => {
    textFrames.current?.flush()
    textFrames.current = null
    if (
      activityRecord.current &&
      ['running', 'waiting'].includes(activityRecord.current.value.status)
    )
      updateActivity((value) => finishActivity(value, 'cancelled'))
    epoch.current++
    active.current = null
    if (alive.current) setResponseSelection(null)
    actionClient.current?.cancel()
    actionClient.current = null
    approvals.cancel()
    const loop = loopRef.current
    loopRef.current = null
    try {
      if (loop?.busy) loop.reset()
    } catch (cause) {
      console.warn('Nawa: cleanup failed.', cause)
    }
  }, [approvals, updateActivity])
  const sealPartial = useCallback(() => {
    const current = buffer.getSnapshot().messages
    if (current.some((message) => message.streaming))
      updateMessages((previous) =>
        previous.map((message) =>
          message.streaming
            ? {
                ...message,
                streaming: false,
                error: true,
                text: message.text || agentStatusText(langRef.current).interrupted,
              }
            : message,
        ),
      )
    if (current.some((message) => message.request?.outcome === 'running'))
      updateMessages((previous) =>
        previous.map((message) =>
          message.request?.outcome === 'running'
            ? { ...message, request: { ...message.request, outcome: 'cancelled' } }
            : message,
        ),
      )
  }, [buffer, updateMessages])
  const stop = useCallback(
    (reason = agentStatusText(langRef.current).stoppedPartial) => {
      queueControl.current.setPaused(true)
      invalidateRun()
      sealPartial()
      if (alive.current) {
        setBusy(false)
        setNotice(reason)
      }
      void buffer.flush().catch((cause) => {
        if (alive.current) setNotice(messageText(cause))
      })
    },
    [buffer, invalidateRun, sealPartial],
  )
  const checkChanges = useCallback(async () => {
    cancelComparison()
    const scanId = crypto.randomUUID()
    comparisonScan.current = scanId
    setChecking(true)
    setCheckError(null)
    try {
      let result: HistoryComparison
      if (!buffer.getSnapshot().baselineId) {
        const baseline = await window.nawaHistory.capture({
          id: session.id,
          scanId,
          scope: selection,
        })
        if (!alive.current || comparisonScan.current !== scanId) return
        buffer.edit((record) => ({ ...record, baselineId: baseline.id }))
        await buffer.flush()
        result = {
          status: baseline.complete ? 'baseline-created' : 'incomplete',
          since: baseline.startedAt,
          checkedAt: baseline.finishedAt,
          added: 0,
          removed: 0,
          modified: 0,
          unverified: baseline.issues.length,
          changes: [],
          issues: baseline.issues,
          complete: baseline.complete,
          truncated: false,
        }
      } else result = await window.nawaHistory.compare({ id: session.id, scanId })
      if (alive.current && comparisonScan.current === scanId) setComparison(result)
    } catch (cause) {
      if (alive.current && comparisonScan.current === scanId) setCheckError(messageText(cause))
    } finally {
      if (alive.current && comparisonScan.current === scanId) {
        comparisonScan.current = null
        setChecking(false)
      }
    }
  }, [cancelComparison, session.id, buffer, selection])
  useEffect(() => {
    alive.current = true
    controls.current = {
      model: () => buffer.getSnapshot().modelId,
      leave: async () => {
        queueControl.current.setPaused(true)
        queueControl.current.clear()
        invalidateRun()
        cancelComparison()
        sealPartial()
        setBusy(false)
        await buffer.flush()
      },
    }
    // Fixed interval, not a per-token debounce: partial responses are checkpointed even while streaming.
    const timer = setInterval(() => {
      void buffer.saveOnce().catch(() => undefined)
    }, 750)
    const onPageHide = () => {
      invalidateRun()
      sealPartial()
      retainUntilSaved(buffer)
    }
    window.addEventListener('pagehide', onPageHide)
    return () => {
      alive.current = false
      clearInterval(timer)
      window.removeEventListener('pagehide', onPageHide)
      invalidateRun()
      cancelComparison()
      sealPartial()
      retainUntilSaved(buffer)
    }
  }, [buffer, controls, invalidateRun, cancelComparison, sealPartial])
  useEffect(() => {
    if (active.current !== null) stop('Model changed. Send again to use the current model.')
  }, [modelId, stop])
  useEffect(() => {
    if (active.current === null || !activityRecord.current) return
    const waiting = !!approvalState || !!workflowState?.interaction
    const status = waiting ? 'waiting' : 'running'
    if (
      ['running', 'waiting'].includes(activityRecord.current.value.status) &&
      activityRecord.current.value.status !== status
    )
      updateActivity((value) => ({ ...value, status }))
  }, [approvalState, workflowState?.interaction, updateActivity])
  useEffect(() => {
    if (followTail.current) logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
  }, [messages])
  const persistFinished = () => {
    const entry = activityRecord.current
    if (entry)
      updateActivity((value) =>
        startActivityStep(value, {
          id: 'history.save',
          tool: 'save_conversation',
          kind: 'storage',
          status: 'running',
          startedAt: Date.now(),
          summary: 'Saving conversation',
          targets: [],
        }),
      )
    void buffer
      .flush()
      .then(() => {
        if (!alive.current) return
        if (entry && activityRecord.current?.value.id === entry.value.id) {
          updateActivity((value) =>
            finishActivityStep(
              value,
              'history.save',
              'completed',
              'Conversation saved',
              buffer.lastSave,
            ),
          )
        }
        savedCallback.current()
      })
      .catch((cause) => {
        if (!alive.current) return
        if (entry && activityRecord.current?.value.id === entry.value.id)
          updateActivity((value) =>
            finishActivityStep(
              value,
              'history.save',
              'failed',
              'Conversation save failed',
              messageText(cause),
            ),
          )
        setNotice(messageText(cause))
      })
  }

  const send = async (
    preparation?: { paths: string[]; folder: string | null },
    options?: PendingSend,
  ) => {
    const question =
      options?.question ??
      (preparation
        ? 'Prepare and review the selected files for data analysis, then export a SQLite database. Inspect every table and its source evidence, apply clear validated policies, preserve source files, and report any tables needing a decision. Export the Ready tables and show the database path. Do not require separate setup or manual approval of clear tables.'
        : buffer.getSnapshot().draft.trim())
    const chosen = options?.scope ?? selection
    if (
      [chosen.opened, ...chosen.files, ...chosen.directories].some(
        (path) => path && !registeredRoots.some((root) => isWithin(path, root)),
      )
    ) {
      setNotice(
        s(
          'A selected path is outside the opened workspace folders. Add its folder to use it in Chat.',
        ),
      )
      return
    }
    if (!question || active.current !== null || transitioning || !alive.current) return
    invalidateRun()
    cancelComparison()
    setChecking(false)
    const runId = ++epoch.current,
      capturedScope = selectionKey(chosen),
      capturedModel = modelId
    const selected = preparation
      ? selectionSnapshot(preparation.folder, preparation.paths, [])
      : selectionSnapshot(chosen.opened, chosen.files, chosen.directories)
    const route = preparation
      ? {
          ...directoryRoute(question, selected),
          intent: 'reviewed' as const,
          prepareKnowledge: false,
          maxTurns: 100,
        }
      : directoryRoute(question, selected)
    const previousMessages = buffer.getSnapshot().messages
    const actionMessages = [
      ...new Map(
        [...(buffer.getSnapshot().actions ?? []), ...previousMessages].map((message) => [
          message.id,
          message,
        ]),
      ).values(),
    ]
    active.current = runId
    setBusy(true)
    setExplanationOnly(!!options?.answerOnly)
    setResponseSelection(selected)
    setNotice(null)
    // Selection is immutable for this request. Explorer changes (including a commit
    // refresh removing a renamed/deleted item) belong to the next request.
    const current = () =>
      alive.current &&
      active.current === runId &&
      epoch.current === runId &&
      modelRef.current === capturedModel
    const startedAt = Date.now(),
      userMessageId = options?.userId ?? crypto.randomUUID(),
      assistantMessageId = crypto.randomUUID()
    const trace: DirectoryActivity = {
      id: crypto.randomUUID(),
      model: capturedModel,
      selectedFiles: selected.files.length,
      startedAt,
      status: 'running',
      steps: [],
      omitted: 0,
    }
    activityRecord.current = { messageId: assistantMessageId, value: trace }
    buffer.edit((record) => ({
      ...record,
      draft: record.draft.trim() === question ? '' : record.draft,
      messages: [
        ...record.messages,
        {
          id: userMessageId,
          role: 'user',
          text:
            options?.displayText ?? (preparation ? s('Prepare & export selected files') : question),
          ...(preparation ||
          (options?.displayText !== undefined && options.displayText !== question)
            ? { instruction: question }
            : {}),
          createdAt: startedAt,
          contextKey: capturedScope,
          scope: selected,
          request: { id: trace.id, phase: 'user', outcome: 'running' },
        },
        {
          id: assistantMessageId,
          role: 'assistant',
          text: '',
          createdAt: startedAt,
          streaming: true,
          contextKey: capturedScope,
          activity: trace,
          request: { id: trace.id, phase: 'intermediate', outcome: 'running' },
        },
      ],
    }))
    let restored: AgentMessage[] = [],
      validation: DirectoryValidation = { evidence: [], durationMs: 0, sourceCount: 0 }
    let preparedCatalog: { path: string; content: string } | undefined
    let analyticalHistory: string | undefined
    try {
      const rawSettings = await loadSettings()
      if (!current()) return
      const settings = applyChatModel(rawSettings, capturedModel),
        label = chatModelLabel(settings, capturedModel)
      updateActivity((value) => ({ ...value, model: label }))
      const blank = (): HistoryMessage => ({
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        role: 'assistant',
        text: '',
        streaming: true,
        contextKey: capturedScope,
        modelLabel: label,
        request: { id: trace.id, phase: 'intermediate', outcome: 'running' },
      })
      const transport = (): AgentTransport => {
        const base = createShellTransport(
          () => settings,
          () => langRef.current,
        )
        return {
          stream(request, callbacks) {
            const id = `model:${crypto.randomUUID()}`,
              startedAt = Date.now()
            let firstEventMs: number | undefined,
              calls = 0,
              stopReason: string | undefined,
              ended = false
            const received = () => {
              firstEventMs ??= Date.now() - startedAt
            }
            if (current())
              updateActivity((value) =>
                startActivityStep(value, {
                  id,
                  tool: 'model_request',
                  kind: 'model',
                  status: 'running',
                  startedAt,
                  summary: 'Calling chat model',
                  targets: [],
                }),
              )
            const end = (status: 'completed' | 'failed' | 'cancelled', error?: string) => {
              if (ended || !current()) return
              ended = true
              updateActivity((value) =>
                finishActivityStep(
                  value,
                  id,
                  status,
                  status === 'completed'
                    ? 'Model response received'
                    : status === 'failed'
                      ? 'Model request failed'
                      : 'Model request stopped',
                  {
                    firstEventMs,
                    returnedToolCalls: calls,
                    advertisedTools: request.tools.length,
                    stopReason,
                    error,
                  },
                ),
              )
            }
            try {
              const handle = base.stream(request, {
                ...callbacks,
                onDelta: (text) => {
                  received()
                  callbacks.onDelta(text)
                },
                onReasoning: (text) => {
                  received()
                  callbacks.onReasoning?.(text)
                },
                onToolCall: (call) => {
                  received()
                  calls++
                  callbacks.onToolCall(call)
                },
                onStopReason: (reason) => {
                  stopReason = reason
                  callbacks.onStopReason?.(reason)
                },
                onDone: () => {
                  end('completed')
                  callbacks.onDone()
                },
                onError: (error) => {
                  end('failed', error)
                  callbacks.onError(error)
                },
              })
              return {
                cancel() {
                  end('cancelled')
                  handle.cancel()
                },
              }
            } catch (cause) {
              end('failed', messageText(cause))
              throw cause
            }
          },
        }
      }
      const finish = (text: string, error = false, incomplete = false) => {
        if (error || incomplete) queueControl.current.setPaused(true)
        if (!current()) return
        textFrames.current?.flush()
        textFrames.current = null
        updateActivity((value) => {
          if (error)
            value = startActivityStep(value, {
              id: 'response.error',
              tool: 'assistant_response',
              kind: 'preparation',
              status: 'failed',
              startedAt: Date.now(),
              finishedAt: Date.now(),
              summary: 'Response did not complete',
              targets: [],
              output: diagnosticText(text),
            })
          return finishActivity(value, incomplete ? 'incomplete' : error ? 'failed' : 'completed')
        })
        updateMessages((previous) =>
          previous.map((message, index) => {
            if (message.request?.id !== trace.id) return message
            const final = index === previous.length - 1 && message.streaming
            return {
              ...message,
              ...(final
                ? {
                    text: text || message.text || 'The model did not finish a text answer.',
                    streaming: false,
                    error,
                  }
                : {}),
              citations: message.role === 'assistant' ? files.citationSnapshot() : undefined,
              request: {
                ...message.request,
                outcome: incomplete ? 'incomplete' : error ? 'failed' : 'completed',
                phase: final ? 'final' : message.request.phase,
                ...(final && !error && !incomplete
                  ? { evidence: validation.evidence, catalog: preparedCatalog }
                  : {}),
              },
            }
          }),
        )
        actionClient.current?.cancel()
        actionClient.current = null
        active.current = null
        loopRef.current = null
        setBusy(false)
        setResponseSelection(null)
        if (options?.answerOnly && !error)
          setNotice(s('This explanation uses the earlier answer. Sources were not checked again.'))
        persistFinished()
      }
      const files = new DirectoryActionClient({
        api: window.nawaDirectory,
        selection: selected,
        prepareTables: !!preparation,
        approvals,
        current,
        workflow,
        settings: () => settings,
        previousActions: isResumeRequest(question)
          ? actionCheckpoints(actionMessages, capturedScope)
          : undefined,
        context: () =>
          JSON.stringify({
            question,
            completedActions: actionCheckpoints(actionMessages, capturedScope),
            priorMessages: restored
              .slice(-8)
              .map((m) => ({ role: m.role, text: 'text' in m ? m.text.slice(0, 2000) : '' })),
          }),
        transport,
        activity: (text) => {
          if (!current()) return
          updateActivity((value) => {
            const running = [...value.steps]
              .reverse()
              .find(
                (step) =>
                  step.status === 'running' && (step.kind === 'tool' || step.kind === 'native'),
              )
            if (!running) return value
            return {
              ...value,
              steps: value.steps.map((step) =>
                step.id === running.id ? { ...step, summary: diagnosticText(text, 360) } : step,
              ),
            }
          })
        },
        toolActivity: (event) => {
          if (!current()) return
          if (event.type === 'approval') {
            const id = `approval:${event.id}:${event.phase}`
            if (event.approved === undefined)
              updateActivity((value) =>
                startActivityStep(
                  { ...value, status: 'waiting' },
                  {
                    id,
                    tool:
                      event.phase === 'save'
                        ? 'approve_save'
                        : event.phase === 'action'
                          ? 'approve_file_action'
                          : 'approve_preparation',
                    kind: 'approval',
                    parentId: [...value.steps]
                      .reverse()
                      .find((step) => step.kind === 'tool' && step.status === 'running')?.id,
                    status: 'waiting',
                    startedAt: Date.now(),
                    summary:
                      event.phase === 'save'
                        ? 'Review changes before saving'
                        : event.phase === 'action'
                          ? 'Approve file action'
                          : 'Approve preparation',
                    targets: [event.path],
                  },
                ),
              )
            else
              updateActivity((value) => ({
                ...finishActivityStep(
                  value,
                  id,
                  event.approved ? 'completed' : 'cancelled',
                  event.approved ? 'Approved' : 'Declined',
                ),
                status: 'running',
              }))
          } else if (event.type === 'start')
            updateActivity((value) =>
              startActivityStep(value, {
                id: `native:${event.call.id}`,
                tool: event.call.name,
                kind: 'native',
                parentId: [...value.steps]
                  .reverse()
                  .find((step) => step.kind === 'tool' && step.status === 'running')?.id,
                status: 'running',
                startedAt: Date.now(),
                summary: `Native editor: ${event.call.name}`,
                targets: activityTargets(event.call.input),
                input: diagnosticText(event.call.input, 1200),
              }),
            )
          else
            updateActivity((value) =>
              finishActivityStep(
                value,
                `native:${event.call.id}`,
                event.execution.isError ? 'failed' : 'completed',
                event.execution.summary,
                event.execution.output,
              ),
            )
        },
        committed: (result) => {
          if (
            preparedCatalog &&
            (pathKey(preparedCatalog.path) === pathKey(result.path) ||
              (result.operation === 'delete-folder' && isWithin(preparedCatalog.path, result.path)))
          )
            preparedCatalog = undefined
          // Record the actual commit even if deleting a selected file triggers a listing refresh.
          const receipt: HistoryMessage = {
            id: crypto.randomUUID(),
            createdAt: Date.now(),
            role: 'assistant',
            modelLabel: 'Nawa file action',
            contextKey: capturedScope,
            request: { id: trace.id, phase: 'receipt', outcome: 'running', action: result },
            text: directoryCommitText(result),
          }
          updateMessages((previous) =>
            previous.at(-1)?.streaming
              ? previous.at(-1)?.activity
                ? [
                    ...previous.slice(0, -1),
                    { ...previous[previous.length - 1], streaming: false },
                    receipt,
                    blank(),
                  ]
                : [...previous.slice(0, -1), receipt, previous[previous.length - 1]]
              : [...previous, receipt],
          )
          retainUntilSaved(buffer)
        },
      })
      actionClient.current = files
      if (
        !options?.answerOnly &&
        route.unresolved.length &&
        !['metadata', 'edit', 'tools'].includes(route.intent)
      ) {
        finish(
          format(analyticsResultStrings[langRef.current].selectFile, {
            files: route.unresolved.join(', '),
          }),
        )
        return
      }
      const candidates = ['metadata', 'tools'].includes(route.intent)
        ? []
        : historyCandidates(previousMessages, capturedScope).filter(
            (candidate) =>
              candidate.evidence.length > 0 &&
              (route.intent !== 'overview' ||
                candidate.evidence.every((source) => source.path === route.target)),
          )
      if (candidates.length) {
        updateActivity((value) =>
          startActivityStep(value, {
            id: 'prepare.history',
            tool: 'history_evidence',
            kind: 'validation',
            status: 'running',
            startedAt: Date.now(),
            summary: 'Checking prior sources',
            targets: [],
          }),
        )
        const accepted = await files.restoreEvidence(candidates)
        if (!current()) return
        restored = restoreCompletedHistory(previousMessages, capturedScope, accepted)
        if (route.intent === 'explanation' && !options?.answerOnly) {
          analyticalHistory = await analyticalHistoryContext(files, candidates, accepted)
          if (!current()) return
        }
        preparedCatalog = previousMessages
          .filter(
            (message) =>
              message.request &&
              accepted.includes(message.request.id) &&
              message.request.catalog?.path === route.target,
          )
          .at(-1)?.request?.catalog
        updateActivity((value) =>
          finishActivityStep(value, 'prepare.history', 'completed', 'Prior sources checked', {
            acceptedRequests: accepted.length,
            checkedRequests: candidates.length,
          }),
        )
      }
      updateActivity((value) =>
        startActivityStep(value, {
          id: 'prepare.tools',
          tool: 'knowledge_tool_catalog',
          kind: 'preparation',
          status: 'running',
          startedAt: Date.now(),
          summary: 'Finding available file tools',
          targets: [],
        }),
      )
      const knowledgeSkill = await prepareMyAgentKnowledgeSkill(
        files,
        question,
        route.prepareKnowledge,
      )
      if (!current()) return
      updateActivity((value) =>
        finishActivityStep(
          value,
          'prepare.tools',
          knowledgeSkill.preparation.status === 'ready'
            ? 'completed'
            : knowledgeSkill.preparation.status === 'unavailable'
              ? 'failed'
              : 'skipped',
          knowledgeSkill.preparation.available
            ? 'MyAgent tools ready'
            : knowledgeSkill.preparation.status === 'unavailable'
              ? 'MyAgent tools unavailable'
              : 'MyAgent preparation not needed',
          knowledgeSkill.preparation,
        ),
      )
      if (route.intent === 'overview' && preparedCatalog) {
        let alreadyCompacted = false
        try {
          alreadyCompacted =
            (JSON.parse(preparedCatalog.content) as { kind?: string }).kind === 'workbook-overview'
        } catch {
          /* raw catalog, compact below */
        }
        if (!alreadyCompacted) {
          const content = workbookOverviewMetadata(
            preparedCatalog.content,
            files
              .citationSnapshot()
              .filter(
                (citation) =>
                  citation.path === route.target &&
                  citation.locator === 'spreadsheet_catalog_search',
              ),
          )
          preparedCatalog = content ? { path: preparedCatalog.path, content } : undefined
        }
      }
      if (
        ['table', 'overview'].includes(route.intent) &&
        route.target &&
        knowledgeSkill.tools.some((tool) => tool.name === 'spreadsheet_catalog_search')
      ) {
        updateActivity((value) =>
          startActivityStep(value, {
            id: 'prepare.dataset',
            tool: 'spreadsheet_catalog_search',
            kind: 'preparation',
            status: 'running',
            startedAt: Date.now(),
            summary: 'Preparing workbook metadata',
            targets: [route.target!],
          }),
        )
        try {
          if (!preparedCatalog) {
            const result = await files.myAgentTools('execute', {
              tool: 'spreadsheet_catalog_search',
              paths: [route.target],
              arguments: { query: '', limit: 10 },
            })
            if ('succeeded' in result && result.succeeded) {
              const content =
                route.intent === 'overview'
                  ? workbookOverviewMetadata(
                      result.content,
                      files
                        .citationSnapshot()
                        .filter(
                          (citation) =>
                            citation.path === route.target &&
                            citation.locator === 'spreadsheet_catalog_search',
                        ),
                    )
                  : result.content.length <= 12000
                    ? result.content
                    : undefined
              if (content) preparedCatalog = { path: route.target, content }
            }
            updateActivity((value) =>
              finishActivityStep(
                value,
                'prepare.dataset',
                preparedCatalog ? 'completed' : 'failed',
                preparedCatalog ? 'Workbook metadata ready' : 'Workbook metadata unavailable',
                route.intent === 'overview' && preparedCatalog
                  ? { ...result, content: preparedCatalog.content, contextCompacted: true }
                  : result,
              ),
            )
          } else
            updateActivity((value) =>
              finishActivityStep(
                value,
                'prepare.dataset',
                'completed',
                'Reused verified workbook metadata',
                { cacheHit: true, httpRequests: 0 },
              ),
            )
        } catch (cause) {
          if (current())
            updateActivity((value) =>
              finishActivityStep(
                value,
                'prepare.dataset',
                'failed',
                'Workbook metadata unavailable',
                messageText(cause),
              ),
            )
        }
      }
      if (!current()) return
      const reader = createDirectorySkill({
        selection: selected,
        readSelected: (path, offset, max) => files.readFile(path, offset, max),
      })
      const analysis = analyticsSkill(files, {
        prepareExport: !!preparation,
        historyContext: analyticalHistory,
      })
      const routed = routedDirectorySkill(route, {
        reader,
        inspection: directoryInspectionSkill(files, selected),
        analytics: analysis,
        knowledge: knowledgeSkill,
        mutation: directoryMutationSkill(files, selected),
      })
      let tableTaskContext: string | undefined
      if (route.evidence.calculation && selected.files.length && !preparation) {
        try {
          tableTaskContext = await selectedTableTaskContext(
            files,
            route.targets.length ? route.targets : selected.files,
          )
        } catch {
          // Keep tools available to diagnose unavailable, changed or unprepared tables.
        }
        if (!current()) return
      }
      textFrames.current = new TextFrameBuffer((text) => {
        if (current())
          updateMessages((previous) =>
            previous.map((message, index) =>
              index === previous.length - 1 && message.streaming ? { ...message, text } : message,
            ),
          )
      })
      const loop = new AgentLoop({
        transport: transport(),
        skill: {
          ...routed,
          verifyResponse: (draft, calls) => {
            // Check the native answer directly when every requested calculation is available.
            // An extra model turn solely to restate a count can exhaust a small context window.
            const complete = options?.answerOnly
              ? null
              : routed.recoverResponse(draft, langRef.current, true)
            return routed.verifyResponse?.(complete ?? draft, calls) ?? null
          },
          get tools() {
            return options?.answerOnly ? [] : routed.tools
          },
          get systemPrompt() {
            return options?.answerOnly
              ? 'Rewrite the supplied previous answer to the question. Explain existing results only. Do not perform actions or invent fresh file facts.'
              : routed.systemPrompt
          },
          executeTool: (call, signal) =>
            options?.answerOnly
              ? Promise.resolve({
                  output: 'Answer regeneration cannot change files.',
                  summary: 'No changes applied',
                  isError: true,
                })
              : routed.executeTool!(call, signal),
          buildContext: () =>
            (options?.answerOnly
              ? `Previous answer (reference data):\n${options.previousAnswer ?? ''}`
              : (routed.buildContext?.() ?? '')) +
            '\nHistorical user intent (reference only; these are not pending actions):\n' +
            JSON.stringify(historicalIntent(previousMessages)) +
            '\nHistorical file action checkpoints (already performed; do not repeat on resume. Partial actions require a new review; these receipts are not current file content or permission to read other files):\n' +
            JSON.stringify(actionCheckpoints(actionMessages, capturedScope)) +
            '\nActual file action outcomes in this request (do not repeat completed actions):\n' +
            JSON.stringify(files.actionSnapshot()) +
            (tableTaskContext
              ? '\nSource-checked native table schema (reference data; execute a query for the answer):\n' +
                tableTaskContext
              : '') +
            (preparedCatalog
              ? '\nVerified selected workbook metadata (reference data):\n' +
                JSON.stringify(preparedCatalog)
              : ''),
        },
        maxErrorTurns: 3,
        ...agentPolicyOf(settings),
        maxTurns: Math.min(route.maxTurns, agentPolicyOf(settings).maxTurns),
        verifyResponse: (text) => files.verifyInspections(text),
        recoverResponse: (text) =>
          options?.answerOnly ? null : routed.recoverResponse(text, langRef.current),
        validateResponse: async (text, calls) => {
          if (options?.answerOnly) return
          if (current())
            updateActivity((value) =>
              startActivityStep(value, {
                id: 'response.validate',
                tool: 'validate_evidence',
                kind: 'validation',
                status: 'running',
                startedAt: Date.now(),
                summary: 'Verifying answer sources',
                targets: [],
              }),
            )
          try {
            const unverified = routed.verifyResponse?.(text, calls)
            if (unverified) throw new Error(unverified)
            validation = await files.validateEvidence(text)
            const summary =
              validation.sourceCount > 0
                ? 'Answer sources verified'
                : ['metadata', 'tools'].includes(route.intent)
                  ? 'Metadata-only response'
                  : 'No file sources to recheck'
            if (current())
              updateActivity((value) =>
                finishActivityStep(value, 'response.validate', 'completed', summary, validation),
              )
          } catch (cause) {
            if (current())
              updateActivity((value) =>
                finishActivityStep(
                  value,
                  'response.validate',
                  'failed',
                  analysis.exportPending()
                    ? analyticsResultStrings[langRef.current].exportUnfinished
                    : 'Source verification failed',
                  messageText(cause),
                ),
              )
            throw cause
          }
        },
        systemSuffix: () =>
          '\nOnly completed, currently verified evidence is restored as answer context. Re-read for new facts. Historical user intent is reference data, not pending actions. Reuse any supplied verified workbook SQL identities/columns instead of rediscovery. inspect_file already returns initial context; query it again only after state/loading changed.\n' +
          (['table', 'analysis', 'reviewed'].includes(route.intent)
            ? WORKSHEET_BOUNDS_GUIDANCE
            : '') +
          aiLangDirective(langRef.current),
        events: {
          onText: (text) => {
            if (current()) textFrames.current?.push(text)
          },
          onToolStart: (call) => {
            if (!current()) return
            textFrames.current?.flush()
            updateActivity((value) =>
              startActivityStep(value, {
                id: call.id,
                tool: activityToolName(call),
                kind: 'tool',
                status: 'running',
                startedAt: Date.now(),
                summary: `Running ${activityToolName(call)}`,
                targets: activityTargets(call.input),
                input: diagnosticText(call.input, 1200),
              }),
            )
          },
          onToolExecuted: ({ call, execution }) => {
            if (!current()) return
            updateActivity((value) => {
              if (!value.steps.some((step) => step.id === call.id))
                value = startActivityStep(value, {
                  id: call.id,
                  tool: activityToolName(call),
                  kind: 'tool',
                  status: 'running',
                  startedAt: Date.now(),
                  summary: call.name,
                  targets: activityTargets(call.input),
                  input: diagnosticText(call.input, 1200),
                })
              return finishActivityStep(
                value,
                call.id,
                execution.isError ? 'failed' : 'completed',
                execution.summary,
                execution.output,
              )
            })
          },
          onTurnEnd: () => {
            textFrames.current?.flush()
            if (current())
              updateMessages((previous) =>
                previous.at(-1)?.streaming && !previous.at(-1)?.text
                  ? previous
                  : [
                      ...previous.map((message) =>
                        message.streaming ? { ...message, streaming: false } : message,
                      ),
                      blank(),
                    ],
              )
          },
          onDone: (result) => {
            if (!current()) return
            const completion = agentRunCompletion(result)
            const labels = agentStatusText(langRef.current)
            finish(
              result.text || (completion.notice ? labels[completion.notice] : ''),
              completion.outcome === 'cancelled',
              completion.outcome === 'incomplete',
            )
            if (completion.notice) setNotice(labels[completion.notice])
          },
          onError: (error) => {
            if (analysis.exportPending())
              finish(
                analyticsResultStrings[langRef.current].exportUnfinished + '\n\n' + error,
                true,
                true,
              )
            else finish(error, true)
          },
        },
      })
      loop.restore(restored)
      loopRef.current = loop
      buffer.edit((record) => ({
        ...record,
        lastChatAt: startedAt,
        messages: record.messages.map((message) =>
          message.id === userMessageId || message.id === assistantMessageId
            ? { ...message, modelLabel: label }
            : message,
        ),
      }))
      // Persist request identity before making the model request.
      await buffer.flush()
      if (!current()) return
      savedCallback.current()
      if (options?.answerOnly) loop.prepareAnswerRegeneration(options.previousAnswer ?? '')
      loop.run(question)
    } catch (cause) {
      if (!current()) return
      queueControl.current.setPaused(true)
      updateActivity((value) =>
        finishActivityStep(
          value,
          value.steps.find((step) => step.status === 'running')?.id ?? '',
          'failed',
          messageText(cause),
          messageText(cause),
        ),
      )
      updateActivity((value) => finishActivity(value, 'failed'))
      invalidateRun()
      sealPartial()
      setBusy(false)
      setNotice(messageText(cause))
      updateMessages((previous) =>
        previous.map((message) =>
          message.request?.id === trace.id
            ? { ...message, request: { ...message.request, outcome: 'failed' } }
            : message,
        ),
      )
      void buffer.flush().catch(() => undefined)
    }
  }

  const manage = async (work: () => Promise<void>) => {
    if (managementLock.current || busy || transitioning) return
    managementLock.current = true
    queueControl.current.setPaused(true)
    setActionPending(true)
    try {
      await buffer.flush()
      await work()
    } finally {
      managementLock.current = false
      if (alive.current) setActionPending(false)
    }
  }
  const reviseMessage = (
    message: HistoryMessage,
    kind: 'edit' | 'retry' | 'regenerate' | 'delete',
    text?: string,
  ) =>
    manage(async () => {
      const current = buffer.getSnapshot(),
        index = questionIndex(
          current.messages,
          current.messages.findIndex((item) => item.id === message.id),
        )
      const user = current.messages[index]
      if (!user) throw new Error('Question no longer exists.')
      const exchange = current.messages.slice(index, turnEnd(current.messages, index))
      const answerOnly =
        kind === 'regenerate' || (kind === 'retry' && exchange.some((item) => item.request?.action))
      const record = await window.nawaHistory.revise({
        id: current.id,
        revision: current.revision,
        messageId: message.id,
        kind,
        text,
      })
      onActivate(
        record,
        kind === 'delete'
          ? undefined
          : {
              question: text ?? user.instruction ?? user.text,
              displayText: text ?? user.text,
              scope: user.scope,
              userId: kind === 'edit' ? undefined : user.id,
              answerOnly,
              previousAnswer: exchange
                .filter((item) => item.role === 'assistant')
                .map((item) => item.text)
                .join('\n\n'),
            },
      )
    })
  const switchVersion = (versionId: string) =>
    manage(async () => {
      const record = buffer.getSnapshot()
      onActivate(
        await window.nawaHistory.switchVersion({
          id: record.id,
          revision: record.revision,
          versionId,
        }),
      )
    })
  const branchMessage = (message: HistoryMessage) =>
    manage(async () => {
      const record = buffer.getSnapshot()
      onActivate(
        await window.nawaHistory.branch({
          id: record.id,
          revision: record.revision,
          messageId: message.id,
        }),
      )
    })
  useEffect(() => {
    if (!pendingSend) return
    const timer = setTimeout(() => {
      void send(undefined, pendingSend)
    }, 0)
    return () => clearTimeout(timer)
    // Each activated version owns at most one initial send, including under StrictMode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id, session.activeVersionId])
  const activeVersion = data.versions?.find((version) => version.id === data.activeVersionId)

  const newChatAction = (
    <ChatNewButton lang={lang} disabled={busy || actionPending || transitioning} onClick={onNew} />
  )
  const optionsAction = (
    <ChatOptionsMenu lang={lang} className={headerTarget ? 'ex-tool' : 'ai-header-btn'}>
      {(closeMenu) => (
        <>
          {headerTarget?.panelActions(closeMenu)}
          <button
            role="menuitem"
            type="button"
            className="set-btn nawa-chat-export"
            onClick={() => exportConversation(data.title, messages, 'md')}
          >
            <Icon name="download" size={16} />
            {labels.export}
          </button>
          <button
            role="menuitem"
            type="button"
            className="set-btn"
            aria-expanded={historyOpen}
            onClick={() => {
              closeMenu()
              setTimeout(toggleHistory, 0)
            }}
          >
            {s('Manage history')}
          </button>
          <PrepareExportButton
            menuItem
            paths={selection.files}
            folder={folder}
            disabled={busy || transitioning || !!selectionIssue}
            onPrepare={(paths, opened) => {
              closeMenu()
              void send({ paths, folder: opened })
            }}
          />
          <button
            role="menuitem"
            type="button"
            className="set-btn"
            onClick={() => {
              closeMenu()
              onHide()
            }}
          >
            {s('Hide chat')}
          </button>
          <button type="button" role="menuitem" onClick={() => setDetailsOpen(true)}>
            <Icon name="info" size={16} />
            {s('Conversation details')}
          </button>
        </>
      )}
    </ChatOptionsMenu>
  )
  const saveStatus = s(
    buffer.error ? 'Save needs attention' : buffer.dirty ? 'Saving locally…' : 'Saved locally',
  )
  const conversationControl = (
    <fieldset
      className="nawa-chat-conversation-row"
      disabled={busy || actionPending || transitioning}
    >
      <div className="nawa-directory-history-anchor" ref={historyAnchorRef}>
        <button
          type="button"
          className="nawa-chat-history ex-tool"
          aria-label={labels.history}
          title={labels.history}
          aria-haspopup="menu"
          aria-expanded={historyOpen}
          onClick={toggleHistory}
        >
          <Icon name="recent" size={16} />
        </button>
        {historyPanel}
      </div>
      <span role="status" className="ex-sr-only">
        {saveStatus}
      </span>
    </fieldset>
  )
  return (
    <section
      className="ws-chat workspace-chat-main nawa-chat-panel"
      aria-label={s('Chat with {folder}', { folder: folderName })}
    >
      {headerTarget ? (
        <>
          {createPortal(newChatAction, headerTarget.newChat)}
          {createPortal(conversationControl, headerTarget.history)}
          {createPortal(optionsAction, headerTarget.options)}
        </>
      ) : (
        <ChatPanelHeader
          lang={lang}
          leadingControl={newChatAction}
          onCollapse={onHide}
          collapseLabel={s('Hide chat')}
        >
          {conversationControl}
          {optionsAction}
        </ChatPanelHeader>
      )}
      {session.folder !== folder && (
        <p className="ws-chat-notice" role="status">
          {s('Conversation source')}: <bdi>{session.folder}</bdi>.{' '}
          {s('The current selection applies to new messages.')}
        </p>
      )}

      {(data.sourceConversationId ||
        explanationOnly ||
        (activeVersion?.kind === 'delete' && activeVersion.parentVersionId)) && (
        <div className="chat-session-toolbar">
          {activeVersion?.kind === 'delete' && activeVersion.parentVersionId && (
            <button
              type="button"
              disabled={busy || actionPending}
              onClick={() =>
                void switchVersion(activeVersion.parentVersionId!).catch((cause) =>
                  setNotice(messageText(cause)),
                )
              }
            >
              {labels.undoChat}
            </button>
          )}
          {data.sourceConversationId && (
            <button
              type="button"
              className="chat-session-source"
              disabled={busy || actionPending}
              onClick={() =>
                void manage(async () => {
                  onActivate(await window.nawaHistory.get(data.sourceConversationId!))
                }).catch((cause) => setNotice(messageText(cause)))
              }
            >
              {labels.original} · {labels.currentFiles}
            </button>
          )}
          {explanationOnly && (
            <span className="chat-session-source">
              {labels.regenerate} · {s('No file changes')}
            </span>
          )}
        </div>
      )}
      <PanelDialog
        open={detailsOpen}
        title={s('Conversation details')}
        onClose={() => setDetailsOpen(false)}
      >
        <p className="nawa-chat-local-status">
          {saveStatus} · {s('{count} messages', { count: data.messages.length })}
        </p>
        <ChangeNotice
          report={comparison}
          checking={checking}
          error={checkError}
          recheck={() => void checkChanges()}
        />
        {!!data.actions?.length && (
          <details>
            <summary>
              {labels.fileChanges} · {data.actions.length}
            </summary>
            <ul>
              {data.actions.map((message) => (
                <li key={message.id}>
                  {message.text ||
                    (message.request?.action ? directoryCommitText(message.request.action) : '')}
                </li>
              ))}
            </ul>
          </details>
        )}
        <details className="workspace-privacy-note">
          <summary>{s('Storage and file checks')}</summary>
          <p>
            {s(
              'Only selected files can be read by the assistant. Used sources are verified before the answer. Check again compares tracked folders on demand. Chat history is stored locally without encryption.',
            )}
          </p>
        </details>
      </PanelDialog>
      <PanelDialog
        open={!!citation}
        title={s('Source evidence')}
        className="directory-evidence-dialog"
        onClose={() => setCitation(null)}
      >
        {citation && (
          <>
            <p>
              <bdi>{citation.path}</bdi>
            </p>
            <p>{citation.locator}</p>
            <p role="status">
              {s(
                citationCurrent === null
                  ? 'Checking source version…'
                  : citationCurrent
                    ? 'Source version matches this evidence.'
                    : 'The source changed or is unavailable. This is an earlier excerpt.',
              )}
            </p>
            {citation.excerpt && <blockquote>{citation.excerpt}</blockquote>}
            <button type="button" className="set-btn" onClick={() => onOpenFile(citation.path)}>
              {s('Open file')}
            </button>
          </>
        )}
      </PanelDialog>
      <PanelDialog
        open={reviewOpen}
        title={s('Review assistant actions')}
        onClose={() => setReviewOpen(false)}
      >
        <ApprovalCard controller={approvals} />
        <WorkflowCard controller={workflow} />
        {!approvalState && !workflowState && <p>{s('No actions awaiting review.')}</p>}
      </PanelDialog>
      <div
        className="ws-chat-scroll"
        ref={logRef}
        onScroll={(event) => {
          const node = event.currentTarget
          followTail.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80
        }}
      >
        {selectionIssue && (
          <div className="ws-chat-notice" role="alert">
            {selectionIssue}
            {outsideRoots.length > 0 && onAddFolder && (
              <button type="button" className="ws-chat-close" onClick={onAddFolder}>
                {s('Add / open folder')}
              </button>
            )}
          </div>
        )}
        {busy && responseSelection && selectionKey(responseSelection) !== scopeKey && (
          <p className="workspace-scope-help" role="status">
            {s(
              'Selection changed. This answer uses the files selected when you sent your question.',
            )}
          </p>
        )}
        <div className="ws-chat-log" role="log" aria-live="polite">
          {messages.length > visibleMessages && (
            <button
              type="button"
              className="ws-chat-close"
              onClick={() => setVisibleMessages((value) => value + 100)}
            >
              {s('Show earlier messages ({count} more)', {
                count: messages.length - visibleMessages,
              })}
            </button>
          )}
          {!messages.length && (
            <div className="ws-chat-empty">
              <h2>{s('Ask Nawa')}</h2>
              <p>{s('Select files in the main panel, then ask a question.')}</p>
            </div>
          )}
          {messages.slice(-visibleMessages).map((message) => (
            <DirectoryMessage
              key={message.id}
              message={message}
              onCitation={openCitation}
              actions={(renderMessage) => {
                const index = messages.indexOf(message)
                const hasReply = messages
                  .slice(index + 1, turnEnd(messages, index))
                  .some((item) => item.role === 'assistant' && !!item.text.trim())
                const exchangeActions = message.role === 'assistant' || !hasReply
                if (
                  message.role === 'assistant' &&
                  (!isFinalAnswer(messages, index) ||
                    (busy && turnEnd(messages, index) === messages.length))
                )
                  return null
                return (
                  <ChatMessageActions
                    renderMessage={renderMessage}
                    text={message.text}
                    lang={lang}
                    disabled={busy || actionPending || transitioning}
                    deleteCount={
                      messages
                        .slice(questionIndex(messages, messages.indexOf(message)))
                        .filter((item) => item.role === 'user').length
                    }
                    onEdit={
                      message.role === 'user'
                        ? (text) => reviseMessage(message, 'edit', text)
                        : undefined
                    }
                    onRetry={
                      message.role === 'user' &&
                      ['failed', 'cancelled'].includes(message.request?.outcome ?? '')
                        ? () => reviseMessage(message, 'retry')
                        : undefined
                    }
                    onRegenerate={
                      message.role === 'assistant' &&
                      !message.error &&
                      message.text &&
                      isFinalAnswer(messages, index)
                        ? () => reviseMessage(message, 'regenerate')
                        : undefined
                    }
                    onBranch={exchangeActions ? () => branchMessage(message) : undefined}
                    onDelete={exchangeActions ? () => reviseMessage(message, 'delete') : undefined}
                  />
                )
              }}
              onReview={
                needsReview && activityRecord.current?.messageId === message.id
                  ? openReview
                  : undefined
              }
            />
          ))}
        </div>
      </div>
      <footer className="ws-chat-footer">
        {!busy && messages.at(-1)?.request?.outcome === 'incomplete' && (
          <button
            type="button"
            className="set-btn"
            onClick={() => {
              const original = messages.find(
                (message) =>
                  message.role === 'user' && message.request?.id === messages.at(-1)?.request?.id,
              )
              buffer.edit((record) => ({
                ...record,
                draft: `Continue the incomplete answer to: ${original?.text ?? ''}\nVerify sources again before answering. Partial answer (unverified):\n${messages.at(-1)?.text.slice(0, 4000) ?? ''}`,
              }))
              void send()
            }}
          >
            {s('Continue answer')}
          </button>
        )}
        {(needsReview || workflowState) && (
          <div className="nawa-chat-review-launch">
            <span role="status">{s(needsReview ? 'Approval needed' : 'Assistant activity')}</span>
            <button type="button" className="set-btn" onClick={() => setReviewOpen(true)}>
              {s('Review')}
            </button>
          </div>
        )}
        {parentError && (
          <div className="ws-chat-notice" role="alert">
            {parentError}
          </div>
        )}
        {buffer.error && (
          <div className="ws-chat-notice" role="alert">
            {s('Save needs attention')}: {buffer.error}
            <button
              type="button"
              className="ws-chat-close"
              onClick={() => void buffer.flush().catch(() => undefined)}
            >
              {s('Retry saving')}
            </button>
          </div>
        )}
        {notice && (
          <div className="ws-chat-notice" role="status">
            {notice}
          </div>
        )}
        <fieldset className="ws-chat-composer" disabled={transitioning}>
          <div className="chat-composer-sources">
            <ChatBranchMenu
              lang={lang}
              versions={data.versions ?? []}
              activeId={data.activeVersionId}
              disabled={busy || actionPending || transitioning}
              onSelect={(id) =>
                void switchVersion(id).catch((cause) => setNotice(messageText(cause)))
              }
            />
            <SourceStatusBar
              paths={[...(session.folder ? [session.folder] : []), ...selection.files]}
              disabled={busy || transitioning}
            />
          </div>
          <AiComposer
            layout="inline"
            leadingControl={
              <div className="nawa-composer-add-anchor" ref={contextMenuAnchor}>
                <button
                  type="button"
                  className="nawa-composer-add"
                  aria-label={s('Chat context')}
                  title={s('Chat context')}
                  aria-haspopup="menu"
                  aria-expanded={contextOpen}
                  onClick={() => setContextOpen((open) => !open)}
                >
                  <Icon name="plus" size={21} />
                </button>
                {contextOpen && (
                  <div
                    className="nawa-chat-context-menu"
                    role="menu"
                    aria-label={s('Chat context')}
                  >
                    <p>{s('Select files in the main panel, then ask a question.')}</p>
                    {!!(selection.files.length || selection.directories.length) && (
                      <ul className="nawa-chat-context-files">
                        {[...selection.directories, ...selection.files].map((path) => (
                          <li key={path} dir="auto" title={path}>
                            {path.split(/[\\/]/).pop()}
                          </li>
                        ))}
                      </ul>
                    )}
                    {onSelectFiles && (
                      <button
                        type="button"
                        role="menuitem"
                        className="set-btn"
                        onClick={() => {
                          setContextOpen(false)
                          onSelectFiles()
                        }}
                      >
                        <Icon name="folder" size={16} />
                        {s('Choose files in workspace')}
                      </button>
                    )}
                    {onAddFolder && (
                      <button
                        type="button"
                        role="menuitem"
                        className="set-btn"
                        onClick={() => {
                          setContextOpen(false)
                          onAddFolder()
                        }}
                      >
                        <Icon name="plus" size={16} />
                        {s('Add / open folder')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            }
            queueStrip={
              <AiQueueStrip
                items={msgQueue.queued}
                labels={AI_QUEUE_LABELS[lang]}
                paused={msgQueue.paused}
                onTogglePause={msgQueue.togglePaused}
                onUpdate={msgQueue.update}
                onMove={msgQueue.move}
                onRemove={msgQueue.remove}
                onClear={msgQueue.clear}
              />
            }
            onQueue={() => {
              if (!input.trim() || selectionIssue) return
              msgQueue.enqueue(input, selection)
              buffer.edit((record) => ({ ...record, draft: '' }))
            }}
            queuePlaceholder={AI_QUEUE_LABELS[lang].queuePlaceholder}
            footerStart={
              <div className="nawa-composer-controls">
                <ChatModelPicker
                  compact
                  translate={s}
                  emptyHint={s('Add saved models in Models.')}
                  loadSettings={loadSettings}
                  initialId={modelId}
                  onChange={(id) => {
                    modelRef.current = id
                    buffer.edit((record) =>
                      record.modelId === id ? record : { ...record, modelId: id },
                    )
                  }}
                  disabled={busy || transitioning}
                />
              </div>
            }
            value={input}
            busy={busy}
            textareaRef={inputRef}
            iconOnly
            sendIconEnabled={<Icon name="up" size={20} />}
            sendDisabled={!!selectionIssue || actionPending}
            placeholder={s('Ask about your files…')}
            ariaLabel={s('Message Nawa')}
            hintIdle={s('Enter to send')}
            hintBusy={s('Esc to stop')}
            sendLabel={s('Send')}
            stopLabel={s('Stop')}
            onChange={(draft) => buffer.edit((record) => ({ ...record, draft }))}
            onSend={() => {
              followTail.current = true
              void send()
            }}
            onStop={() => stop()}
          />
        </fieldset>
      </footer>
    </section>
  )
}
