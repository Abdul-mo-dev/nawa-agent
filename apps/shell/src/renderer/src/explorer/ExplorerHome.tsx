// Modified for Nawa: product branding and upgrade compatibility.
import { useSidebarText } from './sidebar-i18n'
import { WorkspaceControlPanel } from './WorkspaceControlPanel'
import { SettingsModal } from '../SettingsModal'
import { TabBar } from '../TabBar'
import { WindowZoom } from './WindowZoom'
import type { AgentHistoryScope } from '../../../shared/general-agent-api'
import { HomeDashboard, AgentsPage } from './HomeDashboard'
import { initialChatMode, rememberChatMode, type ChatMode } from './chat-mode'
import { SOURCE_LABELS, useAiPanelPrefs } from '@nawa/ui'
import { EmptySpacePattern, SidebarPattern } from '../appearance/EmptySpacePattern'
import { StarredGroupFilter, StarredGroupPicker } from './StarredGroups'
import { PanelDialog } from './PanelDialog'
import { RagToolbar } from '../rag/RagToolbar'
import { AnalyticsToolbar } from '../analytics/AnalyticsToolbar'
import { RagBadge, useRagStatuses } from '../rag/RagStatus'
import { AnalyticsBadge, useAnalyticsStatuses } from '../analytics/AnalyticsStatus'
import { PreparationPanel, type PreparationView } from './PreparationPanel'
import type { SelectedFileActions, PreparationBatch } from './IndexSelectedButton'
import { fileChatSelection, fileIndexAction } from './file-chat-actions'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { activeSession, useAgentSessions } from '../navigation/agent-sessions'
import { TaskScheduler } from '../general-agent/TaskScheduler'
import { useWorkspaceRuns } from '../chat/useWorkspaceRuns'
import '../navigation/navigation.css'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, MouseEvent } from 'react'
import type { FolderRoot, FolderListing, HomeApi, RecentPage } from '../../../shared/home-api'
import type { TabSummary } from '../../../shared/tabs-api'
import type { ExplorerLayout, ExplorerLocations } from '../../../shared/explorer-layout'
import { useI18n } from '../locale'
import {
  parseSettingsTarget,
  type SettingsSection,
  type SettingsTarget,
  type SettingsCloseRequest,
  type SettingsWindowState,
} from '../../../shared/settings-window-api'
import { WorkspaceChat } from '../WorkspaceChat'
import { generalAgentLabels } from '../general-agent/labels'
import { computerLabels } from '../general-agent/computer-labels'
import { creatorLabels } from '../general-agent/creator-labels'
import { COMPUTER_SPECIALIST_ID } from '../../../shared/computer-specialist'
import { SourceManagementPanel } from '../SourceStatus'
import { chatUxLabels } from '../i18n/strings-chat-ux'
import { requestSourceManagement, sourceManagementPaths } from '../source-management-events'
import { FilePreview } from '../FilePreview'
import { collectFolderFiles, folderChecks } from './folder-selection'
import { DirectoryTree } from './Tree'
import { DirectoryPreparation } from './DirectoryPreparation'
import { FileList } from './FileList'
import { FolderGlyph, Icon, NawaBrandLogo } from './Icons'
import { Dialog, Menu, Splitter, useEditorSlot } from './Controls'
import type { MenuAction } from './Controls'
import { useDirectories } from './useDirectories'
import { explorerText } from './strings'
import {
  basename,
  breadcrumbs,
  DEFAULT_PREFERENCES,
  isWithin,
  LAST_LOCATION_KEY,
  locationKey,
  parentPath,
  pathKey,
  parsePreferences,
  PREFERENCES_KEY,
  rootFor,
  samePath,
  selectRange,
  sortItems,
  sizeLabel,
  validName,
  visit,
} from './model'
import type { Item, Location, Navigation, Preferences, SortKey } from './model'
import './explorer.css'
import '../navigation/unified-shell.css'

declare global {
  interface Window {
    aiOffice: HomeApi
    nawaExplorer?: {
      setWindowZoom?: (percent: number) => void
      setLayout: (layout: ExplorerLayout) => void
      locations?: () => Promise<ExplorerLocations>
      listFolder?: (path: string) => Promise<FolderListing>
    }
  }
}
interface Props {
  nativeTabs?: TabSummary[]
  editorTab?: TabSummary
}
type DialogState =
  | { kind: 'newFolder'; parent: string }
  | { kind: 'rename'; item: Item }
  | { kind: 'delete'; items: Item[] }
  | { kind: 'remove'; root: FolderRoot }
  | { kind: 'conflicts'; paths: string[]; destination: string }
const GeneralAgentChat = lazy(() =>
  import('../general-agent/GeneralAgentChat').then(({ GeneralAgentChat }) => ({
    default: GeneralAgentChat,
  })),
)
const PAGE_SIZE = 200
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

type PageView = 'home' | 'agents' | 'files' | 'agent' | 'scheduler' | 'settings'
type WorkspaceView = {
  history: Navigation
  selectionChat: boolean
  selections: Map<string, Set<string>>
  search: string
  conversations: Map<string | null, string>
}

function workspaceView(folder: string | null = null): WorkspaceView {
  return {
    history: {
      entries: [folder ? { kind: 'folder', path: folder } : { kind: 'recent' }],
      index: 0,
    },
    selectionChat: false,
    selections: new Map(),
    search: '',
    conversations: new Map(),
  }
}

type PageTab = {
  id: string
  page: PageView
  chatId?: string
  specialist?: { id: string; name: string }
  workspace?: WorkspaceView
}

