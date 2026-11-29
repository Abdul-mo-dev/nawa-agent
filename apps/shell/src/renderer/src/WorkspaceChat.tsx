// Modified for Nawa: product branding and upgrade compatibility.
import { WorkflowController } from './directory-actions/workflow-controller'
import { AnswerSourceStatus, SourceStatusBar } from './SourceStatus'

import { WorkflowCard } from './directory-actions/WorkflowCard'
import { PrepareExportButton } from './analytics/PrepareExportButton'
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
  AiComposer,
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
import type { DirectoryCitation } from '../../shared/directory-evidence'
import { directoryCommitText } from '../../shared/directory-actions-api'
import { isWithin } from './explorer/model'
import { selectionKey, selectionSnapshot } from './ai/directory-selection'
import { createShellTransport } from './ai/transport'
import { ApprovalController } from './directory-actions/controller'
import {
  WorkspaceChatRunCoordinator,
  type PendingSend,
  type PrepareSelection,
} from './workspace-chat-run'
import { ActivityTimeline } from './chat/activity/ActivityTimeline'
import { RichResponse } from './chat/rich/RichResponse'
import { Icon } from './explorer/Icons'
import {
  ConversationBuffer,
  flushDetachedBuffers,
  initializeHistory,
  retainUntilSaved,
} from './history/conversation-buffer'
import { HistoryPanel } from './history/HistoryPanel'
import { ApprovalCard } from './directory-actions/ApprovalCard'
import { ChangeNotice } from './history/ChangeNotice'
import { PanelDialog } from './explorer/PanelDialog'
import { usePanelActivity } from './explorer/panel-state'
import { useSidebarText } from './explorer/sidebar-i18n'
import { useI18n } from './locale'
import './history/history.css'
import './directory-chat.css'

interface WorkspaceChatProps {
  folder: string | null
  folderName: string
  registeredRoots: string[]
  onOpenModels?: () => void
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
/** Unchanged transcript rows do not re-render Markdown for every streamed token. */
const DirectoryMessage = memo(function DirectoryMessage({
  message,
  chatId,
  filesReady,
  onReview,
  onCitation,
  actions,
}: {
  message: HistoryMessage
  chatId: string
  filesReady: boolean
  onReview?: () => void
  onCitation: (citation: DirectoryCitation) => void
  actions?: (renderMessage?: (editor: ReactNode) => ReactNode) => ReactNode
}) {
  const { s } = useSidebarText()
  const { lang } = useI18n()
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
          <RichResponse
            text={message.text}
            lang={lang}
            scope={{ mode: 'workspace', chatId, messageId: message.id }}
            filesReady={filesReady}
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
  onOpenModels,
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
  const [actionPending, setActionPending] = useState(false)
  const managementLock = useRef(false)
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
  const logRef = useRef<HTMLDivElement>(null),
    inputRef = useRef<HTMLTextAreaElement>(null)
  const approvals = useMemo(() => new ApprovalController(), [])
  const workflow = useMemo(() => new WorkflowController(), [])
  const alive = useRef(true)
  const comparisonScan = useRef<string | null>(null)
  const queueControl = useRef<Pick<
    ReturnType<typeof useChatRunQueue<HistoryScope>>,
    'clear' | 'setPaused'
  > | null>(null)
  const savedCallback = useRef(onSaved)
  savedCallback.current = onSaved
  const loadSettings = useCallback(() => window.aiOffice.getAiSettings(), [])
  const runs = useMemo(
    () =>
      new WorkspaceChatRunCoordinator({
        buffer,
        approvals,
        workflow,
        directoryApi: () => window.nawaDirectory,
        fileApi: () => window.aiOffice,
        loadSettings,
        transport: (settings, language) => createShellTransport(() => settings, language),
        language: () => langRef.current,
        pauseQueue: () => queueControl.current?.setPaused(true),
        notice: setNotice,
        onSaved: () => savedCallback.current(),
      }),
    [buffer, approvals, workflow, loadSettings],
  )
  const {
    busy,
    explanationOnly,
    selection: responseSelection,
    activityMessageId,
  } = useSyncExternalStore(runs.subscribe, runs.getSnapshot, runs.getSnapshot)
  const msgQueue = useChatRunQueue<HistoryScope>({
    busy: busy || actionPending,
    resetKey: session.id,
    submit: (question, scope) => {
      if (runs.busy || managementLock.current || transitioning) return false
      void send(undefined, { question, scope })
      return true
    },
  })
  queueControl.current = msgQueue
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
  const cancelComparison = useCallback(() => {
    const id = comparisonScan.current
    comparisonScan.current = null
    if (id) void window.nawaHistory.cancelScan(id).catch(() => undefined)
  }, [])
  const stop = useCallback(
    (reason = agentStatusText(langRef.current).stoppedPartial) => {
      queueControl.current?.setPaused(true)
      runs.cancel()
      if (alive.current) setNotice(reason)
      void buffer.flush().catch((cause) => {
        if (alive.current) setNotice(messageText(cause))
      })
    },
    [buffer, runs],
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
    runs.setMounted(true)
    controls.current = {
      model: () => buffer.getSnapshot().modelId,
      leave: async () => {
        queueControl.current?.setPaused(true)
        queueControl.current?.clear()
        runs.cancel()
        cancelComparison()
        await buffer.flush()
      },
    }
    // Fixed interval, not a per-token debounce: partial responses are checkpointed even while streaming.
    const timer = setInterval(() => {
      void buffer.saveOnce().catch(() => undefined)
    }, 750)
    const onPageHide = () => {
      runs.cancel()
      retainUntilSaved(buffer)
    }
    window.addEventListener('pagehide', onPageHide)
    return () => {
      alive.current = false
      clearInterval(timer)
      window.removeEventListener('pagehide', onPageHide)
      runs.setMounted(false)
      cancelComparison()
      retainUntilSaved(buffer)
    }
  }, [buffer, controls, runs, cancelComparison])
  useEffect(() => {
    if (runs.busy) stop('Model changed. Send again to use the current model.')
  }, [modelId, runs, stop])
  useEffect(() => {
    runs.setWaiting(!!approvalState || !!workflowState?.interaction)
  }, [approvalState, workflowState?.interaction, runs])
  useEffect(() => {
    if (followTail.current) logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
  }, [messages])
  const send = (preparation?: PrepareSelection, options?: PendingSend) => {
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
    if (transitioning) return
    return runs.send(chosen, preparation, options, () => {
      cancelComparison()
      setChecking(false)
    })
  }

  const manage = async (work: () => Promise<void>) => {
    if (managementLock.current || busy || transitioning) return
    managementLock.current = true
    queueControl.current?.setPaused(true)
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
                .filter((item) => item.role === 'assistant' && item.request?.phase !== 'receipt')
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
              chatId={session.id}
              message={message}
              filesReady={!message.streaming && buffer.hasSavedRequest(message)}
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
              onReview={needsReview && activityMessageId === message.id ? openReview : undefined}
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
                  lang={lang}
                  onOpenSettings={onOpenModels}
                  compact
                  translate={s}
                  emptyHint={s('Add saved models in Models.')}
                  loadSettings={loadSettings}
                  initialId={modelId}
                  onChange={(id) => {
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
