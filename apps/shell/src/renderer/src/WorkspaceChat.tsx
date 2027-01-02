import { useConversationReasoning } from './chat/useConversationReasoning'
import { chatError } from '@nawa/ui/chat-feedback'
// Modified for Nawa: product branding and upgrade compatibility.
import { initializeHistory } from './history/initialize-history'
import { WorkflowController } from '../../application/directory-actions/workflow-controller'

import { WorkflowCard } from './directory-actions/WorkflowCard'
import { PrepareExportButton } from './analytics/PrepareExportButton'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react'
import { ChatHeaderTarget } from './explorer/chat-header'
import { createPortal } from 'react-dom'
import {
  UniversalChatPanel,
  UniversalChatComposer,
  ChatHistoryControl,
  ChatEmpty,
  useChatHistoryState,
} from './chat/UniversalChatPanel'
import {
  ChatPanelHeader,
  ChatOptionsMenu,
  useConversationActions,
  ChatBranchMenu,
  ChatNewButton,
  ChatModelPicker,
  CHAT_LABELS,
  questionIndex,
  turnEnd,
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
  HistoryScope,
} from '../../shared/conversation-api'
import type { DirectoryCitation } from '../../shared/directory-evidence'
import { directoryCommitText } from '../../shared/directory-actions-api'
import { fileCapabilities } from '../../shared/file-capabilities'
import { isWithin, pathKey } from './explorer/model'
import { selectionKey, selectionSnapshot } from '../../application/ai/directory-selection'
import { createShellTransport } from './ai/transport'
import { ApprovalController } from '../../application/directory-actions/controller'
import {
  WorkspaceChatRunCoordinator,
  type PendingSend,
  type PrepareSelection,
} from '../../application/workspace/workspace-run'
import { RemoteWorkspaceRun } from './chat/remote-workspace-run'
import { WorkspaceMessage, type WorkspaceRevision } from './chat/WorkspaceMessage'
import { workspaceMessageStates } from './chat/workspace-message-state'
import { JumpToLatest, useChatScroll } from './chat/useChatScroll'
import { Icon } from './explorer/Icons'
import {
  ConversationBuffer,
  flushDetachedBuffers,
  retainUntilSaved,
} from '../../application/history/conversation-buffer'
import { HistoryPanel, type ConversationScope } from './history/HistoryPanel'
import { ChatResourceMenu } from './chat/ChatResources'
import { ApprovalCard } from './directory-actions/ApprovalCard'
import { ChangeNotice } from './history/ChangeNotice'
import { PanelDialog } from './explorer/PanelDialog'
import { PanelVisibility, usePanelActivity } from './explorer/panel-state'
import { useSidebarText } from './explorer/sidebar-i18n'
import { useI18n } from './locale'
import './history/history.css'
import './directory-chat.css'