export function ExplorerHome({ editorTab, nativeTabs = [] }: Props) {
  const { lang, dateLocale, t: homeText } = useI18n()
  const { s, dir } = useSidebarText()
  const [basePage, setBasePage] = useState<PageView>(() =>
    initialChatMode() === 'agent' ? 'agent' : 'home',
  )
  const [pageTabs, setPageTabs] = useState<PageTab[]>([])
  const [baseHidden, setBaseHidden] = useState(false)
  const documents = nativeTabs.filter((tab) => tab.kind !== 'home')
  const [pageId, setPageId] = useState<string>()
  const selectedPage = pageTabs.find((tab) => tab.id === pageId)
  const destination = selectedPage?.page ?? basePage
  const setPageView = useCallback((page: PageView) => {
    setBaseHidden(false)
    setPageId(undefined)
    setBasePage(page)
  }, [])
  // A native editor covers the workspace without changing its destination.
  const editorActive = !!editorTab && editorTab.kind !== 'home'
  const pageView = editorActive ? 'editor' : destination
  const { side: chatSide } = useAiPanelPrefs()
  const [navigationCollapsed, setNavigationCollapsed] = useState(() => {
    try {
      return localStorage.getItem('nawa.explorer.collapsed.v1') === 'true'
    } catch {
      return false
    }
  })
  const [compactNavigationExpanded, setCompactNavigationExpanded] = useState(false)
  const [chatOpen, setChatOpen] = useState(() => {
    try {
      return localStorage.getItem('nawa.explorer.chat-open.v1') !== 'false'
    } catch {
      return true
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('nawa.explorer.chat-open.v1', String(chatOpen))
    } catch {
      /* Optional display preference. */
    }
  }, [chatOpen])
  const [settingsTarget, setSettingsTarget] = useState<SettingsTarget | null>(null)
  const [settingsVisited, setSettingsVisited] = useState(false)
  const [schedulerVisited, setSchedulerVisited] = useState(false)
  const [historyTrigger, setHistoryTrigger] = useState<'sidebar' | 'files' | 'chat' | null>(null)
  useEffect(() => setHistoryTrigger(null), [editorTab?.id])
  const previousSettings = useRef<{ page: PageView; tabId?: string }>({ page: 'home' })
  const visitPage = useCallback(
    (page: PageView) => {
      setPageView(page)
      setHistoryTrigger(null)
      if (editorActive) void window.aiOfficeTabs.activate('home').catch(console.error)
    },
    [editorActive, setPageView],
  )
  const settingsCloseRef = useRef<() => void>(null)
  const pendingSettingsClose = useRef<SettingsCloseRequest | null>(null)
  const settingsState = useRef<SettingsWindowState>({
    busy: false,
    dirty: false,
    section: 'general',
  })
  const closingWindow = useRef(false)
  const publishSettingsState = useCallback((state: SettingsWindowState) => {
    settingsState.current = state
    void window.nawaSettingsWindow?.updateState(state).catch(console.error)
  }, [])
  const cancelSettingsClose = useCallback(() => {
    const pending = pendingSettingsClose.current
    pendingSettingsClose.current = null
    if (pending) void window.nawaSettingsWindow?.cancelClose(pending.id).catch(console.error)
  }, [])
  const openSettings = useCallback(
    (section?: SettingsSection | SettingsTarget) => {
      if (basePage !== 'settings' && destination !== 'settings')
        previousSettings.current = { page: destination, tabId: editorTab?.id }
      setSettingsTarget(typeof section === 'string' ? { section } : (section ?? null))
      setSettingsVisited(true)
      if (
        basePage !== 'settings' &&
        (selectedPage || pageTabs.some((tab) => tab.page === 'settings'))
      ) {
        const tab: PageTab = { id: 'page:settings', page: 'settings' }
        setPageTabs((tabs) => (tabs.some((item) => item.id === tab.id) ? tabs : [...tabs, tab]))
        setPageId(tab.id)
        setHistoryTrigger(null)
        if (editorActive) void window.aiOfficeTabs.activate('home').catch(console.error)
        return
      }
      visitPage('settings')
    },
    [basePage, destination, editorTab, visitPage, selectedPage, pageTabs, editorActive],
  )
  const closeSettings = () => {
    const pending = pendingSettingsClose.current
    pendingSettingsClose.current = null
    publishSettingsState({ ...settingsState.current, busy: false, dirty: false })
    setSettingsVisited(false)
    setPageTabs((tabs) => tabs.filter((tab) => tab.page !== 'settings'))
    const previous = previousSettings.current
    if (selectedPage?.page === 'settings') {
      selectNeighbor(selectedPage)
    } else if (basePage === 'settings') {
      setBasePage(previous.page)
      if (!selectedPage && !editorActive && previous.tabId && !pending)
        void window.aiOfficeTabs.activate(previous.tabId).catch(console.error)
    }
    if (pending && window.nawaSettingsWindow) {
      closingWindow.current = true
      void window.nawaSettingsWindow
        .close(pending.id)
        .catch(console.error)
        .finally(() => {
          closingWindow.current = false
        })
    }
  }
  useEffect(
    () =>
      window.nawaSettingsWindow?.onCloseRequested((request) => {
        pendingSettingsClose.current = request
        openSettings()
        settingsCloseRef.current?.()
      }),
    [openSettings],
  )
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (closingWindow.current || (!settingsState.current.busy && !settingsState.current.dirty))
        return
      event.preventDefault()
      event.returnValue = ''
      openSettings()
      settingsCloseRef.current?.()
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [openSettings])
  const [prefs, setPrefs] = useState<Preferences>(() => {
    try {
      return parsePreferences(localStorage.getItem(PREFERENCES_KEY))
    } catch {
      return { ...DEFAULT_PREFERENCES }
    }
  })
  const [baseWorkspace, setBaseWorkspace] = useState(() => workspaceView())
  const workspace = selectedPage?.workspace ?? baseWorkspace
  const workspaceTabId = selectedPage?.workspace ? selectedPage.id : undefined
  const { history: workspaceHistory, search: workspaceSearch } = workspace
  const workspaceLocation = workspaceHistory.entries[workspaceHistory.index]
  const selectionKey = locationKey(workspaceLocation)
  const workspaceSelected = workspace.selections.get(selectionKey) ?? new Set<string>()
  const updateWorkspace = useCallback(
    (change: (view: WorkspaceView) => WorkspaceView) => {
      if (!workspaceTabId) return setBaseWorkspace(change)
      setPageTabs((tabs) =>
        tabs.map((tab) =>
          tab.id === workspaceTabId && tab.workspace
            ? { ...tab, workspace: change(tab.workspace) }
            : tab,
        ),
      )
    },
    [workspaceTabId],
  )
  const setWorkspaceSearch = useCallback(
    (search: string) => {
      updateWorkspace((view) => ({ ...view, search }))
    },
    [updateWorkspace],
  )
  const setWorkspaceSelected = useCallback(
    (value: Set<string> | ((previous: Set<string>) => Set<string>)) => {
      updateWorkspace((view) => {
        // A single action can navigate and then attach files to the destination.
        const key = locationKey(view.history.entries[view.history.index])
        const selections = new Map(view.selections)
        const next = typeof value === 'function' ? value(selections.get(key) ?? new Set()) : value
        if (next.size) selections.set(key, next)
        else selections.delete(key)
        return { ...view, selections }
      })
    },
    [updateWorkspace],
  )
  const setHistory = useCallback(
    (change: (history: Navigation) => Navigation) => {
      updateWorkspace((view) => ({ ...view, history: change(view.history), selectionChat: false }))
    },
    [updateWorkspace],
  )
  const [agentSearch, setAgentSearch] = useState('')
  const [agentBrowserHidden, setAgentBrowserHidden] = useState(false)
  const [agentNavigation, setAgentNavigation] = useState<Navigation | null>(null)
  const [agentSelected, setAgentSelected] = useState(new Set<string>())
  const [agentSelectionOwner, setAgentSelectionOwner] = useState<string>()
  const [agentDirectoryPaths, setAgentDirectoryPaths] = useState<readonly string[]>([])
  const agentBrowser =
    pageView === 'agent' &&
    !!agentNavigation &&
    !agentBrowserHidden &&
    (!selectedPage?.chatId || selectedPage.chatId === agentSelectionOwner)
  const search = agentBrowser ? agentSearch : workspaceSearch
  const setSearch = agentBrowser ? setAgentSearch : setWorkspaceSearch
  const [detailsVisible, setDetailsVisible] = useState(false)
  const toggleDetails = () => setDetailsVisible((value) => !value)
  const [addressEditing, setAddressEditing] = useState(false)
  const [address, setAddress] = useState('')
  const [chatMode, setChatMode] = useState<ChatMode>(initialChatMode)
  const [agentOpened, setAgentOpened] = useState(chatMode === 'agent')
  const [agentRequest, setAgentRequest] = useState<{ key: number; id: string | null }>()
  const [workspaceRequest, setWorkspaceRequest] = useState<{ key: number; id: string | null }>()
  const [currentAgentId, setCurrentAgentId] = useState<string | null>(null)
  const [activeAgent, setActiveAgent] = useState<AgentHistoryScope>({ kind: 'general' })
  const trackAgent = useCallback((id: string | null, agent: AgentHistoryScope) => {
    setCurrentAgentId(id)
    setActiveAgent(agent)
  }, [])
  const [sessions, setSessions] = useAgentSessions(agentOpened)
  const [agentFocusRequest, setAgentFocusRequest] = useState(0)
  const historyButtonRef = useRef<HTMLButtonElement>(null)
  const fileHistoryButton = useRef<HTMLButtonElement>(null)
  const chatHistoryButton = useRef<HTMLButtonElement>(null)
  const run = activeSession(sessions)
  const workspaceRuns = useWorkspaceRuns()
  const workspaceRun = [...workspaceRuns].sort((a, b) => {
    const priority = { waiting: 0, 'save-failed': 1, saving: 2, running: 3 }
    return priority[a.status] - priority[b.status] || b.updatedAt - a.updatedAt
  })[0]
  const workspaceAttention =
    workspaceRun &&
    (!run || workspaceRun.status === 'waiting' || workspaceRun.status === 'save-failed')
  const activity = workspaceAttention ? { runState: workspaceRun.status } : run
  const agentLabels = generalAgentLabels(lang)
  useEffect(() => rememberChatMode(chatMode), [chatMode])
  useEffect(() => {
    try {
      localStorage.setItem('nawa.explorer.collapsed.v1', String(navigationCollapsed))
    } catch {
      /* Optional layout preference. */
    }
  }, [navigationCollapsed])
  const t = explorerText(lang)
  const activityLabel = activity
    ? activity.runState === 'save-failed'
      ? s('Save needs attention')
      : activity.runState === 'saving'
        ? s('Saving conversation')
        : t(activity.runState === 'waiting' ? 'awaitingReview' : 'taskRunning')
    : ''
  const [roots, setRoots] = useState<FolderRoot[]>([])
  const [localLocations, setLocalLocations] = useState<ExplorerLocations>({
    drives: [],
    folders: [],
  })
  useEffect(() => {
    let alive = true
    void window.nawaExplorer
      ?.locations?.()
      .then((locations) => {
        if (alive) setLocalLocations(locations)
      })
      .catch(console.error)
    return () => {
      alive = false
    }
  }, [])
  const registeredRoots = useRef<FolderRoot[]>([])
  const [rootsLoading, setRootsLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const selected = agentBrowser ? agentSelected : workspaceSelected
  const setSelected = agentBrowser ? setAgentSelected : setWorkspaceSelected
  // Later checkbox choices take precedence over an in-flight recursive selection.
  // Each request tracks the paths explicitly changed while its listing was loading.
  const pendingFolders = useRef(new Map<string, Set<string>>())
  const [selectingFolders, setSelectingFolders] = useState(() => new Set<string>())
  useEffect(() => {
    const pending = pendingFolders.current
    return () => pending.clear()
  }, [])
  const cancelFolderSelection = useCallback(() => {
    if (!pendingFolders.current.size) return
    pendingFolders.current.clear()
    setSelectingFolders(new Set())
  }, [])
  const clearSelection = useCallback(() => {
    cancelFolderSelection()
    setSelected(new Set())
    anchor.current = null
  }, [cancelFolderSelection, setSelected])
  // Never let a recursive selection finish in a different folder or tab.
  useLayoutEffect(
    () => cancelFolderSelection(),
    [selectionKey, workspaceTabId, agentBrowser, cancelFolderSelection, destination],
  )
  // Highlighted rows drive file commands only.
  const [highlighted, setHighlighted] = useState(new Set<string>())
  const rowAnchor = useRef<string | null>(null)
  const resetRows = useCallback(() => {
    setHighlighted(new Set())
    rowAnchor.current = null
  }, [])
  const forgetSources = (paths: string[]) => {
    cancelFolderSelection()
    setSelected(
      (old) => new Set([...old].filter((file) => !paths.some((path) => isWithin(file, path)))),
    )
  }
  const knownTreeItems = useRef(new Map<string, Item>())
  const showAgentWorkspace = useCallback(
    (
      owner: string,
      path: string | null,
      files: readonly string[],
      directories: readonly string[],
    ) => {
      cancelFolderSelection()
      resetRows()
      setAgentSearch('')
      setAgentBrowserHidden(false)
      setAgentSelectionOwner(owner)
      setAgentDirectoryPaths(directories)
      setAgentNavigation(path ? { entries: [{ kind: 'folder', path }], index: 0 } : null)
      setAgentSelected(new Set([...files, ...directories]))
    },
    [cancelFolderSelection, resetRows],
  )
  const [starredGroup, setStarredGroup] = useState<string | null>(null)
  const [groupPaths, setGroupPaths] = useState<string[] | null>(null)
  const anchor = useRef<string | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState<{
    x: number
    y: number
    actions: MenuAction[]
    anchor?: HTMLElement
    items?: Item[]
    isRoot?: boolean
    newTab?: boolean
    newChat?: boolean
    specialists?: { id: string; name: string }[]
    loadFailed?: boolean
  } | null>(null)
  const fileActionsRef = useRef<SelectedFileActions>(null)
  const [exportTarget, setExportTarget] = useState<HTMLDivElement | null>(null)
  const [indexTarget, setIndexTarget] = useState<HTMLDivElement | null>(null)
  const [indexBusy, setIndexBusy] = useState(false)
  const [batch, setBatch] = useState<PreparationBatch>()
  const [prep, setPrep] = useState<{ view: PreparationView; folder: string; files: Item[] }>()
  const [fileOverlayOpen, setFileOverlayOpen] = useState(false)
  const [fileDetails, setFileDetails] = useState<Item[] | null>(null)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [name, setName] = useState('')
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [fileTools, setFileTools] = useState<'search' | 'tables' | 'sources' | null>(null)
  const [managedSources, setManagedSources] = useState<string[]>([])
  useEffect(
    () =>
      window.aiOffice.onOpenSettings?.((target) => {
        const validated = parseSettingsTarget(target)
        if (validated) openSettings(validated)
      }),
    [openSettings],
  )
  const [cutItems, setCutItems] = useState<Item[]>([])
  const [clipboardMode, setClipboardMode] = useState<'copy' | 'cut'>('cut')
  const [page, setPage] = useState<RecentPage>({ entries: [], total: 0, totalAll: 0 })
  const [pageLoading, setPageLoading] = useState(false)
  const [pageError, setPageError] = useState<string | null>(null)
  const pageSequence = useRef(0),
    rootSequence = useRef(0)
  const restored = useRef(false)
  const { get: directory, load: loadDirectory, invalidate } = useDirectories()
  const center = useRef<HTMLElement>(null)
  const explorer = useRef<HTMLDivElement>(null)
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth)
  const showFiles = pageView === 'files' || agentBrowser
  const history = agentBrowser ? agentNavigation : workspaceHistory
  const location = history.entries[history.index]
  const folder = location.kind === 'folder' ? location.path : null
  // Navigation is the only source of the workspace folder. Recent and Starred
  // may open a selection chat explicitly, but never inherit the last folder.
  const effectiveChatFolder =
    destination === 'files' &&
    workspaceLocation.kind === 'folder' &&
    rootFor(workspaceLocation.path, roots)
      ? workspaceLocation.path
      : null
  const workspaceChatActive =
    destination === 'files' && (!!effectiveChatFolder || workspace.selectionChat)
  const baseLocation = baseWorkspace.history.entries[baseWorkspace.history.index]
  const workspaceTabs = {
    home: { label: t('home'), icon: 'Home' },
    files: {
      label: baseLocation.kind === 'folder' ? basename(baseLocation.path) : t('workspace'),
      icon: 'Folder',
    },
    agent: { label: t('chat'), icon: 'Chat' },
    agents: { label: t('agents'), icon: 'Sparkle' },
    scheduler: { label: t('automations'), icon: 'Calendar' },
    settings: { label: t('settings'), icon: 'Settings' },
  } as const
  const browsingRoots = [...roots, ...localLocations.folders, ...localLocations.drives]
  const currentRootPath = folder ? rootFor(folder, browsingRoots) : undefined
  useEffect(() => {
    if (!showFiles || editorTab) return
    const keyboard = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      if (
        ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') ||
        (event.altKey && event.key.toLowerCase() === 'd')
      ) {
        event.preventDefault()
        setAddress(folder ?? '')
        setAddressEditing(true)
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  }, [folder, showFiles, editorTab])
  const currentFolderRoot = browsingRoots.find((root) => samePath(root.path, currentRootPath || ''))
  const state = folder ? directory(folder) : undefined
  const showHome = pageView === 'home'
  const compactShell = windowWidth <= 1000
  const historyVisible = historyTrigger !== null
  const chatScope = pageView === 'agent' ? 'agent' : 'workspace'
  const historyScope =
    historyTrigger === 'chat' ? chatScope : historyTrigger === 'files' ? 'workspace' : 'all'
  const agentName =
    activeAgent.kind === 'computer'
      ? computerLabels[lang].specialist
      : activeAgent.kind === 'specialist'
        ? activeAgent.name
        : agentLabels.agent
  const workspaceHistoryTitle = `${agentLabels.workspaceAgent} · ${s('Conversation history')}`
  const chatHistoryTitle =
    chatScope === 'workspace'
      ? workspaceHistoryTitle
      : `${agentName} · ${s('Conversation history')}`
  const historyTitle = historyScope === 'all' ? t('conversations') : chatHistoryTitle
  const historyAnchor =
    historyTrigger === 'sidebar'
      ? historyButtonRef
      : historyTrigger === 'files'
        ? fileHistoryButton
        : chatHistoryButton
  const navigationIsCollapsed = compactShell ? !compactNavigationExpanded : navigationCollapsed
  const navigationLabel = navigationIsCollapsed ? t('expandNavigation') : t('collapseNavigation')
  const sidebarLogo = (
    <span className="ex-sidebar-logo" data-testid="shell-window-brand" role="img" aria-label="Nawa">
      <NawaBrandLogo collapsed={navigationIsCollapsed} />
    </span>
  )
  const workspaceChatVisible = pageView === 'files' && workspaceChatActive && chatOpen
  const inspectorVisible = pageView === 'agent' || workspaceChatVisible
  const splitChat = showFiles && inspectorVisible
  const navigationWidth = navigationIsCollapsed
    ? 52
    : Math.min(prefs.navigationWidth, compactShell ? 200 : 360)
  const maxChatWidth = Math.max(280, windowWidth - navigationWidth - 284)
  const chatWidth = Math.min(prefs.inspectorWidth, maxChatWidth)
  const title = folder ? basename(folder) : t(location.kind)
  const suspended =
    !editorActive ||
    !!menu ||
    !!dialog ||
    !!groupPaths ||
    !!fileTools ||
    !!fileDetails ||
    !!prep ||
    fileOverlayOpen ||
    historyVisible
  const statusFiles = (fileDetails ?? menu?.items ?? [])
    .filter(
      (item) =>
        item.kind === 'file' &&
        roots.some((root) => (root.readable ?? root.usable) && isWithin(item.path, root.path)),
    )
    .slice(0, 256)
  const searchStatus = useRagStatuses(statusFiles)
  const tableStatus = useAnalyticsStatuses(statusFiles)
  useEditorSlot(center, suspended)
  const notify = useCallback((text: string, error = false) => setNotice({ text, error }), [])
  const failure = useCallback((error: unknown) => notify(errorText(error), true), [notify])
  const act = useCallback(
    async (operation: () => Promise<unknown>) => {
      try {
        await operation()
      } catch (error) {
        failure(error)
      }
    },
    [failure],
  )
  const closeMenu = useCallback(() => setMenu(null), [])
  useEffect(() => {
    if ((!menu?.newTab && !menu?.newChat) || !window.nawaGeneralAgent?.specialists) return
    let live = true
    void window.nawaGeneralAgent.specialists().then(
      (rows) => {
        const specialists = rows.map(({ id, name }) => ({ id, name }))
        if (live) setMenu((current) => current && { ...current, specialists })
      },
      () => {
        if (live) setMenu((current) => current && { ...current, loadFailed: true })
      },
    )
    return () => {
      live = false
    }
  }, [menu?.newTab, menu?.newChat])
  const changePrefs = (patch: Partial<Preferences>) => setPrefs((p) => ({ ...p, ...patch }))
  const withChat = (view: WorkspaceView) => {
    const current = view.history.entries[view.history.index]
    return { ...view, selectionChat: current.kind !== 'folder' || !rootFor(current.path, roots) }
  }
  const showAssistant = () => {
    updateWorkspace(withChat)
    setChatMode('workspace')
    setChatOpen(true)
    if (pageView !== 'files') visitPage('files')
  }
  const closeAssistant = () => setChatOpen(false)
  const openScheduler = () => {
    setSchedulerVisited(true)
    visitPage('scheduler')
  }
  const handleHistoryOpenChange = useCallback(
    (open: boolean) => setHistoryTrigger(open ? 'chat' : null),
    [],
  )
  const baseChat = useRef<string | null>(null)
  const openAgent = (id?: string | null) => {
    if (id === undefined && selectedPage) id = baseChat.current
    if (id !== undefined) setAgentRequest((prev) => ({ key: (prev?.key ?? 0) + 1, id }))
    setChatMode('agent')
    setAgentOpened(true)
    visitPage('agent')
  }
  const enterAgent = (id?: string | null) => {
    setAgentFocusRequest((value) => value + 1)
    openAgent(id)
  }
  const activatePage = (tab?: PageTab, reveal = true) => {
    if (!selectedPage && basePage === 'agent') baseChat.current = currentAgentId
    const page = tab?.page ?? basePage
    if (page === 'agent') {
      const id = tab?.chatId ?? baseChat.current
      if (id !== currentAgentId || id !== agentRequest?.id)
        setAgentRequest((prev) => ({ key: (prev?.key ?? 0) + 1, id }))
      setChatMode('agent')
      setAgentOpened(true)
    } else if (page === 'files') {
      setChatMode('workspace')
      if (tab?.workspace) setChatOpen(true)
    } else if (page === 'scheduler') setSchedulerVisited(true)
    else if (page === 'settings') setSettingsVisited(true)
    setHistoryTrigger(null)
    setPageId(tab?.id)
    if (reveal && editorActive) void window.aiOfficeTabs.activate('home').catch(failure)
  }
  const addPage = (page: PageView) => {
    const id = `page:${page}`
    const tab = { id, page }
    if (page === 'settings' && !baseHidden && basePage === 'settings') return activatePage()
    setPageTabs((tabs) => (tabs.some((item) => item.id === id) ? tabs : [...tabs, tab]))
    activatePage(tab)
  }
  const addAgent = (specialist?: PageTab['specialist']) =>
    void act(async () => {
      const api = window.nawaGeneralAgent
      const chat = specialist ? await api.startSpecialist(specialist.id) : await api.create()
      const tab: PageTab = { id: `chat:${chat.id}`, page: 'agent', chatId: chat.id, specialist }
      setPageTabs((tabs) => [...tabs, tab])
      activatePage(tab)
    })
  const pageLabel = (tab: PageTab) => {
    if (tab.workspace) {
      const location = tab.workspace.history.entries[tab.workspace.history.index]
      return location.kind === 'folder' ? basename(location.path) : t(location.kind)
    }
    if (tab.specialist?.id === COMPUTER_SPECIALIST_ID) return computerLabels[lang].specialist
    if (tab.page === 'agent') return tab.specialist?.name ?? agentLabels.agent
    return workspaceTabs[tab.page].label
  }
  const openTabs = [
    ...(!baseHidden
      ? [{ id: 'home', label: workspaceTabs[basePage].label, activate: () => activatePage() }]
      : []),
    ...pageTabs.map((tab) => ({
      id: tab.id,
      label: pageLabel(tab),
      activate: () => activatePage(tab),
    })),
    ...documents.map((tab) => ({
      id: tab.id,
      label: tab.title,
      activate: () => void window.aiOfficeTabs.activate(tab.id).catch(failure),
    })),
  ]
  const tabIndex = openTabs.findIndex((tab) => tab.id === (pageId ?? 'home'))
  const selectNeighbor = (tab?: PageTab) => {
    setHistoryTrigger(null)
    // Keep a valid page underneath the editor, including when the last page closes.
    const index = tab ? pageTabs.indexOf(tab) : -1
    const next = pageTabs[index + 1]
    const previous = pageTabs[index - 1]
    if (next || previous || (!baseHidden && tab)) activatePage(next ?? previous, false)
    else setPageId(undefined)
    if (!editorActive && !next && documents.length) {
      void window.aiOfficeTabs.activate(documents[0].id).catch(failure)
    }
  }
  const closeBase = () => {
    if (basePage === 'settings') {
      if (settingsState.current.dirty || settingsState.current.busy) activatePage()
      return settingsCloseRef.current?.()
    }
    if (!selectedPage) selectNeighbor()
    if (basePage === 'files') setBaseWorkspace(workspaceView())
    setBasePage('home')
    setBaseHidden(true)
  }
  const closePage = (tab: PageTab) => {
    if (tab.page === 'settings') {
      if (settingsState.current.dirty || settingsState.current.busy) activatePage(tab)
      return settingsCloseRef.current?.()
    }
    if (tab.id === pageId) selectNeighbor(tab)
    setPageTabs((tabs) => tabs.filter((item) => item.id !== tab.id))
  }
  const replaceChat = (id: string) => {
    setPageTabs((tabs) => tabs.map((tab) => (tab.id === pageId ? { ...tab, chatId: id } : tab)))
  }
  const openHistoryChat = (id: string) => {
    const existing = pageTabs.find((tab) => tab.chatId === id)
    if (existing) return activatePage(existing)
    if (historyScope === 'agent' && selectedPage?.page === 'agent') {
      replaceChat(id)
      setAgentRequest((prev) => ({ key: (prev?.key ?? 0) + 1, id }))
      setHistoryTrigger(null)
    } else enterAgent(id)
  }
  const enterWorkspace = (id: string) => {
    setBaseWorkspace(withChat)
    setHistoryTrigger(null)
    setWorkspaceRequest((previous) => ({ key: (previous?.key ?? 0) + 1, id }))
    setChatMode('workspace')
    setPageView('files')
    setChatOpen(true)
    void window.aiOfficeTabs.activate('home').catch(failure)
  }
  const openActivity = () =>
    workspaceAttention ? enterWorkspace(workspaceRun.id) : enterAgent(run?.id)
  const loadRoots = useCallback(async () => {
    const current = ++rootSequence.current
    setRootsLoading(true)
    try {
      const result = await window.aiOffice.workspaceRoots()
      if (current !== rootSequence.current) return result
      const previousRoots = registeredRoots.current
      registeredRoots.current = result
      const retainSources = (current: Set<string>) => {
        // An external Recent/Starred source remains a deliberate choice. Only revoke
        // selections whose registered folder was removed, including by another window.
        const paths = [...current].filter(
          (path) => !rootFor(path, previousRoots) || !!rootFor(path, result),
        )
        return paths.length === current.size ? current : new Set(paths)
      }
      const retainWorkspace = (view: WorkspaceView) => ({
        ...view,
        selections: new Map(
          [...view.selections].map(([key, paths]) => [key, retainSources(paths)] as const),
        ),
      })
      setBaseWorkspace(retainWorkspace)
      setPageTabs((tabs) =>
        tabs.map((tab) =>
          tab.workspace ? { ...tab, workspace: retainWorkspace(tab.workspace) } : tab,
        ),
      )
      setAgentSelected(retainSources)
      setRoots(result)
      if (!restored.current) {
        restored.current = true
        try {
          localStorage.removeItem('nawa.shell.chat-folder.v1')
          const saved: unknown = JSON.parse(localStorage.getItem(LAST_LOCATION_KEY) || 'null')
          if (
            saved &&
            typeof saved === 'object' &&
            'kind' in saved &&
            saved.kind === 'folder' &&
            'path' in saved &&
            typeof saved.path === 'string' &&
            rootFor(saved.path, result)
          ) {
            const path = saved.path
            setBasePage((current) => (current === 'home' ? 'files' : current))
            setBaseWorkspace((view) => ({
              ...view,
              history: {
                entries: [{ kind: 'recent' }, { kind: 'folder', path }],
                index: 1,
              },
            }))
          }
        } catch {
          /* Ignore invalid or inaccessible preferences. */
        }
      }
      return result
    } catch (error) {
      if (current === rootSequence.current) failure(error)
      return []
    } finally {
      if (current === rootSequence.current) setRootsLoading(false)
    }
  }, [failure])
  useEffect(() => {
    void loadRoots()
    const off = window.aiOffice.onWorkspaceRootsChanged(() => {
      void loadRoots()
    })
    const sequence = rootSequence
    return () => {
      sequence.current++
      off()
    }
  }, [loadRoots])
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = window.aiOffice.onFolderChanged(() => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        invalidate()
        setRevision((n) => n + 1)
      }, 150)
    })
    return () => {
      clearTimeout(timer)
      off()
    }
  }, [invalidate])
  useEffect(() => {
    const resize = () => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  useEffect(() => {
    try {
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify(prefs))
    } catch {
      /* Storage is optional. */
    }
  }, [prefs])
  useEffect(() => {
    if (rootsLoading) return
    try {
      localStorage.setItem(LAST_LOCATION_KEY, JSON.stringify(workspaceLocation))
    } catch {
      /* Storage is optional. */
    }
  }, [workspaceLocation, rootsLoading])
  useEffect(() => {
    if (folder && (currentFolderRoot?.readable ?? currentFolderRoot?.usable)) {
      void loadDirectory(folder)
    }
  }, [folder, currentFolderRoot, loadDirectory, revision])
  useEffect(() => {
    if (location.kind === 'folder' || location.kind === 'computer') {
      pageSequence.current++
      setPageLoading(false)
      setPageError(null)
      return
    }
    const sequence = ++pageSequence.current
    setPage({ entries: [], total: 0, totalAll: 0 })
    setPageLoading(true)
    setPageError(null)
    const get = location.kind === 'starred' ? window.aiOffice.starred : window.aiOffice.recents
    void get({
      offset: 0,
      limit: location.kind === 'home' ? 12 : PAGE_SIZE,
      group: location.kind === 'starred' ? (starredGroup ?? undefined) : undefined,
    })
      .then((result) => {
        if (sequence === pageSequence.current) setPage(result)
      })
      .catch((error) => {
        if (sequence === pageSequence.current) setPageError(errorText(error))
      })
      .finally(() => {
        if (sequence === pageSequence.current) setPageLoading(false)
      })
    const requestSequence = pageSequence
    return () => {
      requestSequence.current++
    }
  }, [location.kind, revision, starredGroup])
  const navigate = useCallback(
    (
      next: Location,
      options?: {
        workspace?: boolean
        preserveFilter?: boolean
        clearSelection?: boolean
      },
    ) => {
      if (agentBrowser && !options?.workspace) {
        setAgentNavigation((old) => old && visit(old, next))
      } else {
        if (selectedPage?.page !== 'files') setPageView('files')
        setChatMode('workspace')
        void window.aiOfficeTabs.activate('home').catch(failure)
        setHistory((old) => visit(old, next))
        if (next.kind === 'folder') {
          setChatOpen(true)
        }
      }
      resetRows()
      if (options?.clearSelection) {
        if (options.workspace && agentBrowser) setWorkspaceSelected(new Set())
        else clearSelection()
      }
      anchor.current = null
      if (!options?.preserveFilter) {
        if (options?.workspace) setWorkspaceSearch('')
        else setSearch('')
      }
      setHistoryTrigger(null)
      setNotice(null)
    },
    [
      clearSelection,
      agentBrowser,
      setHistory,
      setSearch,
      setWorkspaceSearch,
      setWorkspaceSelected,
      failure,
      setChatMode,
      resetRows,
      setPageView,
      selectedPage,
    ],
  )
  const moveHistory = (delta: number) => {
    const next = history.index + delta
    if (next < 0 || next >= history.entries.length) return
    const target = history.entries[next]
    if (agentBrowser) {
      setAgentNavigation({ ...history, index: next })
    } else {
      if (target.kind === 'folder') {
        setChatMode('workspace')
        setChatOpen(true)
      }
      if (selectedPage?.page !== 'files') setPageView('files')
      setHistory((old) => ({ ...old, index: next }))
    }
    resetRows()
    anchor.current = null
    setSearch('')
    setHistoryTrigger(null)
    setNotice(null)
  }
  const refresh = () => {
    invalidate()
    setRevision((n) => n + 1)
    void loadRoots()
  }
  const openFile = useCallback(
    (path: string) => {
      void window.aiOffice.openPath(path).catch(failure)
    },
    [failure],
  )
  useEffect(() => {
    const located = (event: Event) => {
      const source = (event as CustomEvent<{ path: string; kind: 'file' | 'directory' }>).detail
      if (!source || typeof source.path !== 'string') return
      void loadRoots().then(() => {
        if (source.kind === 'file') openFile(source.path)
        else navigate({ kind: 'folder', path: source.path })
      })
    }
    window.addEventListener('nawa:source-located', located)
    const prepare = (event: Event) => {
      const source = (event as CustomEvent<{ path: string; mode: 'all' | 'analysis' }>).detail
      if (source && typeof source.path === 'string')
        void fileActionsRef.current
          ?.prepare(parentPath(source.path), [source.path], source.mode)
          .catch(failure)
    }
    const review = (event: Event) => {
      const source = (event as CustomEvent<{ path: string }>).detail
      if (!source || typeof source.path !== 'string') return
      navigate({ kind: 'folder', path: parentPath(source.path) })
      setFileTools('tables')
    }
    const manage = (event: Event) => {
      const paths = sourceManagementPaths((event as CustomEvent<unknown>).detail)
      if (!paths) return
      setManagedSources(paths)
      setFileTools('sources')
    }
    window.addEventListener('nawa:prepare-source', prepare)
    window.addEventListener('nawa:review-source', review)
    window.addEventListener('nawa:manage-sources', manage)
    return () => {
      window.removeEventListener('nawa:source-located', located)
      window.removeEventListener('nawa:prepare-source', prepare)
      window.removeEventListener('nawa:review-source', review)
      window.removeEventListener('nawa:manage-sources', manage)
    }
  }, [loadRoots, navigate, openFile, failure])
  const openItem = (item: Item) => {
    if (item.kind === 'folder') navigate({ kind: 'folder', path: item.path })
    else openFile(item.path)
  }
  const startWorkspaceChat = (path: string) => {
    navigate({ kind: 'folder', path }, { clearSelection: true, workspace: true })
    setWorkspaceRequest((previous) => ({ key: (previous?.key ?? 0) + 1, id: null }))
  }
  const pickRoot = async () => {
    const picked = await window.aiOffice.pickWorkspaceFolder(folder ?? undefined)
    if (!picked) return null
    await loadRoots()
    return picked.path
  }
  const addRoot = async (action: 'browse' | 'chat' | 'tab' = 'browse') => {
    if (busy) return
    setBusy(true)
    try {
      const path = await pickRoot()
      if (!path) return
      if (action === 'browse') return navigate({ kind: 'folder', path }, { workspace: true })
      if (action === 'chat') return startWorkspaceChat(path)
      const chat = await window.nawaHistory.create({ folder: path, folderName: basename(path) })
      const workspace = workspaceView(path)
      workspace.conversations.set(pathKey(path), chat.id)
      const tab: PageTab = { id: `workspace:${chat.id}`, page: 'files', workspace }
      setPageTabs((tabs) => [...tabs, tab])
      cancelFolderSelection()
      resetRows()
      activatePage(tab)
    } catch (error) {
      failure(error)
    } finally {
      setBusy(false)
    }
  }
  const allItems: Item[] =
    location.kind === 'computer'
      ? localLocations.drives.map((drive) => ({
          path: drive.path,
          name: drive.name,
          kind: 'folder' as const,
          ext: '',
          mtimeMs: 0,
          sizeBytes: 0,
        }))
      : folder
        ? [
            ...(state?.listing?.folders ?? []).map((item) => ({
              ...item,
              kind: 'folder' as const,
              ext: '',
              sizeBytes: 0,
            })),
            ...(state?.listing?.files ?? []).map((item) => ({ ...item, kind: 'file' as const })),
          ]
        : page.entries.map((item) => ({ ...item, kind: 'file' as const }))
  const items = sortItems(
    allItems.filter((item) =>
      item.name.toLocaleLowerCase(dateLocale).includes(search.trim().toLocaleLowerCase(dateLocale)),
    ),
    prefs.sort,
    prefs.descending,
    dateLocale,
  )
  // Checked sources belong to the current workspace location.
  const checks = folderChecks(roots, directory, selected)
  const toggleFolder = async (path: string) => {
    const pending = pendingFolders.current
    anchor.current = null
    const deselect = pending.has(path) || checks.checked.has(path)
    for (const [root, exceptions] of pending) {
      if (isWithin(root, path)) pending.delete(root)
      else if (isWithin(path, root)) exceptions.add(path)
    }
    if (deselect) {
      setSelectingFolders(new Set(pending.keys()))
      setSelected((old) => new Set([...old].filter((file) => !isWithin(file, path))))
      return
    }
    const exceptions = new Set<string>()
    pending.set(path, exceptions)
    setSelectingFolders(new Set(pending.keys()))
    const cancelled = () => pending.get(path) !== exceptions
    try {
      const result = await collectFolderFiles(path, loadDirectory, cancelled)
      if (!result || cancelled() || !rootFor(path, registeredRoots.current)) return
      if (result.incomplete) notify(t('unavailable'), true)
      for (const file of result.files) knownTreeItems.current.set(file.path, file)
      const include = result.files
        .map((file) => file.path)
        .filter((file) => {
          for (const exception of exceptions) if (isWithin(file, exception)) return false
          return true
        })
      setSelected((old) => new Set([...old, ...include]))
    } finally {
      if (!cancelled()) {
        pending.delete(path)
        setSelectingFolders(new Set(pending.keys()))
      }
    }
  }
  const currentItems = new Map(allItems.map((item) => [item.path, item]))
  const selectedItems = items.filter((item) => highlighted.has(item.path))
  const highlight = (
    path: string,
    options: { toggle?: boolean; range?: boolean; additive?: boolean },
  ) => {
    if (options.range) {
      setHighlighted((old) =>
        selectRange(
          items.map((item) => item.path),
          rowAnchor.current,
          path,
          old,
          !!options.additive,
        ),
      )
    } else {
      rowAnchor.current = path
      setHighlighted((old) => {
        if (!options.toggle) return new Set([path])
        const next = new Set(old)
        if (!next.delete(path)) next.add(path)
        return next
      })
    }
  }
  const attachments = [...selected].flatMap((path) => {
    const item = currentItems.get(path) ?? knownTreeItems.current.get(path)
    return item ? [item] : []
  })
  const sourceItems = selectedItems.length ? selectedItems : attachments
  const selectedFileScope = fileChatSelection(
    sourceItems,
    roots,
    folder && currentRootPath ? folder : null,
  ).folder
  const preparationFolder = sourceItems.some((item) => item.kind === 'file')
    ? selectedFileScope
    : folder
  const protectedItem = (item: Item) =>
    item.kind === 'folder' && roots.some((root) => isWithin(root.path, item.path))
  const selectedProtected = selectedItems.some(protectedItem)
  const cutPaths = new Set(clipboardMode === 'cut' ? cutItems.map((item) => item.path) : [])
  const choose = (
    path: string,
    options: { toggle?: boolean; range?: boolean; additive?: boolean },
  ) => {
    for (const item of items) knownTreeItems.current.set(item.path, item)
    if (options.toggle && knownTreeItems.current.get(path)?.kind === 'folder') {
      void toggleFolder(path)
      return
    }
    if (!options.toggle || options.range) cancelFolderSelection()
    else
      for (const [parent, exceptions] of pendingFolders.current) {
        if (isWithin(path, parent)) exceptions.add(path)
      }
    if (options.range)
      setSelected(
        (previous) =>
          new Set(
            [
              ...selectRange(
                items.map((item) => item.path),
                anchor.current,
                path,
                previous,
                !!options.additive,
              ),
            ].filter((entry) => knownTreeItems.current.get(entry)?.kind === 'file'),
          ),
      )
    else if (options.toggle) {
      setSelected((previous) => {
        const next = new Set(previous)
        if (next.has(path)) next.delete(path)
        else next.add(path)
        return next
      })
      anchor.current = path
    } else {
      setSelected(new Set([path]))
      anchor.current = path
    }
  }
  const selectAll = (toggle = false) => {
    cancelFolderSelection()
    for (const item of items) knownTreeItems.current.set(item.path, item)
    const files = items.filter((item) => item.kind === 'file')
    setSelected((old) =>
      toggle && files.length > 0 && files.every((item) => old.has(item.path))
        ? new Set([...old].filter((path) => !files.some((item) => item.path === path)))
        : new Set([...old, ...files.map((item) => item.path)]),
    )
  }
  const beginDialog = (next: DialogState) => {
    setDialog(next)
    setDialogError(null)
    setName(next.kind === 'rename' ? next.item.name : '')
  }
  const closeDialog = () => {
    if (!busy) setDialog(null)
  }
  const copyPaths = (paths: string[]) => {
    void navigator.clipboard
      .writeText(paths.join('\n'))
      .then(() => notify(t('copied')))
      .catch(() => notify(t('clipboardError'), true))
  }
  const requestRename = (list = selectedItems) => {
    if (list.length === 1 && !protectedItem(list[0])) beginDialog({ kind: 'rename', item: list[0] })
  }
  const requestDelete = (list = selectedItems) => {
    if (list.length && !list.some(protectedItem)) beginDialog({ kind: 'delete', items: list })
  }
  const beginCopy = (list: Item[]) => {
    if (list.length) {
      setClipboardMode('copy')
      setCutItems([...list])
      notify(t('copyHelp'))
    }
  }
  const beginCut = (list: Item[]) => {
    if (list.length && !list.some(protectedItem)) {
      setClipboardMode('cut')
      setCutItems([...list])
      notify(t('moveHelp'))
    }
  }
  const sort = (key: SortKey) =>
    changePrefs({ sort: key, descending: prefs.sort === key ? !prefs.descending : false })
  const moveFiles = async (paths: string[], destination: string, keepBoth = false) => {
    const result = await window.aiOffice.movePaths(
      paths,
      destination,
      keepBoth ? 'keepBoth' : 'ask',
    )
    const moved = new Set(result.moved.map((item) => item.from))
    if (moved.size) forgetSources([...moved])
    setCutItems((old) => old.filter((item) => !moved.has(item.path)))
    refresh()
    if (result.failed.length)
      notify(result.failed.map((item) => `${basename(item.path)}: ${item.error}`).join('\n'), true)
    else if (result.moved.length) notify(t('moved'))
    if (result.conflicts.length)
      beginDialog({ kind: 'conflicts', paths: result.conflicts, destination })
    else if (keepBoth) setDialog(null)
  }
  const paste = async () => {
    if (!folder || !cutItems.length || busy) return
    setBusy(true)
    try {
      if (clipboardMode === 'cut')
        await moveFiles(
          cutItems.map((item) => item.path),
          folder,
        )
      else {
        const result = await window.nawaDirectory.copyPaths(
          cutItems.map((item) => item.path),
          folder,
        )
        refresh()
        if (result.failed.length)
          notify(
            `${result.copied.length} copied. ` +
              result.failed.map((item) => `${basename(item.path)}: ${item.error}`).join('\n'),
            true,
          )
        else notify(`${result.copied.length} ${t('itemsCopied')}`)
        if (result.copied.length) setHighlighted(new Set(result.copied.map((item) => item.to)))
      }
    } catch (error) {
      failure(error)
    } finally {
      setBusy(false)
    }
  }
  const ask = (list: Item[]) => {
    setChatMode('workspace')
    if (!workspaceTabId) setPageView('files')
    if (agentBrowser && folder) navigate({ kind: 'folder', path: folder }, { workspace: true })
    if (!list.length) {
      showAssistant()
      return
    }
    if (list.length === 1 && !allItems.some((item) => samePath(item.path, list[0].path))) {
      const parent = parentPath(list[0].path)
      if (rootFor(parent, roots)) navigate({ kind: 'folder', path: parent })
      else navigate({ kind: 'recent' })
    }
    for (const item of list) knownTreeItems.current.set(item.path, item)
    cancelFolderSelection()
    setWorkspaceSelected(new Set(list.map((item) => item.path)))
    showAssistant()
  }
  const chatAction = (list: Item[]): MenuAction => ({
    id: 'chat-selection',
    label: t(
      list.every((item) => item.kind === 'file')
        ? list.length === 1
          ? 'chatWithFile'
          : 'chatWithFiles'
        : 'ask',
    ),
    icon: 'chat',
    action: () => ask(list),
  })
  const sourcePreparationActions = (list: Item[], includeAll = false): MenuAction[] => {
    const selection = fileChatSelection(list, roots, folder && currentRootPath ? folder : null)
    const indexing = fileIndexAction(selection.files, searchStatus.statuses)
    const prepareFiles = (mode: 'all' | 'analysis') => {
      if (!selection.folder) return
      // Capture the menu's file list, even when selection or navigation changes next.
      void fileActionsRef.current?.prepare(
        selection.folder,
        (mode === 'analysis' ? selection.tables : selection.files).map((item) => item.path),
        mode,
      )
    }
    if (!selection.files.length) return []
    return [
      ...(includeAll || indexing.searchable || selection.tables.length
        ? [
            {
              id: 'index-for-chat',
              label: t(indexing.label),
              hint: t('indexForChatHelp'),
              icon: indexing.label === 'refreshForChat' ? ('refresh' as const) : ('index' as const),
              disabled: !selection.folder || indexBusy,
              action: () => prepareFiles('all'),
            },
          ]
        : []),
      ...(selection.tables.length
        ? [
            {
              id: 'prepare-tables',
              label: t('prepareTables'),
              icon: 'table' as const,
              hint: t('prepareTablesHelp'),
              disabled: !selection.folder || indexBusy,
              action: () => prepareFiles('analysis'),
            },
          ]
        : []),
      {
        id: 'preparation-details',
        label: t('filePreparationDetails'),
        icon: 'info' as const,
        disabled: !selection.authorized,
        action: () => setFileDetails([...selection.files]),
      },
    ]
  }
  const fileActions = (list: Item[], isRoot = false): MenuAction[] => {
    const one = list.length === 1 ? list[0] : undefined,
      protectedSelection = isRoot || list.some(protectedItem)
    return [
      {
        label: t('open'),
        icon: one?.kind === 'folder' ? 'folder' : 'fileOpen',
        disabled: !one,
        shortcut: 'Enter',
        action: () => {
          if (one) openItem(one)
        },
      },
      chatAction(list),
      ...sourcePreparationActions(list),
      {
        id: 'cut',
        label: t('cut'),
        icon: 'cut',
        disabled: protectedSelection,
        shortcut: 'Ctrl+X',
        divider: true,
        action: () => beginCut(list),
      },
      {
        id: 'copy',
        label: t('copy'),
        icon: 'copy',
        shortcut: 'Ctrl+C',
        action: () => beginCopy(list),
      },
      {
        id: 'paste',
        label: t('paste'),
        icon: 'paste',
        shortcut: 'Ctrl+V',
        disabled: !folder || !cutItems.length || busy,
        action: () => {
          void paste()
        },
      },
      {
        label: t('copyPath'),
        icon: 'copy',
        shortcut: 'Ctrl+Shift+C',
        action: () => copyPaths(list.map((item) => item.path)),
      },
      {
        id: 'rename',
        label: t('rename'),
        icon: 'rename',
        shortcut: 'F2',
        disabled: !one || protectedSelection,
        action: () => requestRename(list),
      },
      {
        label: t('duplicate'),
        icon: 'copy',
        disabled: !one || one.kind !== 'file',
        action: () => {
          if (one)
            void act(async () => {
              await window.aiOffice.duplicateFile(one.path)
              refresh()
            })
        },
      },
      {
        label: location.kind === 'starred' || one?.starred ? homeText('unstar') : t('starFile'),
        icon: 'star',
        checked: !!one?.starred,
        disabled:
          location.kind === 'starred'
            ? !list.length || list.some((item) => item.kind !== 'file')
            : !one || one.kind !== 'file',
        divider: true,
        action: () => {
          void act(async () => {
            if (location.kind === 'starred')
              await window.aiOffice.unstarPaths(list.map((item) => item.path))
            else if (one) await window.aiOffice.toggleStar(one.path)
            refresh()
          })
        },
      },
      ...(location.kind === 'starred'
        ? [
            {
              label: homeText('moveToGroup'),
              icon: 'folder' as const,
              disabled: !list.length || list.some((item) => item.kind !== 'file'),
              action: () => setGroupPaths(list.map((item) => item.path)),
            },
          ]
        : []),
      ...(!folder && location.kind !== 'starred' && list.every((item) => item.kind === 'file')
        ? [
            {
              label: homeText('removeFromList'),
              action: () => {
                void act(async () => {
                  await window.aiOffice.removeRecent(list.map((item) => item.path))
                  refresh()
                })
              },
            },
          ]
        : []),
      {
        label: t('reveal'),
        icon: 'reveal',
        disabled: !one,
        action: () => {
          if (one) void act(() => window.aiOffice.revealPath(one.path))
        },
      },
      {
        id: 'trash',
        label: t('trash'),
        icon: 'trash',
        shortcut: 'Delete',
        disabled: protectedSelection,
        danger: true,
        divider: true,
        action: () => requestDelete(list),
      },
    ]
  }
  const showItemMenu = (event: MouseEvent, item: Item, isRoot = false) => {
    event.preventDefault()
    event.stopPropagation()
    const list = highlighted.has(item.path) ? selectedItems : [item]
    if (!isRoot && !highlighted.has(item.path)) highlight(item.path, {})
    setMenu({ x: event.clientX, y: event.clientY, actions: [], items: [...list], isRoot })
  }
  const toolbarMenu = (event: MouseEvent, actions: MenuAction[], items?: Item[]) => {
    const trigger = event.currentTarget as HTMLElement
    const rect = event.currentTarget.getBoundingClientRect()
    setMenu((current) =>
      current?.anchor === trigger
        ? null
        : { x: rect.left, y: rect.bottom + 6, actions, items, anchor: trigger },
    )
  }
  const sortActions = (): MenuAction[] => [
    ...(['name', 'modified', 'type', 'size'] as const).map((key) => ({
      label: t(key),
      checked: prefs.sort === key,
      action: () => changePrefs({ sort: key }),
    })),
    {
      label: t('ascending'),
      divider: true,
      checked: !prefs.descending,
      action: () => changePrefs({ descending: false }),
    },
    {
      label: t('descending'),
      checked: prefs.descending,
      action: () => changePrefs({ descending: true }),
    },
  ]
  const authorizedDirectory = (path: string) =>
    roots.some((root) => (root.readable ?? root.usable) && isWithin(path, root.path))
  const openPreparation = (view: 'status' | 'scope') => {
    if (!folder || !authorizedDirectory(folder) || loading || listError) return
    setPrep({
      view,
      folder,
      files: items.filter(
        (item) => item.kind === 'file' && !item.missing && isWithin(item.path, folder),
      ),
    })
  }
  const openBatch = () => {
    if (!batch || !authorizedDirectory(batch.folder)) return
    const files = batch.paths.map(
      (path): Item =>
        currentItems.get(path) ??
        knownTreeItems.current.get(path) ?? {
          path,
          name: basename(path),
          kind: 'file',
          ext: '',
          mtimeMs: 0,
          sizeBytes: 0,
        },
    )
    setPrep({ view: 'batch', folder: batch.folder, files })
  }
  const sourceActions = (): MenuAction[] => [
    ...(folder
      ? [
          {
            label: t('useIndexed'),
            icon: 'chat' as const,
            disabled: !authorizedDirectory(folder) || loading || !!listError,
            action: () => openPreparation('scope'),
          },
          {
            label: t('prepStatus'),
            icon: 'activity' as const,
            disabled: !authorizedDirectory(folder) || loading || !!listError,
            action: () => openPreparation('status'),
          },
        ]
      : []),
    ...sourcePreparationActions(sourceItems, true),
    {
      label: chatUxLabels(lang).sourceManagerTitle,
      icon: 'library',
      divider: sourceItems.some((item) => item.kind === 'file'),
      disabled: !sourceItems.length && !folder,
      action: () =>
        requestSourceManagement(
          sourceItems.length ? sourceItems.map((item) => item.path) : folder ? [folder] : [],
        ),
    },
    {
      label: s('Indexing details'),
      icon: 'index',
      disabled: !selectedFileScope,
      action: () => setFileTools('search'),
    },
    {
      label: s('Review table data'),
      icon: 'table',
      disabled: !preparationFolder,
      action: () => setFileTools('tables'),
    },
  ]
  const viewActions = (): MenuAction[] => [
    ...(['details', 'tiles'] as const).map((view) => ({
      label: t(view),
      checked: prefs.view === view,
      action: () => changePrefs({ view }),
    })),
    {
      label: t('compact'),
      checked: prefs.compact,
      divider: true,
      action: () => changePrefs({ compact: !prefs.compact }),
    },
    {
      label: t('resetFileView'),
      action: () =>
        changePrefs({
          view: DEFAULT_PREFERENCES.view,
          compact: DEFAULT_PREFERENCES.compact,
          sort: DEFAULT_PREFERENCES.sort,
          descending: DEFAULT_PREFERENCES.descending,
        }),
    },
  ]
  const fileOptionsActions = (): MenuAction[] => [
    {
      label: t('openFile'),
      icon: 'fileOpen',
      action: () => {
        void act(() => window.aiOffice.browse())
      },
    },
  ]
  const menuRows = (): MenuAction[] => {
    if (menu?.newTab || menu?.newChat) {
      const rows: MenuAction[] = menu.newChat
        ? [
            {
              id: 'workspace-chat',
              label: agentLabels.workspaceAgent,
              icon: 'folder',
              children: [
                ...roots.map((root): MenuAction => ({
                  label: root.name,
                  hint: root.path,
                  icon: 'folder',
                  disabled: !(root.readable ?? root.usable),
                  action: () => startWorkspaceChat(root.path),
                })),
                {
                  label: t('add'),
                  icon: 'folderAdd',
                  disabled: busy || rootsLoading,
                  action: () => void addRoot('chat'),
                },
              ],
            },
          ]
        : [
            { label: t('home'), icon: 'home', action: () => addPage('home') },
            {
              label: t('workspace'),
              icon: 'folder',
              disabled: busy || rootsLoading,
              action: () => void addRoot('tab'),
            },
            { label: t('agents'), icon: 'sparkles', action: () => addPage('agents') },
            { label: t('automations'), icon: 'calendar', action: () => addPage('scheduler') },
            { label: t('settings'), icon: 'settings', action: () => addPage('settings') },
          ]
      if (window.nawaGeneralAgent) {
        const computer = { id: COMPUTER_SPECIALIST_ID, name: computerLabels[lang].specialist }
        if (menu.newChat)
          rows.push({ label: agentLabels.agent, icon: 'chat', action: () => addAgent() })
        rows.push({
          label: computer.name,
          icon: 'computer',
          divider: !menu.newChat,
          action: () => addAgent(computer),
        })
        for (const agent of menu.specialists ?? [])
          rows.push({
            id: agent.id,
            label: agent.name,
            icon: 'sparkles',
            action: () => addAgent(agent),
          })
        if (menu.loadFailed)
          rows.push({ label: creatorLabels[lang].loadError, disabled: true, action: () => {} })
      }
      if (menu.newChat) return rows
      rows.push({
        id: 'new-document',
        label: t('newDocument'),
        icon: 'files',
        divider: true,
        children: [
          { label: t('document'), action: () => void act(() => window.aiOffice.newDoc()) },
          { label: t('spreadsheet'), action: () => void act(() => window.aiOffice.newSheet()) },
          { label: t('presentation'), action: () => void act(() => window.aiOffice.newSlide()) },
          { label: t('markdown'), action: () => void act(() => window.aiOffice.newMarkdown()) },
          { label: t('html'), action: () => void act(() => window.aiOffice.newHtml()) },
          { label: t('pdf'), action: () => void act(() => window.aiOffice.newPdf()) },
        ],
      })
      return rows
    }
    if (menu?.anchor?.dataset.fileMenu === 'sources') return sourceActions()
    if (!menu?.items) return menu?.actions ?? []
    const actions = fileActions(menu.items, menu.isRoot)
    if (menu.anchor?.dataset.fileMenu !== 'options') return actions
    const primaryActions = new Set([
      'chat-selection',
      'index-for-chat',
      'prepare-tables',
      'preparation-details',
      'cut',
      'copy',
      'paste',
      'rename',
      'trash',
    ])
    const secondary = actions.filter(
      (action) => !action.disabled && !primaryActions.has(action.id ?? ''),
    )
    return secondary.length
      ? [
          ...menu.actions,
          { label: t('selectionActions'), icon: 'files', divider: true, children: secondary },
        ]
      : menu.actions
  }
  const commitDialog = async () => {
    if (!dialog || busy) return
    if ((dialog.kind === 'newFolder' || dialog.kind === 'rename') && !validName(name)) {
      setDialogError(t('invalidName'))
      return
    }
    setBusy(true)
    setDialogError(null)
    try {
      if (dialog.kind === 'newFolder' || dialog.kind === 'rename') {
        const result =
          dialog.kind === 'newFolder'
            ? await window.aiOffice.createFolder(dialog.parent, name)
            : dialog.item.kind === 'folder'
              ? await window.aiOffice.renameFolder(dialog.item.path, name)
              : await window.aiOffice.renameFile(dialog.item.path, name)
        if (!result.ok) throw new Error(result.error || 'The operation failed.')
        if (dialog.kind === 'rename') forgetSources([dialog.item.path])
        setHighlighted(new Set(result.path ? [result.path] : []))
        anchor.current = result.path ?? null
      } else if (dialog.kind === 'remove') {
        await window.aiOffice.removeWorkspaceFolder(dialog.root.path)
        setSelected((old) => new Set([...old].filter((path) => !isWithin(path, dialog.root.path))))
        if (folder && isWithin(folder, dialog.root.path)) navigate({ kind: 'recent' })
        setCutItems((old) => old.filter((item) => !isWithin(item.path, dialog.root.path)))
        await loadRoots()
      } else if (dialog.kind === 'delete') {
        const files = dialog.items.filter((item) => item.kind === 'file').map((item) => item.path)
        const { removed, failed } = files.length
          ? await window.aiOffice.deleteFiles(files)
          : { removed: [] as string[], failed: [] as { path: string; error: string }[] }
        for (const item of dialog.items.filter((item) => item.kind === 'folder')) {
          try {
            await window.aiOffice.deleteFolder(item.path)
            removed.push(item.path)
          } catch (error) {
            failed.push({ path: item.path, error: errorText(error) })
          }
        }
        forgetSources(removed)
        setCutItems((old) => old.filter((item) => !removed.some((p) => isWithin(item.path, p))))
        resetRows()
        if (failed.length) {
          setDialog({
            ...dialog,
            items: dialog.items.filter((item) => !removed.includes(item.path)),
          })
          setDialogError(failed.map((item) => basename(item.path) + ': ' + item.error).join('\n'))
          refresh()
          return
        }
      } else if (dialog.kind === 'conflicts') {
        await moveFiles(dialog.paths, dialog.destination, true)
        return
      }
      setDialog(null)
      refresh()
    } catch (error) {
      setDialogError(errorText(error))
      refresh()
    } finally {
      setBusy(false)
    }
  }
  const loadMore = async () => {
    if (pageLoading || location.kind === 'folder') return
    const sequence = pageSequence.current
    setPageLoading(true)
    try {
      const get = location.kind === 'starred' ? window.aiOffice.starred : window.aiOffice.recents
      const next = await get({
        offset: page.entries.length,
        limit: PAGE_SIZE,
        group: location.kind === 'starred' ? (starredGroup ?? undefined) : undefined,
      })
      if (sequence === pageSequence.current)
        setPage((old) => ({
          ...next,
          entries: [
            ...new Map([...old.entries, ...next.entries].map((item) => [item.path, item])).values(),
          ],
        }))
    } catch (error) {
      if (sequence === pageSequence.current) setPageError(errorText(error))
    } finally {
      if (sequence === pageSequence.current) setPageLoading(false)
    }
  }
  const focusSearch = useCallback(() => {
    if (!agentBrowser && !workspaceTabId) setPageView('files')
    setHistoryTrigger(null)
    requestAnimationFrame(() => {
      searchInput.current?.focus()
      searchInput.current?.select()
    })
  }, [agentBrowser, workspaceTabId, setPageView])
  const parentFolder = folder ? parentPath(folder) : null
  const upPath =
    parentFolder &&
    folder &&
    !samePath(parentFolder, folder) &&
    (window.nawaExplorer?.listFolder || (currentRootPath && !samePath(folder, currentRootPath)))
      ? parentFolder
      : null
  const keyboardRef = useRef({
    moveHistory,
    refresh,
    paste,
    selectedItems,
    beginCut,
    beginCopy,
    copyPaths,
    up: () => {
      if (upPath && rootFor(upPath, browsingRoots)) navigate({ kind: 'folder', path: upPath })
    },
    newFolder: () => {
      if (folder && !busy) beginDialog({ kind: 'newFolder', parent: folder })
    },
  })
  keyboardRef.current = {
    moveHistory,
    refresh,
    paste,
    selectedItems,
    beginCut,
    beginCopy,
    copyPaths,
    up: () => {
      if (upPath && rootFor(upPath, browsingRoots)) navigate({ kind: 'folder', path: upPath })
    },
    newFolder: () => {
      if (folder && !busy) beginDialog({ kind: 'newFolder', parent: folder })
    },
  }
  useEffect(() => {
    const keyboard = (e: globalThis.KeyboardEvent) => {
      if (
        !showFiles ||
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector(
          '.ex-dialog-backdrop, .set-overlay, dialog[open], .nawa-panel-backdrop',
        )
      )
        return
      // File commands belong to the focused Files panel, including beside an open editor.
      if (
        !(e.target instanceof Element) ||
        !e.target.closest('.nawa-files-panel, .ex-address-row, .ex-command-bar')
      )
        return
      const input =
        e.target instanceof HTMLElement &&
        (e.target.matches('input,textarea,select') || e.target.isContentEditable)
      const ctrl = e.ctrlKey || e.metaKey,
        commands = keyboardRef.current
      if ((ctrl && ['f', 'e'].includes(e.key.toLowerCase())) || e.key === 'F3') {
        e.preventDefault()
        focusSearch()
      } else if (e.key === 'F5') {
        e.preventDefault()
        commands.refresh()
      } else if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault()
        commands.moveHistory(-1)
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault()
        commands.moveHistory(1)
      } else if (e.altKey && e.key === 'ArrowUp') {
        e.preventDefault()
        commands.up()
      } else if (!input && e.key === 'Backspace') {
        e.preventDefault()
        commands.moveHistory(-1)
      } else if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        commands.newFolder()
      } else if (
        !input &&
        ctrl &&
        e.key.toLowerCase() === 'c' &&
        !window.getSelection()?.toString()
      ) {
        e.preventDefault()
        if (e.shiftKey) commands.copyPaths(commands.selectedItems.map((item) => item.path))
        else commands.beginCopy(commands.selectedItems)
      } else if (!input && ctrl && e.key.toLowerCase() === 'x') {
        e.preventDefault()
        commands.beginCut(commands.selectedItems)
      } else if (!input && ctrl && e.key.toLowerCase() === 'v') {
        e.preventDefault()
        void commands.paste()
      } else if (e.key === 'Escape' && !input) {
        closeMenu()
        resetRows()
        setCutItems([])
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  }, [resetRows, closeMenu, focusSearch, showFiles])

  const crumbPath = folder
  const crumbRoot = crumbPath ? rootFor(crumbPath, roots) : undefined
  const crumbs = crumbPath && crumbRoot ? breadcrumbs(crumbPath, crumbRoot) : []
  const loading = folder
    ? !!state?.loading || (!state && !!(currentFolderRoot?.readable ?? currentFolderRoot?.usable))
    : pageLoading || rootsLoading
  const listError = folder
    ? !currentRootPath && !rootsLoading
      ? t('notMounted')
      : (currentFolderRoot?.readable ?? currentFolderRoot?.usable) === false
        ? t('unavailable')
        : state?.error
    : pageError
  const chatScopeFor = (paths: Set<string>, savedDirectories: readonly string[] = []) => {
    const scopePaths: string[] = []
    const scopeDirs: string[] = []
    for (const path of paths) {
      const item = currentItems.get(path) ?? knownTreeItems.current.get(path)
      if (item?.kind === 'folder' || (!item && savedDirectories.includes(path)))
        scopeDirs.push(path)
      else scopePaths.push(path)
    }
    return { scopePaths, scopeDirs }
  }
  const selectChatFiles = () => {
    if (!workspaceTabId) setPageView('files')
    setHistoryTrigger(null)
    void window.aiOfficeTabs.activate('home').catch(failure)
    setTimeout(() => explorer.current?.querySelector<HTMLElement>('.ex-file-list')?.focus(), 0)
  }

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        !(event.ctrlKey || event.metaKey) ||
        document.querySelector('dialog[open], .set-close-prompt, .ex-dialog-backdrop')
      )
        return
      if (event.key === ',') {
        event.preventDefault()
        openSettings()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [openSettings])
  const submitAddress = () => {
    const path = address.trim()
    if (!rootFor(path, browsingRoots)) {
      notify(t('notMounted'), true)
      return
    }
    navigate({ kind: 'folder', path })
    setAddressEditing(false)
  }

  const focusNavigation = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    if (!(event.target instanceof Element) || !event.target.closest('.ex-nav-destination')) return
    const buttons = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '.ex-nav-destination:not(:disabled)',
      ),
    ].filter((button) => button.getClientRects().length > 0)
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (current < 0) return
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    event.preventDefault()
    buttons[next]?.focus()
  }

  return (
    <div
      ref={explorer}
      className={`explorer nawa-shell explorer-layout${prefs.compact ? ' ex-compact' : ''}${editorActive ? ' ex-editor-active' : ''}${navigationIsCollapsed ? ' navigation-collapsed' : ''}`}
      data-testid="nawa-explorer"
      data-shell-page={pageView}
      data-chat-side={chatSide}
      dir={dir}
      style={
        {
          '--navigation-width': `${navigationWidth}px`,
          '--chat-width': `${chatWidth}px`,
        } as CSSProperties
      }
    >
      <div
        className={`ex-body ex-desktop-body${pageView === 'agent' && !agentBrowser ? ' showing-agent' : ''}${splitChat ? ' showing-chat' : ''}`}
      >
        <TabBar
          workspace={
            baseHidden
              ? undefined
              : { ...workspaceTabs[basePage], onActivate: () => activatePage(), onClose: closeBase }
          }
          pages={pageTabs.map((tab) => ({
            id: tab.id,
            label: pageLabel(tab),
            icon: workspaceTabs[tab.page].icon,
            active: tab.id === pageId,
            onActivate: () => activatePage(tab),
            onClose: () => closePage(tab),
          }))}
          newMenu={{
            open: !!menu?.newTab,
            toggle: (anchor) =>
              setMenu((current) =>
                current?.newTab ? null : { anchor, newTab: true, actions: [], x: 0, y: 0 },
              ),
          }}
        />
        {!editorActive && (
          <>
            <div className="ex-address-row" hidden={!showFiles}>
              <div className="ex-travel-buttons">
                <button
                  className="ex-tool"
                  aria-label={t('back')}
                  title={t('back')}
                  disabled={history.index === 0}
                  onClick={() => moveHistory(-1)}
                >
                  <Icon name="left" />
                </button>
                <button
                  className="ex-tool"
                  aria-label={t('forward')}
                  title={t('forward')}
                  disabled={history.index >= history.entries.length - 1}
                  onClick={() => moveHistory(1)}
                >
                  <Icon name="right" />
                </button>
                <button
                  className="ex-tool"
                  aria-label={t('up')}
                  title={t('up')}
                  disabled={!upPath}
                  onClick={() => upPath && navigate({ kind: 'folder', path: upPath })}
                >
                  <Icon name="up" />
                </button>
                <button
                  className="ex-tool"
                  aria-label={t('refresh')}
                  title={t('refresh')}
                  onClick={refresh}
                >
                  <Icon name="refresh" />
                </button>
              </div>
              <div
                className="ex-explorer-address"
                onDoubleClick={() => {
                  setAddress(folder ?? '')
                  setAddressEditing(true)
                }}
              >
                <Icon name={folder ? 'folder' : 'home'} size={17} />
                {addressEditing ? (
                  <input
                    autoFocus
                    aria-label={t('address')}
                    value={address}
                    onChange={(event) => setAddress(event.target.value)}
                    onBlur={() => setAddressEditing(false)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') submitAddress()
                      if (event.key === 'Escape') setAddressEditing(false)
                    }}
                  />
                ) : (
                  <nav aria-label={t('breadcrumb')} className="ex-explorer-crumbs">
                    <button onClick={() => visitPage('home')}>{t('home')}</button>
                    {crumbs.map((crumb) => (
                      <span key={crumb.path}>
                        <Icon name="chevron" size={12} />
                        <button
                          title={crumb.path}
                          onClick={() => navigate({ kind: 'folder', path: crumb.path })}
                        >
                          {crumb.name}
                        </button>
                      </span>
                    ))}
                    {!folder && location.kind !== 'home' && (
                      <span>
                        <Icon name="chevron" size={12} />
                        {title}
                      </span>
                    )}
                  </nav>
                )}
                <button
                  className="ex-tool"
                  aria-label={t('address')}
                  title={t('address')}
                  onClick={() => {
                    setAddress(folder ?? '')
                    setAddressEditing(true)
                  }}
                >
                  <Icon name="down" size={14} />
                </button>
              </div>
              <label className="ex-explorer-search">
                <Icon name="search" size={17} />
                <input
                  ref={searchInput}
                  type="search"
                  aria-label={t('searchFiles')}
                  placeholder={folder ? t('search') : t('searchFiles')}
                  value={search}
                  onChange={(event) => {
                    resetRows()
                    setSearch(event.target.value)
                  }}
                />
              </label>
            </div>
            <div
              className="ex-command-bar"
              hidden={!showFiles}
              role="toolbar"
              aria-label={t('explorerActions')}
            >
              <button
                className="ex-command"
                aria-label={t('new')}
                title={t('new')}
                aria-haspopup="menu"
                aria-expanded={menu?.anchor?.dataset.fileMenu === 'new'}
                data-file-menu="new"
                onClick={(event) => {
                  const anchor = event.currentTarget
                  toolbarMenu(event, [
                    {
                      label: t('newDocument'),
                      icon: 'files',
                      action: () => {
                        const rect = anchor.getBoundingClientRect()
                        void window.aiOfficeTabs.showNewMenu(
                          Math.round(rect.left),
                          Math.round(rect.bottom),
                        )
                      },
                    },
                    {
                      label: t('newFolder'),
                      icon: 'folderAdd',
                      disabled: !folder || busy,
                      action: () => {
                        if (folder) beginDialog({ kind: 'newFolder', parent: folder })
                      },
                    },
                  ])
                }}
              >
                <Icon name="plus" />
                <span className="ex-command-label">{t('new')}</span>
                <Icon name="down" size={12} />
              </button>
              <span className="ex-command-divider" />
              {(selectedItems.length > 0 || (folder && cutItems.length > 0)) && (
                <>
                  {selectedItems.length > 0 && (
                    <>
                      <button
                        className="ex-command"
                        onClick={() => ask(selectedItems)}
                        title={t('ask')}
                        aria-label={t('ask')}
                      >
                        <Icon name="chat" />
                        <span className="ex-command-label">{t('ask')}</span>
                      </button>
                      <button
                        className="ex-tool"
                        aria-label={t('cut')}
                        title={t('cut')}
                        disabled={busy || selectedProtected}
                        onClick={() => beginCut(selectedItems)}
                      >
                        <Icon name="cut" />
                      </button>
                      <button
                        className="ex-tool"
                        aria-label={t('copy')}
                        title={t('copy')}
                        disabled={busy}
                        onClick={() => beginCopy(selectedItems)}
                      >
                        <Icon name="copy" />
                      </button>
                    </>
                  )}
                  {folder && cutItems.length > 0 && (
                    <button
                      className="ex-tool"
                      aria-label={t('paste')}
                      title={t('paste')}
                      disabled={busy}
                      onClick={() => void paste()}
                    >
                      <Icon name="paste" />
                    </button>
                  )}
                  {selectedItems.length > 0 && (
                    <>
                      {selectedItems.length === 1 && (
                        <button
                          className="ex-tool"
                          aria-label={t('rename')}
                          title={t('rename')}
                          disabled={busy || selectedProtected}
                          onClick={() => requestRename()}
                        >
                          <Icon name="rename" />
                        </button>
                      )}
                      <button
                        className="ex-tool"
                        aria-label={t('trash')}
                        title={t('trash')}
                        disabled={busy || selectedProtected}
                        onClick={() => requestDelete()}
                      >
                        <Icon name="trash" />
                      </button>
                    </>
                  )}
                  {selectedItems.length > 0 && (
                    <button
                      className="ex-command ex-clear-selection"
                      aria-label={t('clearSelection')}
                      title={t('clearSelection')}
                      onClick={() => {
                        resetRows()
                        const target =
                          explorer.current?.querySelector<HTMLElement>('.ex-file-list') ??
                          explorer.current?.querySelector<HTMLElement>('[data-file-menu="new"]')
                        target?.focus()
                      }}
                    >
                      <Icon name="close" size={16} />
                      <span className="ex-command-label">{t('clearSelection')}</span>
                    </button>
                  )}
                  <span className="ex-command-divider" />
                </>
              )}
              <button
                className="ex-command"
                aria-label={t('sort')}
                title={t('sort')}
                aria-haspopup="menu"
                aria-expanded={menu?.anchor?.dataset.fileMenu === 'sort'}
                data-file-menu="sort"
                onClick={(event) => toolbarMenu(event, sortActions())}
              >
                <Icon name="sort" />
                <span className="ex-command-label">{t('sort')}</span>
                <Icon name="down" size={12} />
              </button>
              <button
                className="ex-command"
                aria-label={t('view')}
                title={t('view')}
                aria-haspopup="menu"
                aria-expanded={menu?.anchor?.dataset.fileMenu === 'view'}
                data-file-menu="view"
                onClick={(event) => toolbarMenu(event, viewActions())}
              >
                <Icon name="list" />
                <span className="ex-command-label">{t('view')}</span>
                <Icon name="down" size={12} />
              </button>
              {pageView !== 'agent' && <div className="nawa-export-slot" ref={setExportTarget} />}
              {folder && (
                <DirectoryPreparation
                  key={folder}
                  folder={folder}
                  mounted={roots.some(
                    (root) => (root.readable ?? root.usable) && isWithin(folder, root.path),
                  )}
                  busy={indexBusy || loading || !!listError || selectingFolders.size > 0}
                  items={sourceItems.length ? sourceItems : items}
                  selected={sourceItems.length > 0}
                  onPrepare={(paths, mode) =>
                    void fileActionsRef.current?.prepare(folder, paths, mode)
                  }
                />
              )}
              {(folder || sourceItems.length > 0 || indexBusy) && (
                <button
                  className="ex-command ex-sources-menu"
                  aria-label={SOURCE_LABELS[lang].sources}
                  title={indexBusy ? s('Indexing selected files') : SOURCE_LABELS[lang].sources}
                  aria-haspopup="menu"
                  aria-expanded={menu?.anchor?.dataset.fileMenu === 'sources'}
                  aria-busy={indexBusy}
                  data-file-menu="sources"
                  disabled={!folder && !sourceItems.length}
                  onClick={(event) => toolbarMenu(event, sourceActions())}
                >
                  <Icon
                    name={indexBusy ? 'refresh' : 'library'}
                    className={indexBusy ? 'nawa-index-spinner' : undefined}
                  />
                  <span className="ex-command-label">{SOURCE_LABELS[lang].sources}</span>
                  <Icon name="down" size={12} />
                </button>
              )}
              <div className="nawa-files-index-target" ref={setIndexTarget} />
              <span className="ex-command-spacer" />
              {agentBrowser ? (
                <button
                  type="button"
                  className="ex-tool"
                  title={t('close')}
                  aria-label={t('close')}
                  onClick={() => setAgentBrowserHidden(true)}
                >
                  <Icon name="close" />
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    data-testid="shell-show-chat"
                    className="ex-command"
                    title={agentLabels.workspace}
                    aria-label={agentLabels.workspace}
                    aria-pressed={workspaceChatVisible}
                    onClick={() => (workspaceChatVisible ? closeAssistant() : showAssistant())}
                  >
                    <Icon name="chat" />
                    <span className="ex-command-label">{t('chat')}</span>
                  </button>
                  <button
                    className="ex-command"
                    type="button"
                    ref={fileHistoryButton}
                    data-testid="files-history"
                    title={workspaceHistoryTitle}
                    aria-label={workspaceHistoryTitle}
                    aria-haspopup="dialog"
                    aria-expanded={historyTrigger === 'files'}
                    onClick={() => setHistoryTrigger(historyTrigger === 'files' ? null : 'files')}
                  >
                    <Icon name="recent" />
                  </button>
                </>
              )}
              <button
                className="ex-command"
                aria-label={t('detailsPane')}
                title={t('detailsPane')}
                aria-pressed={detailsVisible}
                onClick={toggleDetails}
              >
                <Icon name="info" />
                <span className="ex-command-label">{t('details')}</span>
              </button>
              <button
                className="ex-tool ex-file-options"
                aria-expanded={menu?.anchor?.dataset.fileMenu === 'options'}
                aria-label={homeText('moreActions')}
                title={homeText('moreActions')}
                aria-haspopup="menu"
                data-file-menu="options"
                onClick={(event) =>
                  toolbarMenu(
                    event,
                    fileOptionsActions(),
                    selectedItems.length ? selectedItems : undefined,
                  )
                }
              >
                <Icon name="more" />
              </button>
            </div>
          </>
        )}
        {notice && (
          <div
            className={`ex-notice${notice.error ? ' is-error' : ''}`}
            role={notice.error ? 'alert' : 'status'}
          >
            <span>{notice.text}</span>
            <button aria-label={t('close')} onClick={() => setNotice(null)}>
              <Icon name="close" size={14} />
            </button>
          </div>
        )}
        <nav
          className="ex-navigation nawa-shell-rail ex-explorer-navigation"
          aria-label={t('navigation')}
          onKeyDown={focusNavigation}
        >
          <div className="ex-sidebar-brand" data-testid="shell-home">
            {!navigationIsCollapsed && <div className="ex-sidebar-home">{sidebarLogo}</div>}
            <button
              type="button"
              className={navigationIsCollapsed ? 'ex-sidebar-expand' : 'ex-sidebar-toggle'}
              aria-label={navigationLabel}
              title={navigationLabel}
              aria-expanded={!navigationIsCollapsed}
              onClick={() =>
                compactShell
                  ? setCompactNavigationExpanded(navigationIsCollapsed)
                  : setNavigationCollapsed(!navigationIsCollapsed)
              }
            >
              {navigationIsCollapsed ? sidebarLogo : <Icon name="pane" size={20} />}
            </button>
          </div>
          <div className="ex-navigation-scroll">
            <div className="ex-navigation-items">
              <button
                type="button"
                className="ex-nav-destination"
                title={t('home')}
                aria-label={t('home')}
                data-testid="shell-destination-home"
                aria-current={showHome ? 'page' : undefined}
                onClick={() => visitPage('home')}
              >
                <Icon name="home" />
                <span>{t('home')}</span>
              </button>
              {(['recent', 'starred'] as const).map((kind) => (
                <button
                  key={kind}
                  className="ex-nav-destination"
                  aria-label={t(kind)}
                  title={t(kind)}
                  aria-current={showFiles && location.kind === kind ? 'page' : undefined}
                  data-testid={`shell-destination-${kind}`}
                  onClick={() =>
                    navigate(
                      { kind },
                      { workspace: true, preserveFilter: workspaceLocation.kind === kind },
                    )
                  }
                >
                  <Icon name={kind === 'starred' ? 'star' : kind} />
                  <span>{t(kind)}</span>
                </button>
              ))}
              <button
                type="button"
                className="ex-nav-destination"
                ref={historyButtonRef}
                data-testid="shell-destination-history"
                title={t('conversations')}
                aria-label={t('conversations')}
                aria-haspopup="dialog"
                aria-expanded={historyTrigger === 'sidebar'}
                onClick={() => setHistoryTrigger(historyTrigger === 'sidebar' ? null : 'sidebar')}
              >
                <Icon name="recent" />
                <span>{t('conversations')}</span>
              </button>
              <button
                type="button"
                className="ex-nav-destination"
                data-testid="shell-destination-chat"
                title={t('chat')}
                aria-label={t('chat')}
                aria-current={pageView === 'agent' ? 'page' : undefined}
                onClick={() => openAgent()}
              >
                <Icon name="chat" />
                <span>{t('chat')}</span>
              </button>
              <button
                type="button"
                className="ex-nav-destination"
                data-testid="shell-destination-agents"
                title={t('agents')}
                aria-label={t('agents')}
                aria-current={pageView === 'agents' ? 'page' : undefined}
                onClick={() => visitPage('agents')}
              >
                <Icon name="sparkles" />
                <span>{t('agents')}</span>
              </button>
              <button
                type="button"
                className="ex-nav-destination"
                data-testid="shell-destination-scheduler"
                title={t('automations')}
                aria-label={t('automations')}
                aria-current={pageView === 'scheduler' ? 'page' : undefined}
                onClick={openScheduler}
              >
                <Icon name="calendar" />
                <span>{t('automations')}</span>
              </button>
              <div className="ex-files-navigation">
                <div className="ex-navigation-divider" />
                {navigationIsCollapsed && (
                  <button
                    className="ex-nav-destination"
                    aria-label={t('add')}
                    title={t('add')}
                    data-testid="shell-files-add"
                    disabled={busy || rootsLoading}
                    onClick={() => void addRoot()}
                  >
                    <Icon name="folderAdd" />
                  </button>
                )}
                <div className="ex-navigation-folders" hidden={navigationIsCollapsed}>
                  <div className="ex-nav-folder-heading">
                    <span>{t('folders')}</span>
                    <button
                      className="ex-tool"
                      aria-label={t('add')}
                      title={t('add')}
                      disabled={busy}
                      onClick={() => void addRoot()}
                    >
                      <Icon name="folderAdd" size={16} />
                    </button>
                  </div>
                  <DirectoryTree
                    roots={roots}
                    showCheckboxes={false}
                    revision={revision}
                    selectedPath={showFiles ? (folder ?? undefined) : undefined}
                    selected={new Set([...selected, ...checks.checked])}
                    mixed={checks.mixed}
                    selecting={selectingFolders}
                    onSelect={(item, options) => {
                      knownTreeItems.current.set(item.path, item)
                      choose(item.path, options)
                    }}
                    get={directory}
                    load={loadDirectory}
                    navigate={(path) => navigate({ kind: 'folder', path }, { workspace: true })}
                    onContext={(event, item, isRoot) => showItemMenu(event, item, isRoot)}
                    onRemoveRoot={(root) => beginDialog({ kind: 'remove', root })}
                    busy={busy}
                  />
                </div>
              </div>
              {activity && (
                <button
                  className={`ex-nav-destination${activity.runState === 'waiting' || activity.runState === 'save-failed' ? ' is-waiting' : ''}`}
                  data-testid="shell-activity"
                  onClick={openActivity}
                  title={activityLabel}
                  aria-label={activityLabel}
                >
                  <Icon name="activity" />
                  <span>{activityLabel}</span>
                </button>
              )}
            </div>
            <SidebarPattern />
          </div>
          <button
            className="ex-nav-destination"
            title={t('settings')}
            aria-label={t('settings')}
            aria-current={pageView === 'settings' ? 'page' : undefined}
            data-testid="shell-destination-settings"
            onClick={() => openSettings()}
          >
            <Icon name="settings" />
            <span>{t('settings')}</span>
          </button>
          <button
            className="ex-nav-destination"
            title={homeText('navUserGuide')}
            aria-label={t('help')}
            onClick={() => void act(() => window.aiOffice.openHelp())}
          >
            <Icon name="help" />
            <span>{t('help')}</span>
          </button>
        </nav>
        {!navigationIsCollapsed && !compactShell && (
          <Splitter
            label={t('navigation')}
            className="ex-navigation-splitter"
            value={navigationWidth}
            min={180}
            max={360}
            reverse={dir === 'rtl'}
            onChange={(navigationWidth) => changePrefs({ navigationWidth })}
          />
        )}
        <section className="ex-destination-page" hidden={!showHome} aria-label={t('home')}>
          <HomeDashboard
            active={showHome}
            revision={revision}
            newChatOpen={!!menu?.newChat}
            onNewChat={(anchor) =>
              setMenu((current) =>
                current?.newChat ? null : { anchor, newChat: true, actions: [], x: 0, y: 0 },
              )
            }
            onOpenWorkspace={enterWorkspace}
            onOpenAgent={enterAgent}
            onOpenFile={openFile}
            onRecent={() => navigate({ kind: 'recent' })}
            onBrowse={() => void act(() => window.aiOffice.browse())}
            onAddFolder={() => void addRoot()}
          />
        </section>
        <section
          className="ex-destination-page"
          hidden={pageView !== 'agents'}
          aria-label={t('agents')}
        >
          <AgentsPage
            active={pageView === 'agents'}
            onAgent={() => addAgent()}
            onOpenAgent={enterAgent}
          />
        </section>
        <main
          ref={center}
          className="ex-center ex-desktop-center"
          hidden={!showFiles && !editorActive}
          aria-label={editorActive ? t('editor') : t('workspace')}
        >
          {editorTab?.kind === 'preview' && editorTab.filePath ? (
            <FilePreview
              key={editorTab.id}
              path={editorTab.filePath}
              tabId={editorTab.id}
              onOpenModels={() => openSettings('aiModel')}
            />
          ) : editorActive ? (
            <div className="ex-editor-placeholder" aria-hidden="true">
              <Icon name="open" size={28} />
              <span>{editorTab?.title}</span>
            </div>
          ) : null}
          <div
            hidden={editorActive}
            id="shell-section-panel"
            className="nawa-files-panel ex-browser"
            onContextMenu={(event) => {
              if (event.defaultPrevented) return
              event.preventDefault()
              setMenu({
                x: event.clientX,
                y: event.clientY,
                actions: [
                  {
                    label: t('paste'),
                    icon: 'paste',
                    disabled: !folder || !cutItems.length || busy,
                    action: () => void paste(),
                  },
                  { label: t('refresh'), icon: 'refresh', action: refresh },
                ],
              })
            }}
          >
            {location.kind === 'starred' && (
              <StarredGroupFilter
                revision={revision}
                group={starredGroup}
                onChange={(group) => {
                  setStarredGroup(group)
                  anchor.current = null
                }}
              />
            )}
            {folder && !rootFor(folder, roots) && (
              <div className="ex-browse-registration">
                <span>{t('addForWorkspace')}</span>
                <button className="ex-secondary" disabled={busy} onClick={() => void addRoot()}>
                  {t('add')}
                </button>
              </div>
            )}
            <div className="ex-file-area">
              <div className="ex-file-area-list">
                {listError ? (
                  <div className="ex-empty">
                    <Icon name="info" size={40} />
                    <h2>{t('unavailable')}</h2>
                    <p>{listError}</p>
                    <button className="ex-primary" onClick={refresh}>
                      {t('retry')}
                    </button>
                  </div>
                ) : loading && !items.length ? (
                  <div className="ex-empty" role="status">
                    <span className="ex-spinner" />
                    <p>{t('loading')}</p>
                  </div>
                ) : !items.length ? (
                  <div className="ex-empty nawa-pattern-surface">
                    <EmptySpacePattern placement="directory" />
                    <FolderGlyph size={64} />
                    <h2>
                      {search
                        ? t('noResults')
                        : folder
                          ? t('empty')
                          : t(
                              location.kind === 'computer'
                                ? 'computer'
                                : location.kind === 'starred'
                                  ? 'starredEmpty'
                                  : 'recentEmpty',
                            )}
                    </h2>
                    <p>
                      {search ? t('noResultsHelp') : folder ? t('emptyHelp') : t('recentEmptyHelp')}
                    </p>
                    {search && (
                      <button className="ex-secondary" onClick={() => setSearch('')}>
                        {t('clearSearch')}
                      </button>
                    )}
                  </div>
                ) : (
                  <FileList
                    decorate
                    key={folder ?? location.kind}
                    items={items}
                    roots={roots}
                    highlighted={highlighted}
                    onHighlight={highlight}
                    onHighlightAll={() => setHighlighted(new Set(items.map((item) => item.path)))}
                    selected={new Set([...selected, ...checks.checked])}
                    mixed={checks.mixed}
                    selecting={selectingFolders}
                    cutPaths={cutPaths}
                    preferences={prefs}
                    locale={dateLocale}
                    text={t}
                    onSelect={choose}
                    onSelectAll={selectAll}
                    onOpen={openItem}
                    onContext={(event, item) => showItemMenu(event, item)}
                    onRename={() => requestRename()}
                    onDelete={() => requestDelete()}
                    onSort={sort}
                  />
                )}
                {location.kind !== 'computer' && !folder && page.entries.length < page.total && (
                  <div className="ex-pagination">
                    <button disabled={pageLoading} onClick={() => void loadMore()}>
                      {pageLoading ? t('loading') : t('loadMore')}
                    </button>
                  </div>
                )}
              </div>
              {detailsVisible && (
                <aside className="ex-file-details" aria-label={t('details')}>
                  <header>
                    <h2>{t('details')}</h2>
                    <button className="ex-tool" aria-label={t('close')} onClick={toggleDetails}>
                      <Icon name="close" size={16} />
                    </button>
                  </header>
                  {selectedItems.length ? (
                    <>
                      <h3 dir="auto">
                        {selectedItems.length === 1
                          ? selectedItems[0].name
                          : `${selectedItems.length} ${t('selected')}`}
                      </h3>
                      <dl>
                        <dt>{t('path')}</dt>
                        <dd dir="auto">{selectedItems[0].path}</dd>
                        <dt>{t('totalSize')}</dt>
                        <dd>
                          {sizeLabel(
                            selectedItems.reduce((total, item) => total + item.sizeBytes, 0),
                            dateLocale,
                          )}
                        </dd>
                        <dt>{t('modified')}</dt>
                        <dd>{new Date(selectedItems[0].mtimeMs).toLocaleString(dateLocale)}</dd>
                      </dl>
                    </>
                  ) : (
                    <p>{t('selectDetails')}</p>
                  )}
                </aside>
              )}
            </div>
          </div>
        </main>
        {schedulerVisited && (
          <div
            className="ex-scheduler-page"
            id="shell-scheduler-page"
            hidden={pageView !== 'scheduler'}
          >
            <TaskScheduler
              visible={pageView === 'scheduler'}
              openChat={enterAgent}
              sessions={sessions}
            />
          </div>
        )}
        {settingsVisited && (
          <div
            id="shell-settings-page"
            className="ex-settings-page"
            hidden={pageView !== 'settings'}
          >
            <SettingsModal
              presentation="panel"
              visible={pageView === 'settings'}
              target={settingsTarget}
              closeRequestRef={settingsCloseRef}
              onStateChange={publishSettingsState}
              onCloseCancelled={cancelSettingsClose}
              onClose={closeSettings}
            />
          </div>
        )}
        {splitChat && (
          <Splitter
            label={t('assistant')}
            className="ex-chat-splitter"
            value={chatWidth}
            min={280}
            max={maxChatWidth}
            reverse={(chatSide === 'right') !== (dir === 'rtl')}
            onChange={(inspectorWidth) => changePrefs({ inspectorWidth })}
          />
        )}
        <WorkspaceControlPanel
          id={pageView === 'agent' ? 'shell-agent-page' : undefined}
          presentation={pageView === 'agent' ? 'main' : 'inspector'}
          mode={pageView === 'agent' ? 'agent' : 'workspace'}
          tabNavigation={
            (pageView === 'agent' || selectedPage?.workspace) &&
            ([-1, 1] as const).map((delta) => {
              const target = openTabs[tabIndex + delta]
              const label = t(delta === -1 ? 'previousTab' : 'nextTab')
              return (
                <button
                  key={delta}
                  className="ex-tool"
                  type="button"
                  data-testid={delta === -1 ? 'chat-previous-tab' : 'chat-next-tab'}
                  aria-label={label}
                  title={target ? `${label} · ${target.label}` : label}
                  disabled={!target}
                  onClick={target?.activate}
                >
                  <Icon name={delta === -1 ? 'left' : 'right'} size={16} />
                </button>
              )
            })
          }
          historyControl={
            <button
              className="ex-tool"
              type="button"
              ref={chatHistoryButton}
              data-testid="chat-history"
              disabled={selectedPage?.page === 'agent' && selectedPage.chatId !== currentAgentId}
              aria-label={chatHistoryTitle}
              title={chatHistoryTitle}
              aria-haspopup="dialog"
              aria-expanded={historyTrigger === 'chat'}
              onClick={() => handleHistoryOpenChange(historyTrigger !== 'chat')}
            >
              <Icon name="recent" size={16} />
            </button>
          }
          historyAnchor={historyAnchor}
          historyOpen={historyVisible}
          onHistoryOpenChange={handleHistoryOpenChange}
          onShowChat={showAssistant}
          agent={
            agentOpened && !!window.nawaGeneralAgent ? (
              <Suspense fallback={<p role="status">{agentLabels.loading}</p>}>
                <GeneralAgentChat
                  visible={pageView === 'agent'}
                  workspacePicker={{
                    owner: agentSelectionOwner,
                    remove: (path) => {
                      cancelFolderSelection()
                      setAgentSelected(
                        (previous) =>
                          new Set([...previous].filter((item) => path !== null && item !== path)),
                      )
                    },
                    folders: roots.filter((root) => root.readable ?? root.usable),
                    pick: pickRoot,
                    show: showAgentWorkspace,
                  }}
                  {...chatScopeFor(agentSelected, agentDirectoryPaths)}
                  onSelectFiles={() => {
                    setAgentBrowserHidden(false)
                    setAgentNavigation(
                      (current) => current ?? { entries: [{ kind: 'recent' }], index: 0 },
                    )
                    requestAnimationFrame(() =>
                      explorer.current?.querySelector<HTMLElement>('.ex-file-list')?.focus(),
                    )
                  }}
                  focusTitleRequest={agentFocusRequest}
                  request={agentRequest}
                  onSessionsChange={setSessions}
                  onSessionChange={trackAgent}
                  onReplaceChat={selectedPage?.page === 'agent' ? replaceChat : undefined}
                  onOpenModels={() => openSettings('aiModel')}
                />
              </Suspense>
            ) : undefined
          }
          visible={inspectorVisible}
          filesVisible={showFiles}
          onFileOverlayChange={setFileOverlayOpen}
          closeLabel={t('close')}
          folder={selectedFileScope}
          fileActionsRef={fileActionsRef}
          indexTarget={indexTarget}
          showIndexAction={false}
          onIndexBusyChange={setIndexBusy}
          onBatch={setBatch}
          selectedFiles={sourceItems
            .filter((item) => item.kind === 'file')
            .map((item) => item.path)}
          onOpenSettings={() => openSettings('knowledge')}
          onClose={closeAssistant}
          assistant={
            <WorkspaceChat
              navigationReady={!rootsLoading}
              detached={!workspaceChatActive}
              request={workspaceRequest}
              conversationIds={workspace.conversations}
              currentAgentId={currentAgentId}
              historyScope={historyScope === 'agent' ? activeAgent : historyScope}
              historyTitle={historyTitle}
              folder={effectiveChatFolder}
              folderName={
                effectiveChatFolder ? basename(effectiveChatFolder) : s('Workspace selection')
              }
              registeredRoots={roots.map((root) => root.path)}
              onOpenAgentHistory={window.nawaGeneralAgent ? openHistoryChat : undefined}
              onActivateWorkspaceMode={() => setChatMode('workspace')}
              onSelectFiles={selectChatFiles}
              exportTarget={exportTarget}
              folders={roots.filter((root) => root.readable ?? root.usable)}
              onRemoveContext={(path) => {
                cancelFolderSelection()
                setWorkspaceSelected(
                  (previous) =>
                    new Set([...previous].filter((item) => path !== null && item !== path)),
                )
              }}
              onNavigateToFolder={(path) => {
                if (path === null) {
                  navigate({ kind: 'recent' }, { clearSelection: true, workspace: true })
                  showAssistant()
                  return true
                }
                if (!rootFor(path, roots)) {
                  notify(s('This folder is not in a registered workspace.'), true)
                  return false
                }
                navigate({ kind: 'folder', path }, { clearSelection: true, workspace: true })
                return true
              }}
              onAddFolder={() => {
                void addRoot()
              }}
              {...chatScopeFor(workspaceSelected)}
              onOpenFile={openFile}
              onOpenModels={() => openSettings('aiModel')}
              onClose={closeAssistant}
            />
          }
        />

        <footer className="ex-app-footer">
          <div className="ex-desktop-status" role="status" aria-busy={selectingFolders.size > 0}>
            <span>
              {editorActive
                ? (editorTab?.filePath ?? editorTab?.title)
                : !showFiles
                  ? workspaceTabs[destination].label
                  : `${items.length.toLocaleString(dateLocale)} ${t('items')}`}
            </span>
            {showFiles && (
              <>
                <span className="ex-selection-count">
                  {selectedItems.length.toLocaleString(dateLocale)} {t('selected')}
                </span>
              </>
            )}
            {showFiles && batch && authorizedDirectory(batch.folder) && (
              <button
                type="button"
                className="ex-batch-progress"
                onClick={openBatch}
                aria-haspopup="dialog"
                title={batch.folder}
              >
                <Icon
                  name={indexBusy ? 'refresh' : 'activity'}
                  className={indexBusy ? 'nawa-index-spinner' : undefined}
                  size={14}
                />
                {indexBusy
                  ? t('preparing')
                  : batch.errors.length
                    ? t('prepFailed')
                    : t('prepStatus')}{' '}
                · {batch.paths.length}
              </button>
            )}
            {showFiles && (attachments.length > 0 || selectingFolders.size > 0) && (
              <button
                type="button"
                className="ex-clear-sources"
                aria-label={t('clearSources')}
                title={t('clearSources')}
                onClick={clearSelection}
              >
                <Icon name="chat" size={13} />
                {t('selectedSources')} · {attachments.length}
                <Icon name="close" size={13} />
              </button>
            )}
          </div>
          {window.nawaExplorer?.setWindowZoom && <WindowZoom />}
        </footer>
      </div>
      {prep && authorizedDirectory(prep.folder) && (showFiles || pageView === 'agent') && (
        <PreparationPanel
          view={prep.view}
          folder={prep.folder}
          files={prep.files}
          batch={prep.view === 'batch' ? batch : undefined}
          busy={indexBusy}
          close={() => setPrep(undefined)}
          setup={() => {
            setPrep(undefined)
            openSettings('knowledge')
          }}
          attach={(files, agent) => {
            setPrep(undefined)
            cancelFolderSelection()
            for (const file of files) knownTreeItems.current.set(file.path, file)
            const paths = new Set(files.map((file) => file.path))
            anchor.current = null
            resetRows()
            if (agent) {
              setAgentSelected(paths)
              if (!agentBrowser) openAgent()
            } else {
              navigate({ kind: 'folder', path: prep.folder }, { workspace: true })
              setWorkspaceSelected(paths)
              showAssistant()
            }
          }}
        />
      )}
      {menu && (
        <Menu
          {...menu}
          label={menu.newTab ? homeText('newTab') : menu.newChat ? t('newChat') : undefined}
          actions={menuRows()}
          onClose={closeMenu}
        />
      )}
      {groupPaths && (
        <StarredGroupPicker
          paths={groupPaths}
          onClose={() => setGroupPaths(null)}
          onSaved={refresh}
        />
      )}
      {dialog && (
        <Dialog
          title={
            dialog.kind === 'newFolder'
              ? t('newFolderTitle')
              : dialog.kind === 'rename'
                ? t('renameTitle')
                : dialog.kind === 'remove'
                  ? t('removeTitle')
                  : dialog.kind === 'delete'
                    ? t('deleteTitle')
                    : 'Names already exist'
          }
          onClose={closeDialog}
        >
          {dialog.kind === 'newFolder' || dialog.kind === 'rename' ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void commitDialog()
              }}
            >
              <label className="ex-name-field">
                {t('nameLabel')}
                <input
                  aria-label={t('nameLabel')}
                  value={name}
                  disabled={busy}
                  maxLength={240}
                  onChange={(e) => setName(e.target.value)}
                  onFocus={(e) => {
                    if (dialog.kind === 'rename') {
                      const dot = name.lastIndexOf('.')
                      e.currentTarget.setSelectionRange(
                        0,
                        dialog.item.kind === 'file' && dot > 0 ? dot : name.length,
                      )
                    }
                  }}
                />
              </label>
              {dialogError && (
                <p role="alert" className="ex-error">
                  {dialogError}
                </p>
              )}
              <div className="ex-dialog-actions">
                <button
                  type="button"
                  className="ex-secondary"
                  disabled={busy}
                  onClick={closeDialog}
                >
                  {t('cancel')}
                </button>
                <button type="submit" className="ex-primary" disabled={busy || !name.trim()}>
                  {busy ? t('loading') : t('save')}
                </button>
              </div>
            </form>
          ) : (
            <>
              <p>
                {dialog.kind === 'remove'
                  ? t('removeHelp')
                  : dialog.kind === 'delete'
                    ? t('deleteHelp')
                    : 'Create unique names for conflicting items? Existing files will not be overwritten.'}
              </p>
              <div className="ex-dialog-items" dir="auto">
                {dialog.kind === 'remove'
                  ? dialog.root.path
                  : dialog.kind === 'delete'
                    ? dialog.items.map((item) => item.name).join('\n')
                    : dialog.paths.map(basename).join('\n')}
              </div>
              {dialogError && (
                <p role="alert" className="ex-error">
                  {dialogError}
                </p>
              )}
              <div className="ex-dialog-actions">
                <button className="ex-secondary" disabled={busy} onClick={closeDialog}>
                  {t('cancel')}
                </button>
                <button
                  className={dialog.kind === 'delete' ? 'ex-destructive' : 'ex-primary'}
                  disabled={busy}
                  onClick={() => {
                    void commitDialog()
                  }}
                >
                  {busy
                    ? t('loading')
                    : dialog.kind === 'remove'
                      ? t('remove')
                      : dialog.kind === 'delete'
                        ? t('trash')
                        : 'Keep both'}
                </button>
              </div>
            </>
          )}
        </Dialog>
      )}
      <PanelDialog
        open={!!fileDetails}
        title={t('filePreparationDetails')}
        onClose={() => setFileDetails(null)}
        footer={
          <button
            type="button"
            className="set-btn"
            onClick={() => {
              setFileDetails(null)
              openSettings('knowledge')
            }}
          >
            {s('Knowledge settings')}
          </button>
        }
      >
        <p>{t('indexForChatHelp')}</p>
        {fileDetails &&
          statusFiles.map((item) => (
            <section className="nawa-file-preparation-details" key={item.path}>
              <h3 dir="auto">{item.name}</h3>
              <p className="nawa-file-preparation-path" dir="auto">
                {item.path}
              </p>
              <div className="nawa-file-preparation-status">
                <RagBadge
                  expanded
                  path={item.path}
                  value={searchStatus.statuses[item.path]}
                  error={searchStatus.error}
                  progress={searchStatus.progress}
                />
              </div>
              <div className="nawa-file-preparation-status">
                <AnalyticsBadge
                  expanded
                  path={item.path}
                  value={tableStatus.statuses[item.path]}
                  error={tableStatus.error}
                  progress={tableStatus.progress}
                />
              </div>
            </section>
          ))}
      </PanelDialog>
      <PanelDialog
        open={!!fileTools}
        title={
          fileTools === 'sources'
            ? chatUxLabels(lang).sourceManagerTitle
            : s(fileTools === 'search' ? 'Index selected files' : 'Review table data')
        }
        onClose={() => setFileTools(null)}
      >
        {fileTools === 'search' && (
          <RagToolbar
            folder={selectedFileScope}
            selectedFiles={sourceItems
              .filter((item) => item.kind === 'file')
              .map((item) => item.path)}
            inSidebar
            onSetup={() => {
              setFileTools(null)
              openSettings('knowledge')
            }}
          />
        )}
        {fileTools === 'tables' && <AnalyticsToolbar folder={preparationFolder} inSidebar />}
        {fileTools === 'sources' && <SourceManagementPanel paths={managedSources} />}
      </PanelDialog>
    </div>
  )
}
