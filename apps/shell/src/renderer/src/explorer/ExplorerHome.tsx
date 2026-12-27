// Modified for Nawa: product branding and upgrade compatibility.
import { useSidebarText } from './sidebar-i18n'
import { WorkspaceControlPanel } from './WorkspaceControlPanel'
import { createPortal } from 'react-dom'
import { useFolderTabs } from './useFolderTabs'
import { SettingsModal } from '../SettingsModal'
import { TabBar } from '../TabBar'
import { HomeDashboard } from './HomeDashboard'
import { initialChatMode, rememberChatMode, type ChatMode } from './chat-mode'
import { SOURCE_LABELS, useAiPanelPrefs } from '@nawa/ui'
import { EmptySpacePattern, SidebarPattern } from '../appearance/EmptySpacePattern'
import { StarredGroupFilter, StarredGroupPicker } from './StarredGroups'
import { PanelDialog } from './PanelDialog'
import { RagToolbar } from '../rag/RagToolbar'
import { AnalyticsToolbar } from '../analytics/AnalyticsToolbar'
import { RagBadge, useRagStatuses } from '../rag/RagStatus'
import { AnalyticsBadge, useAnalyticsStatuses } from '../analytics/AnalyticsStatus'
import type { SelectedFileActions } from './IndexSelectedButton'
import { fileChatSelection, fileIndexAction } from './file-chat-actions'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { activeSession, useAgentSessions } from '../navigation/agent-sessions'
import { TaskScheduler, schedulerLabels } from '../general-agent/TaskScheduler'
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
import { SourceManagementPanel } from '../SourceStatus'
import { chatUxLabels } from '../i18n/strings-chat-ux'
import { requestSourceManagement, sourceManagementPaths } from '../source-management-events'
import { FilePreview } from '../FilePreview'
import { collectFolderFiles, folderChecks } from './folder-selection'
import { DirectoryTree } from './Tree'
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
  parentPath,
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
import type { Item, Location, Preferences, SortKey } from './model'
import './explorer.css'
import '../navigation/unified-shell.css'