interface WorkspaceChatProps {
  historyScope?: ConversationScope
  historyTitle?: string
  navigationReady?: boolean
  /** Keep shared history available without binding a composer to a background folder. */
  detached?: boolean
  request?: { key: number; id: string | null }
  conversationIds?: Map<string | null, string>
  folder: string | null
  folderName: string
  registeredRoots: string[]
  onOpenModels?: () => void
  currentAgentId?: string | null
  onOpenAgentHistory?: (id: string) => void
  onActivateWorkspaceMode?: () => void
  exportTarget?: HTMLDivElement | null
  folders?: readonly { name: string; path: string }[]
  onRemoveContext?: (path: string | null) => void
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

export function WorkspaceChat(props: WorkspaceChatProps) {
  return <HistoryWorkspace {...props} />
}

function HistoryWorkspace(props: WorkspaceChatProps) {
  const { s } = useSidebarText()
  const { lang } = useI18n()
  const headerTarget = useContext(ChatHeaderTarget)
  const folderKey = props.folder === null ? null : pathKey(props.folder)
  // Two workspace tabs may have different chats open for the same folder.
  const { conversationIds, detached = false } = props
  const currentView = useRef({ folderKey, conversationIds, detached })
  useLayoutEffect(() => {
    currentView.current = { folderKey, conversationIds, detached }
  }, [folderKey, conversationIds, detached])
  const isCurrent = () =>
    currentView.current.detached === detached &&
    currentView.current.folderKey === folderKey &&
    currentView.current.conversationIds === conversationIds
  const [activeSession, setActiveSession] = useState<{
    folderKey: string | null
    conversationIds: typeof conversationIds
    record: ConversationRecord
  } | null>(null)
  // Detach the old composer before looking up another folder's conversation.
  const session =
    !detached &&
    activeSession?.folderKey === folderKey &&
    activeSession.conversationIds === conversationIds
      ? activeSession.record
      : null
  const [navigationInitialized, setNavigationInitialized] = useState(
    props.navigationReady !== false,
  )
  const handledRequest = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (props.navigationReady !== false) setNavigationInitialized(true)
  }, [props.navigationReady])
  const [mountVersion, setMountVersion] = useState(0)
  const [historyVersion, setHistoryVersion] = useState(0)
  const historyActive = headerTarget?.active !== false || headerTarget?.sharedHistory === 'owner'
  const [historyOpen, setHistoryOpen] = useChatHistoryState(historyActive)
  const handledHistoryRequest = useRef(0)
  const sharedHistoryRequest = headerTarget?.historyRequest ?? 0
  const prepareHistory = headerTarget?.onPrepareHistory
  useEffect(() => {
    if (
      !sharedHistoryRequest ||
      sharedHistoryRequest === handledHistoryRequest.current ||
      headerTarget?.sharedHistory !== 'owner'
    )
      return
    handledHistoryRequest.current = sharedHistoryRequest
    prepareHistory?.()
    setHistoryOpen(true)
  }, [sharedHistoryRequest, prepareHistory, headerTarget?.sharedHistory, setHistoryOpen])
  useEffect(() => {
    if (!historyActive) setHistoryOpen(false)
  }, [historyActive, setHistoryOpen])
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
  const remember = (record: ConversationRecord) => {
    if (record.chatKind !== 'file')
      conversationIds?.set(record.folder === null ? null : pathKey(record.folder), record.id)
    try {
      localStorage.setItem(
        `nawa.history-active:${record.folder ?? 'nawa-main-selection'}`,
        record.id,
      )
    } catch {
      /* UI preference only. */
    }
  }
  const activate = (record: ConversationRecord, pending?: PendingSend, targetKey = folderKey) => {
    if (!alive.current || !isCurrent()) return
    setActiveSession({ folderKey: targetKey, conversationIds, record })
    setPendingSend(pending)
    setMountVersion((value) => value + 1)
    remember(record)
    setHistoryVersion((value) => value + 1)
  }
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    if (!navigationInitialized || session) return
    if (detached) {
      setActiveSession(null)
      setPendingSend(undefined)
      setLoading(false)
      setError(null)
      // History also serves Home, agents and collections. Import legacy records,
      // but never create a placeholder conversation just to render the menu.
      void initializeHistory().catch(() => undefined)
      return
    }
    let live = true
    setActiveSession(null)
    setLoading(true)
    setError(null)
    void (async () => {
      await flushDetachedBuffers()
      await initializeHistory()
      if (!live) return
      const request = props.request
      // Home can open a saved conversation before any folder is active.
      // Resolve it first so the previous location never creates an empty chat.
      if (request?.id && request.key !== handledRequest.current) {
        handledRequest.current = request.key
        const openedFile = await openChat(request.id)
        if (!live || !openedFile) return
      }
      const startNew = request?.id === null && request.key !== handledRequest.current
      let record: ConversationRecord | undefined
      if (!startNew) {
        let id = conversationIds?.get(folderKey) ?? null
        try {
          id ??= localStorage.getItem(
            `nawa.history-active:${props.folder ?? 'nawa-main-selection'}`,
          )
        } catch {
          /* Storage is optional. */
        }
        if (id) {
          try {
            const saved = await window.nawaHistory.get(id)
            const savedKey = saved.folder === null ? null : pathKey(saved.folder)
            if (
              savedKey === folderKey &&
              saved.chatKind !== 'file' &&
              !saved.archivedAt &&
              !saved.trashedAt
            )
              record = saved
          } catch {
            /* Deleted/missing preference; use the latest active chat in this folder. */
          }
        }
        if (!live) return
        if (!record) {
          const list = await window.nawaHistory.list({ folder: props.folder, workspaceOnly: true })
          if (!live) return
          if (list.conversations[0]) record = await window.nawaHistory.get(list.conversations[0].id)
        }
      }
      if (!live) return
      record ??= await window.nawaHistory.create({
        folder: props.folder,
        folderName: props.folderName,
        modelId: controls.current.model(),
      })
      if (!live) return
      if (startNew) handledRequest.current = request.key
      activate(record)
    })()
      .catch((cause) => {
        if (live) setError(chatError(lang, cause, 'history'))
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
    // Explicit history selections already supply a session for their destination.
    // Requests within the same folder are handled separately below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderKey, conversationIds, detached, retry, navigationInitialized])

  const transition = async (work: () => Promise<void>) => {
    if (transitionLock.current) return
    transitionLock.current = true
    setTransitioning(true)
    setError(null)
    try {
      await controls.current.leave()
      if (alive.current && isCurrent()) await work()
    } catch (cause) {
      if (alive.current) setError(chatError(lang, cause, 'history'))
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
  const openChat = async (id: string) => {
    let openedFile = false
    await transition(async () => {
      const record = await window.nawaHistory.get(id)
      if (!alive.current || !isCurrent()) return
      if (record.chatKind === 'file' && record.folder) {
        remember(record)
        const status = await window.nawaSources.statuses([record.folder], false)
        if (status[0]?.source?.availability === 'available') {
          props.onOpenFile(record.folder)
          openedFile = true
        } else activate(record)
        if (alive.current) setHistoryOpen(false)
        return
      }
      if (detached || record.folder !== props.folder) {
        remember(record)
        if (alive.current) setHistoryOpen(false)
        const navigated = props.onNavigateToFolder?.(record.folder)
        const destination = record.folder === null ? null : pathKey(record.folder)
        activate(record, undefined, navigated ? destination : folderKey)
        if (!navigated) {
          setError(
            'The source is unavailable. This saved conversation remains readable; select available sources to continue.',
          )
        }
      } else {
        activate(record)
        if (alive.current) setHistoryOpen(false)
      }
    })
    return openedFile
  }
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
        const list = await window.nawaHistory.list({ folder: props.folder, workspaceOnly: true })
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
          const list = await window.nawaHistory.list({ folder: props.folder, workspaceOnly: true })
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
  useEffect(() => {
    if (!session || !props.request || props.request.key === handledRequest.current) return
    handledRequest.current = props.request.key
    void (props.request.id === null ? newChat() : openChat(props.request.id)).catch(() => undefined)
    // A request is a navigation command. Do not reopen it on every session update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.request?.key, !!session])
  const historyPanel =
    historyOpen &&
    (headerTarget?.historyOpen === undefined ||
      headerTarget.historyPanel ||
      headerTarget.historyAnchor) ? (
      <HistoryPanel
        key={
          props.historyScope === 'workspace'
            ? JSON.stringify(['workspace', folderKey])
            : JSON.stringify(props.historyScope)
        }
        scope={props.historyScope}
        historyTitle={props.historyTitle}
        folder={props.folder}
        anchorRef={headerTarget?.historyAnchor ?? historyAnchorRef}
        placement={props.historyScope ? 'beside' : headerTarget?.historyPlacement}
        panelTarget={headerTarget?.historyPanel}
        currentId={session?.id ?? ''}
        currentAgentId={props.currentAgentId}
        workspaceActive={headerTarget?.active !== false}
        version={historyVersion}
        onOpen={async (id) => {
          const openedFile = await openChat(id)
          setHistoryOpen(false)
          props.onActivateWorkspaceMode?.()
          if (!openedFile) headerTarget?.onShowChat?.()
        }}
        onOpenAgent={
          props.onOpenAgentHistory
            ? (id) => {
                if (headerTarget?.historyOpen === undefined) setHistoryOpen(false)
                props.onOpenAgentHistory?.(id)
              }
            : undefined
        }
        onRename={renameChat}
        onDelete={deleteChat}
        recentlyDeletedId={lastDeletedId}
        onArchive={(id, archived) => historyAction(() => window.nawaHistory.archive(id, archived))}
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
  if (!session)
    return (
      <section
        className="ws-chat workspace-chat-main nawa-chat-panel nawa-conversation-surface"
        aria-label={s('Nawa conversation history')}
      >
        {headerTarget?.sharedHistory === 'owner' &&
          createPortal(
            <ChatHistoryControl
              anchorRef={historyAnchorRef}
              open={historyOpen}
              onToggle={() => {
                if (!historyOpen) headerTarget?.onPrepareHistory?.()
                setHistoryOpen((value) => !value)
              }}
              status={error ?? agentStatusText(lang).historyOpening}
            >
              {historyPanel}
            </ChatHistoryControl>,
            headerTarget.history,
          )}
        {!headerTarget && (
          <ChatPanelHeader
            lang={lang}
            leadingControl={<ChatNewButton lang={lang} disabled onClick={() => {}} />}
            onCollapse={props.onClose}
            collapseLabel={s('Hide chat')}
          />
        )}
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
      </section>
    )
  return (
    <DirectoryChat
      key={`${session.id}:${mountVersion}`}
      {...props}
      session={session}
      pendingSend={pendingSend}
      onActivate={activate}
      onRename={(title) => renameChat(session.id, title)}
      onTrash={() => deleteChat(session.id)}
      onArchive={() => historyAction(() => window.nawaHistory.archive(session.id, true))}
      onRestore={() => historyAction(() => window.nawaHistory.archive(session.id, false))}
      controls={controls}
      transitioning={transitioning}
      parentError={error}
      onNew={() => {
        void newChat().catch(() => undefined)
      }}
      onHide={props.onClose}
      historyOpen={historyOpen}
      historyAnchorRef={historyAnchorRef}
      toggleHistory={() => {
        if (!historyOpen) headerTarget?.onPrepareHistory?.()
        setHistoryOpen((value) => !value)
      }}
      onSaved={() => {
        if (alive.current) setHistoryVersion((value) => value + 1)
      }}
      historyPanel={historyPanel}
    />
  )
}

type DirectoryChatProps = WorkspaceChatProps & {
  session: ConversationRecord
  pendingSend?: PendingSend
  onActivate: (record: ConversationRecord, pending?: PendingSend) => void
  onRename: (title: string) => Promise<void>
  onTrash: () => Promise<void>
  onArchive: () => Promise<void>
  onRestore: () => Promise<void>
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
  folders,
  onNavigateToFolder,
  onRemoveContext,
  exportTarget,
  onOpenModels,
  onSelectFiles,
  scopePaths,
  scopeDirs = [],
  onOpenFile,
  session,
  pendingSend,
  onActivate,
  onRestore,
  onRename,
  onTrash,
  onArchive,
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
  const [citation, setCitation] = useState<DirectoryCitation | null>(null)
  const [citationCurrent, setCitationCurrent] = useState<boolean | null>(null)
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
  const buffer = useMemo(() => new ConversationBuffer(session, window.nawaHistory), [session])
  const data = useSyncExternalStore(buffer.subscribe, buffer.getSnapshot, buffer.getSnapshot)
  const [reasoning, setReasoning] = useConversationReasoning(data.id, data.modelId)
  const archived = !!session.archivedAt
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
  const logContentRef = useRef<HTMLDivElement>(null)
  const panelVisible = useContext(PanelVisibility)
  const scrollUpdate = useMemo(() => ({ messages, visibleMessages }), [messages, visibleMessages])
  const chatScroll = useChatScroll({
    viewportRef: logRef,
    contentRef: logContentRef,
    active: panelVisible && headerTarget?.active !== false,
    resetKey: session.id,
    updateKey: scrollUpdate,
  })
  const localApprovals = useMemo(() => new ApprovalController(), [])
  const localWorkflow = useMemo(() => new WorkflowController(), [])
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
      window.nawaWorkspaceRuns
        ? new RemoteWorkspaceRun(
            window.nawaWorkspaceRuns,
            buffer,
            () => langRef.current,
            setNotice,
            () => savedCallback.current(),
            () => queueControl.current?.setPaused(true),
          )
        : new WorkspaceChatRunCoordinator({
            buffer,
            approvals: localApprovals,
            workflow: localWorkflow,
            directoryApi: () => window.nawaDirectory,
            fileApi: () => window.aiOffice,
            loadSettings,
            transport: (settings, language) => createShellTransport(() => settings, language),
            language: () => langRef.current,
            pauseQueue: () => queueControl.current?.setPaused(true),
            notice: setNotice,
            onSaved: () => savedCallback.current(),
          }),
    [buffer, localApprovals, localWorkflow, loadSettings],
  )
  const approvals = runs instanceof RemoteWorkspaceRun ? runs.approvals : localApprovals
  const workflow = runs instanceof RemoteWorkspaceRun ? runs.workflow : localWorkflow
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
      if (archived || runs.busy || managementLock.current || transitioning) return false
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
  const hasActivityReview = messages.some(
    (message) => message.id === activityMessageId && !!message.activity,
  )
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
        if (alive.current) setNotice(chatError(langRef.current, cause))
      })
    },
    [buffer, runs],
  )
  const checkChanges = useCallback(async () => {
    if (archived) return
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
      if (alive.current && comparisonScan.current === scanId)
        setCheckError(chatError(langRef.current, cause, 'changed'))
    } finally {
      if (alive.current && comparisonScan.current === scanId) {
        comparisonScan.current = null
        setChecking(false)
      }
    }
  }, [archived, cancelComparison, session.id, buffer, selection])
  useEffect(() => {
    alive.current = true
    runs.setMounted(true)
    controls.current = {
      model: () => buffer.getSnapshot().modelId,
      leave: async () => {
        if (runs.busy && !(runs instanceof RemoteWorkspaceRun))
          throw new Error('Stop the workspace task before changing or managing its conversation.')
        queueControl.current?.setPaused(true)
        queueControl.current?.clear()
        if (!(runs instanceof RemoteWorkspaceRun)) runs.cancel()
        cancelComparison()
        await buffer.flush()
      },
    }
    // Fixed interval, not a per-token debounce: partial responses are checkpointed even while streaming.
    const timer = setInterval(() => {
      void buffer.saveOnce().catch(() => undefined)
    }, 750)
    const onPageHide = () => {
      if (!(runs instanceof RemoteWorkspaceRun)) runs.cancel()
      retainUntilSaved(buffer)
    }
    window.addEventListener('pagehide', onPageHide)
    return () => {
      alive.current = false
      controls.current = emptyControls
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
  const send = (preparation?: PrepareSelection, options?: PendingSend) => {
    if (archived) return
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
    return runs.send(
      chosen,
      preparation,
      options,
      () => {
        cancelComparison()
        setChecking(false)
      },
      reasoning,
    )
  }

  const manage = useCallback(
    async (work: () => Promise<void>) => {
      if (archived || managementLock.current || busy || transitioning) return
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
    },
    [archived, busy, transitioning, buffer],
  )
  const reviseMessage = useCallback(
    (messageId: string, kind: WorkspaceRevision, text?: string) =>
      manage(async () => {
        const current = buffer.getSnapshot(),
          index = questionIndex(
            current.messages,
            current.messages.findIndex((item) => item.id === messageId),
          )
        const user = current.messages[index]
        if (!user) throw new Error('Question no longer exists.')
        const exchange = current.messages.slice(index, turnEnd(current.messages, index))
        const answerOnly =
          kind === 'regenerate' ||
          (kind === 'retry' && exchange.some((item) => item.request?.action))
        const record = await window.nawaHistory.revise({
          id: current.id,
          revision: current.revision,
          messageId,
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
                  .filter(
                    (item) =>
                      item.role === 'assistant' && !item.error && item.request?.phase !== 'receipt',
                  )
                  .map((item) => item.text)
                  .join('\n\n'),
              },
        )
      }),
    [manage, buffer, onActivate],
  )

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
  const branchMessage = useCallback(
    (messageId: string) =>
      manage(async () => {
        const record = buffer.getSnapshot()
        onActivate(
          await window.nawaHistory.branch({
            id: record.id,
            revision: record.revision,
            messageId,
          }),
        )
      }),
    [manage, buffer, onActivate],
  )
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
    <ChatNewButton
      lang={lang}
      disabled={
        (busy && !(runs instanceof RemoteWorkspaceRun)) ||
        (runs instanceof RemoteWorkspaceRun && runs.needsReconnect) ||
        actionPending ||
        transitioning
      }
      onClick={onNew}
    />
  )
  const canUndo = activeVersion?.kind === 'delete' && activeVersion.parentVersionId
  const versionsAction = (
    <ChatBranchMenu
      lang={lang}
      inOptions
      versions={data.versions ?? []}
      activeId={data.activeVersionId}
      disabled={archived || busy || actionPending || transitioning}
      onSelect={(id) => void switchVersion(id).catch((cause) => setNotice(chatError(lang, cause)))}
      actions={
        canUndo || data.sourceConversationId || explanationOnly
          ? (close) => (
              <>
                {canUndo && (
                  <button
                    type="button"
                    role="menuitem"
                    className="chat-composer-branch-option"
                    onClick={() => {
                      close()
                      void switchVersion(activeVersion.parentVersionId!).catch((cause) =>
                        setNotice(chatError(lang, cause)),
                      )
                    }}
                  >
                    {labels.undoChat}
                  </button>
                )}
                {data.sourceConversationId && (
                  <button
                    type="button"
                    role="menuitem"
                    className="chat-composer-branch-option chat-session-source"
                    onClick={() => {
                      close()
                      void manage(async () => {
                        onActivate(await window.nawaHistory.get(data.sourceConversationId!))
                      }).catch((cause) => setNotice(chatError(lang, cause)))
                    }}
                  >
                    {labels.original} · {labels.currentFiles}
                  </button>
                )}
                {explanationOnly && (
                  <span className="chat-session-source">
                    {labels.regenerate} · {s('No file changes')}
                  </span>
                )}
              </>
            )
          : undefined
      }
    />
  )
  const saveStatus = s(
    buffer.error ? 'Save needs attention' : buffer.dirty ? 'Saving locally…' : 'Saved locally',
  )
  const chatActions = useConversationActions({
    lang,
    pinKey: 'workspace:' + session.id,
    title: data.title,
    archived,
    disabled: busy || transitioning || actionPending,
    rename: (title) => void onRename(title).catch(() => undefined),
    archive: () => void (archived ? onRestore() : onArchive()).catch(() => undefined),
    trash: () => void onTrash().catch(() => undefined),
  })
  const optionsAction = (
    <ChatOptionsMenu lang={lang} className={headerTarget ? 'ex-tool' : 'ai-header-btn'}>
      {(closeMenu) => (
        <>
          {headerTarget?.panelActions(closeMenu)}
          {messages.length > 0 && chatActions.menuItems}
          {versionsAction}
          {!!messages.length && (
            <button
              role="menuitem"
              type="button"
              className="set-btn nawa-chat-export"
              onClick={() => exportConversation(data.title, messages, 'md')}
            >
              <Icon name="download" size={16} />
              {labels.export}
            </button>
          )}
          {headerTarget?.historyOpen === undefined && (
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
          )}
          <button type="button" role="menuitem" onClick={() => setDetailsOpen(true)}>
            <Icon name="info" size={16} />
            {s('Conversation details')}
          </button>
        </>
      )}
    </ChatOptionsMenu>
  )
  const conversationControl = (
    <ChatHistoryControl
      anchorRef={historyAnchorRef}
      open={historyOpen}
      onToggle={toggleHistory}
      disabled={actionPending || transitioning}
      status={saveStatus}
    >
      {historyPanel}
    </ChatHistoryControl>
  )
  const before = (
    <>
      <PanelDialog
        open={detailsOpen}
        title={s('Conversation details')}
        onClose={() => setDetailsOpen(false)}
      >
        <p className="nawa-chat-local-status">
          {saveStatus} · {s('{count} messages', { count: data.messages.length })}
        </p>
        {!archived && (
          <ChangeNotice
            report={comparison}
            checking={checking}
            error={checkError}
            recheck={() => void checkChanges()}
          />
        )}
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
    </>
  )
  const scopeNotice = (
    <>
      {explanationOnly && busy && (
        <p className="workspace-scope-help" role="status">
          {labels.regenerate} · {s('No file changes')}
        </p>
      )}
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
          {s('Selection changed. This answer uses the files selected when you sent your question.')}
        </p>
      )}
    </>
  )
  const headerControls = (
    <>
      <ChatResourceMenu
        selection={selection}
        disabled={archived || busy || transitioning}
        folders={folders}
        onSelectFiles={onSelectFiles}
        onAddFolder={onAddFolder}
        onRemoveContext={onRemoveContext}
        onChooseFolder={(path) => onNavigateToFolder?.(path)}
        contextNotice={
          messages.length && session.folder && session.folder !== folder ? (
            <p className="workspace-scope-help">
              {s('Conversation source')}: <bdi>{session.folder}</bdi>.{' '}
              {s('The current selection applies to new messages.')}
            </p>
          ) : undefined
        }
      />
      <ChatModelPicker
        panel="workspace"
        lang={lang}
        onOpenSettings={onOpenModels}
        compact
        placement="below"
        translate={s}
        emptyHint={s('Add saved models in Models.')}
        loadSettings={loadSettings}
        initialId={modelId}
        reasoning={reasoning}
        onChange={(id, effort) => {
          if (effort !== undefined) setReasoning(id, effort)
          buffer.edit((record) => (record.modelId === id ? record : { ...record, modelId: id }))
        }}
        disabled={archived || busy || transitioning}
      />
    </>
  )
  const messageStates = useMemo(() => workspaceMessageStates(messages, busy), [messages, busy])
  const transcript = (
    <>
      {messages.length > visibleMessages && (
        <button
          type="button"
          className="ws-chat-close"
          onClick={() => {
            chatScroll.capturePrependAnchor()
            setVisibleMessages((value) => value + 100)
          }}
        >
          {s('Show earlier messages ({count} more)', {
            count: messages.length - visibleMessages,
          })}
        </button>
      )}
      {!messages.length && !selectionIssue && (
        <ChatEmpty
          onSelectFiles={
            !selection.files.length && !selection.directories.length && !selection.opened
              ? onSelectFiles
              : undefined
          }
        >
          {selection.files.length || selection.directories.length
            ? s('Ask about your selection, summarize it, or find a specific detail.')
            : selection.opened
              ? s(
                  'Ask a question about this folder or check individual files to narrow your search.',
                )
              : s('Choose files to ask questions, compare documents, or find a specific detail.')}
        </ChatEmpty>
      )}
      {messages.slice(-visibleMessages).map((message, offset) => (
        <WorkspaceMessage
          key={message.id}
          chatId={session.id}
          message={message}
          {...messageStates[Math.max(0, messages.length - visibleMessages) + offset]!}
          filesReady={!message.streaming && buffer.hasSavedRequest(message)}
          disabled={archived || busy || actionPending || transitioning}
          onCitation={openCitation}
          onRevise={reviseMessage}
          onBranch={branchMessage}
          onReview={
            (needsReview || workflowState) && activityMessageId === message.id
              ? openReview
              : undefined
          }
        />
      ))}
      {!archived &&
        !busy &&
        messages.at(-1)?.request?.outcome === 'incomplete' &&
        !messages.at(-1)?.error &&
        !!messages.at(-1)?.text.trim() && (
          <button
            type="button"
            className="set-btn nawa-continue-answer"
            onClick={() => {
              const original = messages.find(
                (message) =>
                  message.role === 'user' && message.request?.id === messages.at(-1)?.request?.id,
              )
              void send(undefined, {
                question: `Continue the incomplete answer to: ${original?.text ?? ''}\nVerify sources again before answering. Partial answer (unverified):\n${messages.at(-1)?.text.slice(0, 4000) ?? ''}`,
              })
            }}
          >
            {s('Continue answer')}
          </button>
        )}
    </>
  )
  const footer = (
    <>
      {exportTarget &&
        selection.files.some((path) => fileCapabilities(path).analysis) &&
        createPortal(
          <PrepareExportButton
            paths={selection.files}
            folder={folder}
            disabled={busy || archived || transitioning || !!selectionIssue}
            onPrepare={(paths, opened) => {
              void send({ paths, folder: opened })
            }}
          />,
          exportTarget,
        )}
      {chatActions.prompt}
      {scopeNotice}
      {archived && (
        <div className="ws-chat-notice" role="status">
          {s('Restore this conversation before sending.')}{' '}
          <button
            type="button"
            className="ws-chat-close"
            disabled={transitioning}
            onClick={() => void onRestore().catch(() => undefined)}
          >
            {labels.restore}
          </button>
        </div>
      )}
      {(needsReview || (workflowState && !hasActivityReview)) && (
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
          {s('Save needs attention')}: {chatError(lang, buffer.error, 'save')}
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
      {runs instanceof RemoteWorkspaceRun && runs.needsReconnect && (
        <button type="button" className="ws-chat-close" onClick={() => void runs.reconnect()}>
          {s('Retry connection')}
        </button>
      )}
      <UniversalChatComposer
        disabled={archived || transitioning}
        composer={{
          queueStrip: (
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
          ),
          onQueue: () => {
            if (!input.trim() || selectionIssue) return
            msgQueue.enqueue(input, selection)
            buffer.edit((record) => ({ ...record, draft: '' }))
          },
          queuePlaceholder: AI_QUEUE_LABELS[lang].queuePlaceholder,
          value: input,
          busy,
          readOnly: archived,
          textareaRef: inputRef,
          sendDisabled: !!selectionIssue || actionPending,
          onChange: (draft) => buffer.edit((record) => ({ ...record, draft })),
          onSend: () => {
            chatScroll.followLatest()
            void send()
          },
          onStop: () => stop(),
        }}
      />
    </>
  )
  return (
    <UniversalChatPanel
      empty={!messages.length}
      displayTitle={messages.length ? data.title : undefined}
      label={s('Chat with {folder}', { folder: folderName })}
      newChat={newChatAction}
      headerControls={headerControls}
      history={conversationControl}
      options={optionsAction}
      onHide={onHide}
      before={before}
      scrollRef={logRef}
      contentRef={logContentRef}
      onScroll={chatScroll.onScroll}
      scrollControl={
        chatScroll.showJumpToLatest && <JumpToLatest onClick={chatScroll.jumpToLatest} />
      }
      footer={footer}
    >
      {transcript}
    </UniversalChatPanel>
  )
}