declare global {
  interface Window {
    aiOffice: HomeApi
    nawaExplorer?: {
      setLayout: (layout: ExplorerLayout) => void
      locations?: () => Promise<ExplorerLocations>
      listFolder?: (path: string) => Promise<FolderListing>
    }
  }
}
interface Props {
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
const CHAT_FOLDER_KEY = 'nawa.shell.chat-folder.v1'
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

type PageView = 'files' | 'agent' | 'scheduler' | 'settings'

export function ExplorerHome({ editorTab }: Props) {
  const { lang, dateLocale, t: homeText } = useI18n()
  const { s, dir } = useSidebarText()
  const [pageView, setPageView] = useState<PageView>(() =>
    initialChatMode() === 'agent' ? 'agent' : 'files',
  )
  const { side: chatSide } = useAiPanelPrefs()
  const [navigationCollapsed, setNavigationCollapsed] = useState(() => {
    try {
      return localStorage.getItem('nawa.explorer.collapsed.v1') === 'true'
    } catch {
      return false
    }
  })
  const [compactNavigationExpanded, setCompactNavigationExpanded] = useState(false)
  const [workspaceLanding, setWorkspaceLanding] = useState(true)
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
  const schedulerTitle = schedulerLabels[lang].title
  const pageReturns = useRef<
    Record<Exclude<PageView, 'files'>, { page: PageView; tabId?: string }>
  >({
    agent: { page: 'files' },
    scheduler: { page: 'files' },
    settings: { page: 'files' },
  })
  // Record the page beneath a page tab, skipping writes that would make the
  // tab return targets loop back on themselves when switching between open tabs.
  const recordPageReturn = useCallback(
    (target: Exclude<PageView, 'files'>, from: PageView, tabId?: string) => {
      let cursor: PageView | undefined = from
      const visited = new Set<PageView>()
      while (cursor && !visited.has(cursor)) {
        if (cursor === target) return
        visited.add(cursor)
        cursor = cursor === 'files' ? undefined : pageReturns.current[cursor].page
      }
      pageReturns.current[target] = {
        page: from,
        tabId: from === 'files' ? tabId : undefined,
      }
    },
    [],
  )
  // Closing a page tab rewrites every return pointing at it to its fallback so
  // the remaining page tabs can still be closed without cycling.
  const closePageReturn = useCallback((closed: Exclude<PageView, 'files'>) => {
    const fallback = pageReturns.current[closed]
    pageReturns.current[closed] = { page: 'files' }
    for (const page of ['agent', 'scheduler', 'settings'] as const) {
      if (page !== closed && pageReturns.current[page].page === closed)
        pageReturns.current[page] = { ...fallback }
    }
    return fallback
  }, [])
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
      // Switching back to a Settings tab already beneath another page tab keeps
      // the original return target so closing the tabs cannot cycle.
      if (pageView !== 'settings') recordPageReturn('settings', pageView, editorTab?.id)
      setSettingsTarget(typeof section === 'string' ? { section } : (section ?? null))
      setSettingsVisited(true)
      setPageView('settings')
      setHistoryOpen(false)
      if (editorTab) void window.aiOfficeTabs.activate('home').catch(console.error)
    },
    [pageView, editorTab, recordPageReturn],
  )
  const requestSettingsClose = () => {
    if (pageView !== 'settings' && (settingsState.current.dirty || settingsState.current.busy))
      openSettings()
    settingsCloseRef.current?.()
  }
  const closeSettings = () => {
    const pending = pendingSettingsClose.current
    pendingSettingsClose.current = null
    publishSettingsState({ ...settingsState.current, busy: false, dirty: false })
    setSettingsVisited(false)
    const previous = closePageReturn('settings')
    if (pageView === 'settings') {
      setPageView(previous.page)
      if (previous.tabId && !pending)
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
  const [folderTabsTarget, setFolderTabsTarget] = useState<HTMLDivElement | null>(null)
  const folderTabs = useFolderTabs(() => {
    try {
      return parsePreferences(localStorage.getItem(PREFERENCES_KEY))
    } catch {
      return { ...DEFAULT_PREFERENCES }
    }
  })
  const { history, search, preferences: prefs } = folderTabs.active
  const { setHistory, setSearch, setPreferences: setPrefs } = folderTabs
  useEffect(() => {
    folderTabsTarget
      ?.querySelector<HTMLElement>(`[data-folder-tab="${folderTabs.active.id}"]`)
      ?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
  }, [folderTabs.active.id, folderTabsTarget])
  const [historyPanel, setHistoryPanel] = useState<HTMLDivElement | null>(null)
  const [addressEditing, setAddressEditing] = useState(false)
  const [address, setAddress] = useState('')
  const [chatMode, updateChatMode] = useState<ChatMode>(initialChatMode)
  const chatModeRef = useRef(chatMode)
  const setChatMode = useCallback((mode: ChatMode) => {
    chatModeRef.current = mode
    updateChatMode(mode)
  }, [])
  const [agentOpened, setAgentOpened] = useState(chatMode === 'agent')
  const [agentRequest, setAgentRequest] = useState<{ key: number; id: string | null }>()
  const [workspaceRequest, setWorkspaceRequest] = useState<{ key: number; id: string }>()
  const [currentAgentId, setCurrentAgentId] = useState<string | null>(null)
  const [sessions, setSessions] = useAgentSessions(agentOpened)
  const [agentFocusRequest, setAgentFocusRequest] = useState(0)
  const [historyOpen, setHistoryOpen] = useState(false)
  const historyButtonRef = useRef<HTMLButtonElement>(null)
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
  const [chatFolder, setChatFolder] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const [selected, setSelected] = useState(new Set<string>())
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
  }, [cancelFolderSelection])
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const knownTreeItems = useRef(new Map<string, Item>())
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
  } | null>(null)
  const fileActionsRef = useRef<SelectedFileActions>(null)
  const [indexTarget, setIndexTarget] = useState<HTMLDivElement | null>(null)
  const [indexBusy, setIndexBusy] = useState(false)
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
  const location = history.entries[history.index]
  const folder = location.kind === 'folder' ? location.path : null
  const effectiveChatFolder = chatFolder && rootFor(chatFolder, roots) ? chatFolder : null
  const editorActive = pageView === 'files' && !!editorTab && editorTab.kind !== 'home'
  useEffect(() => {
    if (editorTab?.id) setPageView('files')
  }, [editorTab?.id])
  const browsingRoots = [...roots, ...localLocations.folders, ...localLocations.drives]
  const currentRootPath = folder ? rootFor(folder, browsingRoots) : undefined
  useEffect(() => {
    if (folder) setChatFolder(folder)
  }, [folder, folderTabs.active.id])
  useEffect(() => {
    if (pageView !== 'files' || editorTab) return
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
  }, [folder, pageView, editorTab])
  const currentFolderRoot = browsingRoots.find((root) => samePath(root.path, currentRootPath || ''))
  // Folder tabs retain their browsing state while document tabs are active.
  const state = folder ? directory(folder) : undefined
  const showFiles = pageView === 'files' && !editorActive
  const showHome = showFiles && location.kind === 'home' && workspaceLanding
  const compactShell = windowWidth <= 1000
  const navigationIsCollapsed = compactShell ? !compactNavigationExpanded : navigationCollapsed
  const inspectorVisible =
    pageView === 'agent' ||
    (showFiles && chatOpen && (location.kind !== 'home' || !workspaceLanding))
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
    fileOverlayOpen ||
    historyOpen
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
  const changePrefs = (patch: Partial<Preferences>) => setPrefs((p) => ({ ...p, ...patch }))
  const showAssistant = () => {
    setHistoryOpen(false)
    setWorkspaceLanding(false)
    setPageView(chatModeRef.current === 'agent' ? 'agent' : 'files')
    setChatOpen(true)
    void window.aiOfficeTabs.activate('home').catch(failure)
  }
  const closeAssistant = () => {
    setChatOpen(false)
    if (location.kind === 'home') setWorkspaceLanding(true)
  }
  const openScheduler = () => {
    // Switching back to a Scheduler tab already beneath another page tab keeps
    // the original return target so closing the tabs cannot cycle.
    if (pageView !== 'scheduler') recordPageReturn('scheduler', pageView, editorTab?.id)
    setHistoryOpen(false)
    setSchedulerVisited(true)
    setPageView('scheduler')
    if (editorTab) void window.aiOfficeTabs.activate('home').catch(failure)
  }
  const closeScheduler = () => {
    setSchedulerVisited(false)
    const previous = closePageReturn('scheduler')
    if (pageView === 'scheduler') {
      setPageView(previous.page)
      if (previous.tabId) void window.aiOfficeTabs.activate(previous.tabId).catch(failure)
    }
  }
  const handleHistoryOpenChange = useCallback((open: boolean) => {
    setHistoryOpen(open)
  }, [])
  const openAgent = (id?: string | null) => {
    if (pageView !== 'agent') recordPageReturn('agent', pageView, editorTab?.id)
    if (id !== undefined) setAgentRequest((prev) => ({ key: (prev?.key ?? 0) + 1, id }))
    setChatMode('agent')
    setAgentOpened(true)
    setPageView('agent')
    setHistoryOpen(false)
    void window.aiOfficeTabs.activate('home').catch(failure)
  }
  const leaveAgent = () => {
    const previous = pageReturns.current.agent
    setChatMode('workspace')
    setPageView(previous.page)
    if (previous.tabId) void window.aiOfficeTabs.activate(previous.tabId).catch(failure)
  }
  const closeAgent = () => {
    setAgentOpened(false)
    setChatMode('workspace')
    const previous = closePageReturn('agent')
    if (pageView === 'agent') {
      setPageView(previous.page)
      if (previous.tabId) void window.aiOfficeTabs.activate(previous.tabId).catch(failure)
    }
  }

  const enterAgent = (id?: string | null) => {
    setAgentFocusRequest((value) => value + 1)
    openAgent(id)
  }
  const enterWorkspace = (id: string) => {
    setWorkspaceLanding(false)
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
      setSelected((current) => {
        // An external Recent/Starred source remains a deliberate choice. Only revoke
        // selections whose registered folder was removed, including by another window.
        const paths = [...current].filter(
          (path) => !rootFor(path, previousRoots) || !!rootFor(path, result),
        )
        return paths.length === current.size ? current : new Set(paths)
      })
      setRoots(result)
      setChatFolder((current) => (current && rootFor(current, result) ? current : null))
      if (!restored.current) {
        restored.current = true
        try {
          const savedChatFolder = localStorage.getItem(CHAT_FOLDER_KEY)
          if (savedChatFolder && rootFor(savedChatFolder, result)) setChatFolder(savedChatFolder)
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
            setChatFolder(saved.path)
            setWorkspaceLanding(false)
            setHistory({
              entries: [{ kind: 'home' }, { kind: 'folder', path: saved.path }],
              index: 1,
            })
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
  }, [failure, setHistory])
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
      localStorage.setItem(LAST_LOCATION_KEY, JSON.stringify(location))
    } catch {
      /* Storage is optional. */
    }
  }, [location, rootsLoading])
  useEffect(() => {
    if (rootsLoading) return
    try {
      if (effectiveChatFolder) localStorage.setItem(CHAT_FOLDER_KEY, effectiveChatFolder)
      else localStorage.removeItem(CHAT_FOLDER_KEY)
    } catch {
      /* Storage is optional. */
    }
  }, [effectiveChatFolder, rootsLoading])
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
        preserveFilter?: boolean
        clearSelection?: boolean
        workspaceLanding?: boolean
      },
    ) => {
      setPageView('files')
      setWorkspaceLanding(options?.workspaceLanding ?? next.kind === 'home')
      void window.aiOfficeTabs.activate('home').catch(failure)
      setHistory((old) => visit(old, next))
      if (next.kind === 'folder') setChatFolder(next.path)
      if (options?.clearSelection) clearSelection()
      anchor.current = null
      if (!options?.preserveFilter) setSearch('')
      setHistoryOpen(false)
      setNotice(null)
    },
    [clearSelection, setHistory, setSearch, failure],
  )
  const moveHistory = (delta: number) => {
    const next = history.index + delta
    if (next < 0 || next >= history.entries.length) return
    const target = history.entries[next]
    if (target.kind === 'folder') setChatFolder(target.path)
    setWorkspaceLanding(target.kind === 'home')
    setPageView('files')
    setHistory((old) => ({ ...old, index: next }))
    anchor.current = null
    setSearch('')
    setHistoryOpen(false)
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
  const addRoot = async () => {
    if (busy) return
    setBusy(true)
    try {
      const picked = await window.aiOffice.pickWorkspaceFolder(folder ?? undefined)
      if (picked) {
        await loadRoots()
        navigate({ kind: 'folder', path: picked.path })
      }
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
  // Checked sources stay explicit while users browse folders, collections and previews.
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
  const selectedItems = [...selected].flatMap((path) => {
    const item = currentItems.get(path) ?? knownTreeItems.current.get(path)
    return item ? [item] : []
  })
  const selectedFileScope = fileChatSelection(
    selectedItems,
    roots,
    folder && currentRootPath ? folder : null,
  ).folder
  const preparationFolder = selectedItems.some((item) => item.kind === 'file')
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
        if (result.copied.length) setSelected(new Set(result.copied.map((item) => item.to)))
      }
    } catch (error) {
      failure(error)
    } finally {
      setBusy(false)
    }
  }
  const ask = (list: Item[]) => {
    setChatMode('workspace')
    setPageView('files')
    if (!list.length) {
      showAssistant()
      return
    }
    if (list.length === 1 && !allItems.some((item) => samePath(item.path, list[0].path))) {
      const parent = parentPath(list[0].path)
      if (rootFor(parent, roots)) navigate({ kind: 'folder', path: parent })
      else navigate({ kind: 'home' })
    }
    for (const item of list) knownTreeItems.current.set(item.path, item)
    cancelFolderSelection()
    setSelected(new Set(list.map((item) => item.path)))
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
    const list = selected.has(item.path) ? selectedItems : [item]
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
  const sourceActions = (): MenuAction[] => [
    ...sourcePreparationActions(selectedItems, true),
    {
      label: chatUxLabels(lang).sourceManagerTitle,
      icon: 'library',
      divider: selectedItems.some((item) => item.kind === 'file'),
      disabled: !selectedItems.length && !folder,
      action: () =>
        requestSourceManagement(
          selectedItems.length ? selectedItems.map((item) => item.path) : folder ? [folder] : [],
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
        setSelected(new Set(result.path ? [result.path] : []))
        anchor.current = result.path ?? null
      } else if (dialog.kind === 'remove') {
        await window.aiOffice.removeWorkspaceFolder(dialog.root.path)
        setSelected((old) => new Set([...old].filter((path) => !isWithin(path, dialog.root.path))))
        if (folder && isWithin(folder, dialog.root.path)) navigate({ kind: 'home' })
        setCutItems((old) => old.filter((item) => !isWithin(item.path, dialog.root.path)))
        await loadRoots()
      } else if (dialog.kind === 'delete') {
        const files = dialog.items.filter((item) => item.kind === 'file').map((item) => item.path)
        if (files.length) await window.aiOffice.deleteFiles(files)
        for (const item of dialog.items.filter((item) => item.kind === 'folder'))
          await window.aiOffice.deleteFolder(item.path)
        clearSelection()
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
    setPageView('files')
    setHistoryOpen(false)
    requestAnimationFrame(() => {
      searchInput.current?.focus()
      searchInput.current?.select()
    })
  }, [])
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
        clearSelection()
        setCutItems([])
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  }, [clearSelection, closeMenu, focusSearch, showFiles])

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
  const chatFiles = selectedItems.filter((item) => item.kind === 'file').map((item) => item.path)
  const chatDirectories = selectedItems
    .filter((item) => item.kind === 'folder')
    .map((item) => item.path)
  const selectChatFiles = () => {
    setPageView('files')
    if (chatModeRef.current === 'agent') {
      setChatOpen(false)
      if (location.kind === 'home') setWorkspaceLanding(true)
    }
    void window.aiOfficeTabs.activate('home').catch(failure)
    setTimeout(() => explorer.current?.querySelector<HTMLElement>('.ex-file-list')?.focus(), 0)
  }

  const openWorkspaceChat = () => {
    if (location.kind === 'home' && roots[0])
      navigate({ kind: 'folder', path: effectiveChatFolder ?? roots[0].path })
    setChatMode('workspace')
    showAssistant()
  }

  const showLocation = (next: Location) => {
    setChatMode('workspace')
    navigate(next)
  }
  const selectFolderTab = (id: string) => {
    const tab = folderTabs.tabs.find((entry) => entry.id === id)
    if (tab) setWorkspaceLanding(tab.history.entries[tab.history.index].kind === 'home')
    folderTabs.select(id)
    setPageView('files')
    setChatMode('workspace')
    setHistoryOpen(false)
    void window.aiOfficeTabs.activate('home').catch(failure)
  }
  const submitAddress = () => {
    const path = address.trim()
    if (!rootFor(path, browsingRoots)) {
      notify(t('notMounted'), true)
      return
    }
    showLocation({ kind: 'folder', path })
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
      {folderTabsTarget &&
        createPortal(
          <>
            <div role="tablist" aria-label={t('rootTabs')} className="ex-folder-tab-list">
              {folderTabs.tabs.map((tab) => {
                const entry = tab.history.entries[tab.history.index]
                const label = entry.kind === 'folder' ? basename(entry.path) : t(entry.kind)
                const active =
                  tab.id === folderTabs.active.id && !editorActive && pageView === 'files'
                return (
                  <div key={tab.id} className={`ex-folder-tab${active ? ' active' : ''}`}>
                    <button
                      type="button"
                      role="tab"
                      data-folder-tab={tab.id}
                      aria-selected={active}
                      title={entry.kind === 'folder' ? entry.path : label}
                      onClick={() => selectFolderTab(tab.id)}
                      onKeyDown={(event) => {
                        const step =
                          event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
                        if (!step) return
                        event.preventDefault()
                        const index = folderTabs.tabs.indexOf(tab)
                        const next =
                          folderTabs.tabs[
                            (index + step * (dir === 'rtl' ? -1 : 1) + folderTabs.tabs.length) %
                              folderTabs.tabs.length
                          ]
                        selectFolderTab(next.id)
                        const buttons =
                          event.currentTarget.parentElement?.parentElement?.querySelectorAll<HTMLButtonElement>(
                            '[role="tab"]',
                          )
                        buttons?.[folderTabs.tabs.indexOf(next)]?.focus()
                      }}
                    >
                      <Icon name={entry.kind === 'folder' ? 'folder' : 'home'} size={16} />
                      <span>{label}</span>
                    </button>
                    {folderTabs.tabs.length > 1 && (
                      <button
                        type="button"
                        className="ex-folder-tab-close"
                        aria-label={`${t('close')} ${label}`}
                        onClick={() => folderTabs.close(tab.id)}
                      >
                        <Icon name="close" size={12} />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          </>,
          folderTabsTarget,
        )}
      <div
        className={`ex-body ex-desktop-body${pageView === 'agent' ? ' showing-agent' : ''}${showFiles && chatOpen && (location.kind !== 'home' || !workspaceLanding) ? ' showing-chat' : ''}`}
      >
        <TabBar
          folderTabsRef={setFolderTabsTarget}
          agentTab={
            agentOpened
              ? {
                  active: pageView === 'agent',
                  label: agentLabels.agent,
                  onActivate: () => openAgent(),
                  onClose: closeAgent,
                }
              : undefined
          }
          schedulerTab={
            schedulerVisited
              ? {
                  active: pageView === 'scheduler',
                  label: schedulerTitle,
                  onActivate: openScheduler,
                  onClose: closeScheduler,
                }
              : undefined
          }
          settingsTab={
            settingsVisited
              ? {
                  active: pageView === 'settings',
                  onActivate: () => openSettings(),
                  onClose: requestSettingsClose,
                }
              : undefined
          }
        />
        <header className="ex-agent-ribbon" hidden={pageView !== 'agent'}>
          <button
            type="button"
            className="ex-command ex-agent-back"
            data-testid="shell-agent-back"
            title={t('back')}
            onClick={leaveAgent}
          >
            <Icon name="left" />
            <span>{t('back')}</span>
          </button>
          <span className="ex-agent-ribbon-title">{agentLabels.agent}</span>
        </header>
        {!editorActive && (
          <>
            <div className="ex-address-row" hidden={pageView !== 'files'}>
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
                    <button onClick={() => showLocation({ kind: 'home' })}>{t('home')}</button>
                    {crumbs.map((crumb) => (
                      <span key={crumb.path}>
                        <Icon name="chevron" size={12} />
                        <button
                          title={crumb.path}
                          onClick={() => showLocation({ kind: 'folder', path: crumb.path })}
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
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
            </div>
            <div
              className="ex-command-bar"
              hidden={pageView !== 'files'}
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
              {(selectedItems.length > 0 ||
                selectingFolders.size > 0 ||
                (folder && cutItems.length > 0)) && (
                <>
                  {selectedItems.length > 0 && (
                    <>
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
                  {(selectedItems.length > 0 || selectingFolders.size > 0) && (
                    <button
                      className="ex-command ex-clear-selection"
                      aria-label={t('clearSelection')}
                      title={t('clearSelection')}
                      onClick={() => {
                        clearSelection()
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
              {(folder || selectedItems.length > 0 || indexBusy) && (
                <button
                  className="ex-command ex-sources-menu"
                  aria-label={SOURCE_LABELS[lang].sources}
                  title={indexBusy ? s('Indexing selected files') : SOURCE_LABELS[lang].sources}
                  aria-haspopup="menu"
                  aria-expanded={menu?.anchor?.dataset.fileMenu === 'sources'}
                  aria-busy={indexBusy}
                  data-file-menu="sources"
                  disabled={!folder && !selectedItems.length}
                  onClick={(event) => toolbarMenu(event, sourceActions())}
                >
                  <Icon
                    name={indexBusy ? 'refresh' : 'index'}
                    className={indexBusy ? 'nawa-index-spinner' : undefined}
                  />
                  <span className="ex-command-label">{SOURCE_LABELS[lang].sources}</span>
                  <Icon name="down" size={12} />
                </button>
              )}
              <div className="nawa-files-index-target" ref={setIndexTarget} />
              <span className="ex-command-spacer" />
              <button
                className="ex-command"
                aria-label={t('detailsPane')}
                title={t('detailsPane')}
                aria-pressed={folderTabs.active.detailsVisible}
                onClick={folderTabs.toggleDetails}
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
          <div className="ex-sidebar-brand">
            <button
              type="button"
              className="ex-sidebar-home"
              data-testid="shell-home"
              title={t('home')}
              aria-label={t('home')}
              onClick={() => showLocation({ kind: 'home' })}
            >
              <span
                className="ex-sidebar-logo"
                data-testid="shell-window-brand"
                role="img"
                aria-label="Nawa"
              >
                <NawaBrandLogo collapsed={navigationIsCollapsed} />
              </span>
            </button>
            <button
              type="button"
              className="ex-sidebar-toggle"
              aria-label={navigationIsCollapsed ? t('expandNavigation') : t('collapseNavigation')}
              title={navigationIsCollapsed ? t('expandNavigation') : t('collapseNavigation')}
              aria-expanded={!navigationIsCollapsed}
              onClick={() =>
                compactShell
                  ? setCompactNavigationExpanded((value) => !value)
                  : setNavigationCollapsed((value) => !value)
              }
            >
              <Icon name="pane" size={20} />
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
                onClick={() => showLocation({ kind: 'home' })}
              >
                <Icon name="home" />
                <span>{t('home')}</span>
              </button>
              <button
                type="button"
                className="ex-nav-destination"
                title={agentLabels.workspaceAgent}
                aria-label={agentLabels.workspaceAgent}
                data-testid="shell-show-chat"
                aria-current={
                  showFiles &&
                  chatOpen &&
                  !showHome &&
                  location.kind !== 'recent' &&
                  location.kind !== 'starred'
                    ? 'page'
                    : undefined
                }
                onClick={openWorkspaceChat}
              >
                <Icon name="chat" />
                <span>{agentLabels.workspaceAgent}</span>
              </button>
              <button
                type="button"
                className="ex-nav-destination"
                title={agentLabels.agent}
                aria-label={agentLabels.agent}
                aria-current={pageView === 'agent' ? 'page' : undefined}
                data-testid="shell-destination-chat"
                onClick={() => openAgent()}
              >
                <Icon name="sparkles" />
                <span>{agentLabels.agent}</span>
              </button>
              <button
                type="button"
                className="ex-nav-destination"
                title={schedulerTitle}
                aria-label={schedulerTitle}
                aria-current={pageView === 'scheduler' ? 'page' : undefined}
                data-testid="shell-destination-scheduler"
                onClick={openScheduler}
              >
                <Icon name="calendar" />
                <span>{schedulerTitle}</span>
              </button>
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
              {(['recent', 'starred'] as const).map((kind) => (
                <button
                  key={kind}
                  className="ex-nav-destination"
                  title={t(kind)}
                  aria-current={showFiles && location.kind === kind ? 'page' : undefined}
                  data-testid={`shell-destination-${kind}`}
                  onClick={() => showLocation({ kind })}
                >
                  <Icon name={kind === 'starred' ? 'star' : kind} />
                  <span>{t(kind)}</span>
                </button>
              ))}
              <div className="ex-navigation-divider" />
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
                  revision={revision}
                  selectedPath={folder ?? undefined}
                  selected={new Set([...selected, ...checks.checked])}
                  mixed={checks.mixed}
                  selecting={selectingFolders}
                  onSelect={(item, options) => {
                    knownTreeItems.current.set(item.path, item)
                    choose(item.path, options)
                  }}
                  get={directory}
                  load={loadDirectory}
                  navigate={(path) => showLocation({ kind: 'folder', path })}
                  onContext={(event, item, isRoot) => showItemMenu(event, item, isRoot)}
                  onRemoveRoot={(root) => beginDialog({ kind: 'remove', root })}
                  busy={busy}
                />
              </div>
              <div className="ex-navigation-divider" />
              <button
                ref={historyButtonRef}
                className="ex-nav-destination"
                title={s('Conversation history')}
                aria-expanded={historyOpen}
                data-testid="shell-destination-history"
                onClick={() => setHistoryOpen((value) => !value)}
              >
                <Icon name="recent" />
                <span>{s('Conversation history')}</span>
              </button>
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
            onClick={() => void act(() => window.aiOffice.openHelp())}
          >
            <Icon name="help" />
            <span>{homeText('navUserGuide')}</span>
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
        <main
          ref={center}
          className="ex-center ex-desktop-center"
          hidden={pageView !== 'files'}
          aria-label={editorActive ? t('editor') : t('files')}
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
          ) : (
            <div
              id="shell-section-panel"
              className={`nawa-files-panel ex-browser${location.kind === 'home' ? ' is-home-dashboard' : ''}`}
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
              {location.kind === 'home' && (
                <HomeDashboard
                  active={showFiles}
                  revision={revision}
                  onWorkspace={openWorkspaceChat}
                  onAgent={() => openAgent()}
                  onOpenWorkspace={enterWorkspace}
                  onOpenAgent={enterAgent}
                />
              )}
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
              {location.kind === 'home' && (
                <h2 className="ex-home-files-heading">{t('recentFiles')}</h2>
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
                        {search
                          ? t('noResultsHelp')
                          : folder
                            ? t('emptyHelp')
                            : t('recentEmptyHelp')}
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
                {folderTabs.active.detailsVisible && (
                  <aside className="ex-file-details" aria-label={t('details')}>
                    <header>
                      <h2>{t('details')}</h2>
                      <button
                        className="ex-tool"
                        aria-label={t('close')}
                        onClick={folderTabs.toggleDetails}
                      >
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
          )}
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
        {showFiles && chatOpen && (location.kind !== 'home' || !workspaceLanding) && (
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
          historyPanel={historyPanel}
          mode={pageView === 'agent' ? 'agent' : 'workspace'}
          historyAnchor={historyButtonRef}
          historyOpen={historyOpen}
          onHistoryOpenChange={handleHistoryOpenChange}
          onShowChat={showAssistant}
          agent={
            agentOpened && !!window.nawaGeneralAgent ? (
              <Suspense fallback={<p role="status">{agentLabels.loading}</p>}>
                <GeneralAgentChat
                  visible={pageView === 'agent' && chatMode === 'agent'}
                  workspaceFolder={effectiveChatFolder}
                  scopePaths={chatFiles}
                  scopeDirs={chatDirectories}
                  onSelectFiles={selectChatFiles}
                  focusTitleRequest={agentFocusRequest}
                  request={agentRequest}
                  onSessionsChange={setSessions}
                  onSessionChange={setCurrentAgentId}
                  onOpenModels={() => openSettings('aiModel')}
                  onAddFolder={() => void addRoot()}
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
          selectedFiles={selectedItems
            .filter((item) => item.kind === 'file')
            .map((item) => item.path)}
          onOpenSettings={() => openSettings('knowledge')}
          onClose={closeAssistant}
          assistant={
            <WorkspaceChat
              navigationReady={!rootsLoading}
              request={workspaceRequest}
              currentAgentId={currentAgentId}
              folder={effectiveChatFolder}
              folderName={
                effectiveChatFolder ? basename(effectiveChatFolder) : s('Workspace selection')
              }
              registeredRoots={roots.map((root) => root.path)}
              onOpenAgentHistory={window.nawaGeneralAgent ? enterAgent : undefined}
              onActivateWorkspaceMode={() => setChatMode('workspace')}
              onSelectFiles={selectChatFiles}
              onNavigateToFolder={(path) => {
                if (path === null) {
                  setChatFolder(null)
                  navigate({ kind: 'home' }, { clearSelection: true, workspaceLanding: false })
                  return true
                }
                if (!rootFor(path, roots)) {
                  notify(s('This folder is not in a registered workspace.'), true)
                  return false
                }
                navigate({ kind: 'folder', path }, { clearSelection: true })
                return true
              }}
              onAddFolder={() => {
                void addRoot()
              }}
              scopePaths={chatFiles}
              scopeDirs={chatDirectories}
              onOpenFile={openFile}
              onOpenModels={() => openSettings('aiModel')}
              onClose={closeAssistant}
            />
          }
        />
        <div
          className="ex-history-page"
          hidden={!historyOpen}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              setHistoryOpen(false)
              historyButtonRef.current?.focus()
            }
          }}
        >
          <header>
            <h2>{s('Conversation history')}</h2>
            <button
              className="ex-tool"
              aria-label={s('Close history')}
              onClick={() => setHistoryOpen(false)}
            >
              <Icon name="close" size={16} />
            </button>
          </header>
          <div ref={setHistoryPanel} className="ex-history-content" />
        </div>
        <footer className="ex-desktop-status" role="status" aria-busy={selectingFolders.size > 0}>
          <span>
            {editorActive
              ? (editorTab?.filePath ?? editorTab?.title)
              : pageView === 'settings'
                ? t('settings')
                : pageView === 'scheduler'
                  ? schedulerTitle
                  : pageView === 'agent'
                    ? agentLabels.agent
                    : `${items.length.toLocaleString(dateLocale)} ${t('items')}`}
          </span>
          {showFiles && (
            <>
              <span className="ex-selection-count">
                {chatFiles.length.toLocaleString(dateLocale)} {t('selected')}
              </span>
            </>
          )}
        </footer>
      </div>
      {menu && <Menu {...menu} actions={menuRows()} onClose={closeMenu} />}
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
            selectedFiles={selectedItems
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
