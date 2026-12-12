// Modified for Nawa: product branding and upgrade compatibility.
import { useSidebarText } from './sidebar-i18n'
import { WorkspaceControlPanel } from './WorkspaceControlPanel'
import { initialChatMode, rememberChatMode, type ChatMode } from './chat-mode'
import { StarredGroupFilter, StarredGroupPicker } from './StarredGroups'
import { PanelDialog } from './PanelDialog'
import { RagToolbar } from '../rag/RagToolbar'
import { AnalyticsToolbar } from '../analytics/AnalyticsToolbar'
import { RagBadge, useRagStatuses } from '../rag/RagStatus'
import { AnalyticsBadge, useAnalyticsStatuses } from '../analytics/AnalyticsStatus'
import type { SelectedFileActions } from './IndexSelectedButton'
import { fileChatSelection, fileIndexAction } from './file-chat-actions'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { activeSession, ShellNavigation, useAgentSessions } from '../navigation/ShellNavigation'
import {
  initialShellPanel,
  rememberShellPanel,
  type ShellPanel,
  type ShellPanelName,
  SHELL_SECTION_PANEL_ID,
} from '../navigation/shell-panel-state'
import '../navigation/unified-shell.css'
import { useWorkspaceRuns } from '../chat/useWorkspaceRuns'
import { SidebarPattern } from '../appearance/EmptySpacePattern'
import '../navigation/navigation.css'
import type { CSSProperties, MouseEvent } from 'react'
import type { FolderRoot, HomeApi, RecentPage } from '../../../shared/home-api'
import type { TabSummary } from '../../../shared/tabs-api'
import type { ExplorerLayout } from '../../../shared/explorer-layout'
import { useI18n } from '../locale'
import type { SettingsSection, SettingsTarget } from '../SettingsModal'
import { WorkspaceChat } from '../WorkspaceChat'
import { generalAgentLabels } from '../general-agent/labels'
import { SourceManagementPanel } from '../SourceStatus'
import { chatUxLabels } from '../i18n/strings-chat-ux'
import { requestSourceManagement, sourceManagementPaths } from '../source-management-events'
import { FilePreview } from '../FilePreview'
import { DirectoryTree } from './Tree'
import { FileList } from './FileList'
import { FolderGlyph, Icon } from './Icons'
import { Dialog, Menu, Splitter, ToolButton, useEditorSlot } from './Controls'
import type { MenuAction } from './Controls'
import { ExplorerSettings } from './Settings'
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
  validName,
  visit,
} from './model'
import type { Item, Location, Navigation, Preferences, SortKey } from './model'
import './explorer.css'

declare global {
  interface Window {
    aiOffice: HomeApi
    nawaExplorer?: { setLayout: (layout: ExplorerLayout) => void }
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

export function ExplorerHome({ editorTab }: Props) {
  const { lang, dateLocale, t: homeText } = useI18n()
  const { s, dir } = useSidebarText()
  const [panel, setPanel] = useState<ShellPanel>(initialShellPanel)
  const settingsOpen = panel === 'settings'
  const [panelWidth, setPanelWidth] = useState(() => {
    try {
      const stored = Number(localStorage.getItem('nawa.shell.panel-width.v1'))
      return stored >= 300 && stored <= 560 ? stored : 360
    } catch {
      return 360
    }
  })
  const settingsCloseRequest = useRef<(() => void) | null>(null)
  const [chatMode, setChatMode] = useState<ChatMode>(initialChatMode)
  const [agentOpened, setAgentOpened] = useState(chatMode === 'agent')
  const [agentRequest, setAgentRequest] = useState<{ key: number; id: string | null }>()
  const [workspaceRequest, setWorkspaceRequest] = useState<{ key: number; id: string }>()
  const [currentAgentId, setCurrentAgentId] = useState<string | null>(null)
  const [sessions, setSessions] = useAgentSessions(agentOpened)
  const [agentFocusRequest, setAgentFocusRequest] = useState(0)
  const [agentComposerFocusRequest, setAgentComposerFocusRequest] = useState(0)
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
  useEffect(() => rememberShellPanel(panel), [panel])
  useEffect(() => {
    try {
      localStorage.setItem('nawa.shell.panel-width.v1', String(panelWidth))
    } catch {
      /* Optional preference. */
    }
  }, [panelWidth])
  useEffect(() => rememberChatMode(chatMode), [chatMode])
  const t = explorerText(lang)
  const [prefs, setPrefs] = useState<Preferences>(() => {
    try {
      return parsePreferences(localStorage.getItem(PREFERENCES_KEY))
    } catch {
      return { ...DEFAULT_PREFERENCES }
    }
  })
  const [roots, setRoots] = useState<FolderRoot[]>([])
  const registeredRoots = useRef<FolderRoot[]>([])
  const [rootsLoading, setRootsLoading] = useState(true)
  const [activeRoot, setActiveRoot] = useState<string | null>(null)
  const [chatFolder, setChatFolder] = useState<string | null>(null)
  const [history, setHistory] = useState<Navigation>({ entries: [{ kind: 'home' }], index: 0 })
  const [revision, setRevision] = useState(0)
  const [selected, setSelected] = useState(new Set<string>())
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const [treeItems, setTreeItems] = useState<Item[]>([])
  const knownTreeItems = useRef(new Map<string, Item>())
  const updateTreeItems = useCallback((items: Item[]) => {
    knownTreeItems.current = new Map([
      ...[...knownTreeItems.current].filter(([path]) => selectedRef.current.has(path)),
      ...items.map((item) => [item.path, item] as const),
    ])
    setTreeItems(items)
  }, [])
  const [starredGroup, setStarredGroup] = useState<string | null>(null)
  const [groupPaths, setGroupPaths] = useState<string[] | null>(null)
  const anchor = useRef<string | null>(null)
  const [search, setSearch] = useState('')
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
  const [settingsTarget, setSettingsTarget] = useState<SettingsTarget | null>(() =>
    panel === 'settings' ? { section: 'general' } : null,
  )
  const settingsReturnFocus = useRef<HTMLElement | null>(null)
  const openSettings = useCallback((section: SettingsSection | SettingsTarget = 'general') => {
    const focused = document.activeElement
    if (focused instanceof HTMLElement && !focused.closest('.set-panel-host'))
      settingsReturnFocus.current = focused
    setSettingsTarget(typeof section === 'string' ? { section } : section)
    setHistoryOpen(false)
    setPanel('settings')
  }, [])
  useEffect(
    () =>
      window.aiOffice.onOpenSettings?.((target) => {
        openSettings(target.section as SettingsSection)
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
  const treeMode = location.kind === 'home' || location.kind === 'folder'
  const editorActive = !!editorTab && editorTab.kind !== 'home'
  const currentRootPath = folder ? rootFor(folder, roots) : undefined
  const currentFolderRoot = roots.find((root) => samePath(root.path, currentRootPath || ''))
  // The Files panel owns its browsing location, even while a document stays open.
  const state = folder ? directory(folder) : undefined
  const showFiles = panel === 'files'
  const compactShell = windowWidth < 900
  const inspectorVisible = !editorActive
  const effectivePanelWidth = Math.min(
    panelWidth,
    Math.max(260, windowWidth - (compactShell ? 60 : 420)),
  )
  const title = folder
    ? basename(folder)
    : t(location.kind === 'home' ? 'files' : (location.kind as 'recent' | 'starred'))
  const suspended =
    !!menu ||
    !!dialog ||
    !!groupPaths ||
    !!fileTools ||
    !!fileDetails ||
    fileOverlayOpen ||
    historyOpen ||
    (compactShell && panel !== null)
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
    void window.aiOfficeTabs.activate('home').catch(failure)
    if (compactShell) setPanel(null)
  }
  const closeAssistant = () => setPanel(null)
  const closeSection = () => {
    if (settingsOpen && settingsCloseRequest.current) {
      settingsCloseRequest.current()
      return
    }
    const previous = panel
    setPanel(null)
    requestAnimationFrame(() =>
      explorer.current
        ?.querySelector<HTMLElement>(`[data-testid="shell-destination-${previous}"]`)
        ?.focus(),
    )
  }
  const toggleSection = (next: ShellPanelName) => {
    if (panel === next) {
      closeSection()
      return
    }
    setMenu(null)
    setHistoryOpen(false)
    if (next === 'settings') {
      settingsReturnFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
      setSettingsTarget((current) => current ?? { section: 'general' })
    }
    setPanel(next)
  }
  const handleHistoryOpenChange = useCallback((open: boolean) => {
    setHistoryOpen(open)
  }, [])
  const openAgent = (id?: string | null) => {
    if (id !== undefined) setAgentRequest((prev) => ({ key: (prev?.key ?? 0) + 1, id }))
    setChatMode('agent')
    setAgentOpened(true)
    showAssistant()
  }

  const changeChatMode = (mode: ChatMode) => {
    if (mode === 'agent') {
      setAgentComposerFocusRequest((value) => value + 1)
      setChatMode('agent')
      setAgentOpened(true)
      showAssistant()
    } else {
      setChatMode('workspace')
      showAssistant()
    }
    requestAnimationFrame(() =>
      explorer.current
        ?.querySelector<HTMLElement>('.nawa-workspace-panel:not([hidden]) .nawa-chat-mode')
        ?.focus(),
    )
  }

  const enterAgent = (id?: string | null) => {
    setAgentFocusRequest((value) => value + 1)
    openAgent(id)
  }
  const enterWorkspace = (id: string) => {
    setWorkspaceRequest((previous) => ({ key: (previous?.key ?? 0) + 1, id }))
    setChatMode('workspace')
    showAssistant()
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
      setActiveRoot(
        (old) =>
          result.find((root) => old && samePath(root.path, old))?.path ?? result[0]?.path ?? null,
      )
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
  }, [failure])
  useEffect(() => {
    void loadRoots()
    const off = window.aiOffice.onWorkspaceRootsChanged(() => {
      void loadRoots()
    })
    return () => {
      rootSequence.current++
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
      setActiveRoot(currentFolderRoot.path)
    }
  }, [folder, currentFolderRoot, loadDirectory, revision])
  useEffect(() => {
    if (location.kind === 'folder') {
      pageSequence.current++
      setPageLoading(false)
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
    return () => {
      pageSequence.current++
    }
  }, [location.kind, revision, starredGroup])
  const navigate = useCallback(
    (next: Location, options?: { preserveFilter?: boolean; clearSelection?: boolean }) => {
      setPanel('files')
      setHistory((old) => visit(old, next))
      if (next.kind === 'folder') setChatFolder(next.path)
      if (options?.clearSelection) setSelected(new Set())
      anchor.current = null
      if (!options?.preserveFilter) setSearch('')
      setHistoryOpen(false)
      setNotice(null)
    },
    [],
  )
  const toggleCollection = (kind: 'recent' | 'starred') => {
    const previousFolder = history.entries
      .slice(0, history.index)
      .reverse()
      .find((entry) => entry.kind === 'folder' && rootFor(entry.path, roots))
    navigate(
      location.kind === kind
        ? (previousFolder ?? (activeRoot ? { kind: 'folder', path: activeRoot } : { kind: 'home' }))
        : { kind },
    )
  }
  const moveHistory = (delta: number) => {
    if (settingsOpen && delta < 0) {
      closeSection()
      return
    }
    const next = history.index + delta
    if (next < 0 || next >= history.entries.length) return
    const target = history.entries[next]
    if (target.kind === 'folder') setChatFolder(target.path)
    setPanel('files')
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
      const picked = await window.aiOffice.pickWorkspaceFolder()
      if (picked) {
        const mounted = await loadRoots()
        setActiveRoot(rootFor(picked.path, mounted) ?? null)
        navigate({ kind: 'folder', path: picked.path })
      }
    } catch (error) {
      failure(error)
    } finally {
      setBusy(false)
    }
  }
  const allItems = useMemo<Item[]>(() => {
    return treeMode ? treeItems : page.entries.map((item) => ({ ...item, kind: 'file' as const }))
  }, [treeMode, treeItems, page.entries])
  const items = useMemo(() => {
    if (treeMode) return allItems
    const needle = search.trim().toLocaleLowerCase(dateLocale)
    return sortItems(
      needle
        ? allItems.filter((item) => item.name.toLocaleLowerCase(dateLocale).includes(needle))
        : allItems,
      prefs.sort,
      prefs.descending,
      dateLocale,
    )
  }, [allItems, treeMode, search, prefs.sort, prefs.descending, dateLocale])
  // Checked sources stay explicit while users browse folders, collections and previews.
  const selectedItems = [...selected].flatMap((path) => {
    const item = allItems.find((entry) => entry.path === path) ?? knownTreeItems.current.get(path)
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
  const cutPaths = new Set(clipboardMode === 'cut' ? cutItems.map((item) => item.path) : [])
  const choose = (
    path: string,
    options: { toggle?: boolean; range?: boolean; additive?: boolean },
  ) => {
    for (const item of items) knownTreeItems.current.set(item.path, item)
    if (options.range)
      setSelected((previous) =>
        selectRange(
          items.map((item) => item.path),
          anchor.current,
          path,
          previous,
          !!options.additive,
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
    for (const item of items) knownTreeItems.current.set(item.path, item)
    setSelected((old) =>
      toggle && items.length > 0 && items.every((item) => old.has(item.path))
        ? new Set([...old].filter((path) => !items.some((item) => item.path === path)))
        : new Set([...old, ...items.map((item) => item.path)]),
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
    setPanel('files')
    void window.aiOfficeTabs.activate('home').catch(failure)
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
    setSelected(new Set(list.map((item) => item.path)))
    showAssistant()
  }
  const fileActions = (list: Item[], isRoot = false): MenuAction[] => {
    const one = list.length === 1 ? list[0] : undefined,
      protectedSelection = isRoot || list.some(protectedItem)
    const selection = fileChatSelection(list, roots, folder)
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
      {
        label: t(
          selection.files.length === list.length
            ? list.length === 1
              ? 'chatWithFile'
              : 'chatWithFiles'
            : 'ask',
        ),
        icon: 'chat',
        action: () => ask(list),
      },
      ...(selection.files.length
        ? [
            ...(indexing.searchable || selection.tables.length
              ? [
                  {
                    id: 'index-for-chat',
                    label: t(indexing.label),
                    hint: t('indexForChatHelp'),
                    icon:
                      indexing.label === 'refreshForChat'
                        ? ('refresh' as const)
                        : ('index' as const),
                    disabled: !selection.folder || indexBusy,
                    action: () => prepareFiles('all'),
                  },
                ]
              : []),
            ...(selection.tables.length
              ? [
                  {
                    label: t('prepareTables'),
                    icon: 'table' as const,
                    hint: t('prepareTablesHelp'),
                    disabled: !selection.folder || indexBusy,
                    action: () => prepareFiles('analysis'),
                  },
                ]
              : []),
            {
              label: t('filePreparationDetails'),
              icon: 'info' as const,
              disabled: !selection.authorized,
              action: () => setFileDetails([...selection.files]),
            },
          ]
        : []),
      {
        label: t('cut'),
        icon: 'cut',
        disabled: protectedSelection,
        shortcut: 'Ctrl+X',
        divider: true,
        action: () => beginCut(list),
      },
      { label: t('copy'), icon: 'copy', shortcut: 'Ctrl+C', action: () => beginCopy(list) },
      {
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
  const toolbarMenu = (event: MouseEvent, actions: MenuAction[]) => {
    const trigger = event.currentTarget as HTMLElement
    const rect = event.currentTarget.getBoundingClientRect()
    setMenu((current) =>
      current?.anchor === trigger
        ? null
        : { x: rect.left, y: rect.bottom + 6, actions, anchor: trigger },
    )
  }
  const sortActions = (): MenuAction[] => [
    ...(['name', 'modified', 'type', 'size'] as const).map((key) => ({
      label: `${t('sort')}: ${t(key)}`,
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
  const fileOptionsActions = (): MenuAction[] => [
    {
      label: t('openFile'),
      icon: 'fileOpen',
      action: () => {
        void act(() => window.aiOffice.browse())
      },
    },
    ...(folder
      ? [
          {
            label: t('newFolderTitle'),
            icon: 'folderAdd' as const,
            disabled: busy,
            action: () => beginDialog({ kind: 'newFolder', parent: folder }),
          },
          ...(cutItems.length
            ? [
                {
                  label: t('paste'),
                  icon: 'paste' as const,
                  shortcut: 'Ctrl+V',
                  disabled: busy,
                  action: () => void paste(),
                },
              ]
            : []),
        ]
      : []),
    {
      label: chatUxLabels(lang).sourceManagerTitle,
      icon: 'library',
      divider: true,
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
    {
      label: t('back'),
      icon: 'left',
      shortcut: 'Alt+←',
      divider: true,
      disabled: history.index === 0,
      action: () => moveHistory(-1),
    },
    {
      label: t('forward'),
      icon: 'right',
      shortcut: 'Alt+→',
      disabled: history.index >= history.entries.length - 1,
      action: () => moveHistory(1),
    },
    {
      label: t('up'),
      icon: 'up',
      shortcut: 'Alt+↑',
      disabled: !upPath,
      action: () => {
        if (upPath) navigate({ kind: 'folder', path: upPath })
      },
    },
    { label: t('refresh'), icon: 'refresh', shortcut: 'F5', action: refresh },
    {
      label: t('compact'),
      checked: prefs.compact,
      divider: true,
      action: () => changePrefs({ compact: !prefs.compact }),
    },
    { label: t('resetFileView'), action: () => setPrefs({ ...DEFAULT_PREFERENCES }) },
  ]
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
        setSelected(new Set())
        anchor.current = null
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
    setPanel('files')
    setHistoryOpen(false)
    requestAnimationFrame(() => {
      searchInput.current?.focus()
      searchInput.current?.select()
    })
  }, [])
  const upPath =
    folder && currentRootPath && !samePath(folder, currentRootPath) ? parentPath(folder) : null
  const keyboardRef = useRef({
    moveHistory,
    refresh,
    paste,
    selectedItems,
    beginCut,
    beginCopy,
    copyPaths,
    up: () => {
      if (upPath && rootFor(upPath, roots)) navigate({ kind: 'folder', path: upPath })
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
      if (upPath && rootFor(upPath, roots)) navigate({ kind: 'folder', path: upPath })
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
        !e.target.closest('.nawa-files-panel, .nawa-files-header-actions')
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
        setSelected(new Set())
        setCutItems([])
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  }, [closeMenu, focusSearch, showFiles])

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
    setPanel('files')
    setTimeout(
      () =>
        explorer.current
          ?.querySelector<HTMLElement>(treeMode ? '.ex-tree-row[tabindex="0"]' : '.ex-file-list')
          ?.focus(),
      0,
    )
  }
  const sectionTitle = panel === 'settings' ? t('settings') : t('files')

  return (
    <div
      ref={explorer}
      className={`explorer nawa-shell${prefs.compact ? ' ex-compact' : ''}${editorActive ? ' ex-editor-active' : ''}${panel ? ' has-section' : ''}${compactShell ? ' is-compact-shell' : ''}`}
      data-testid="nawa-explorer"
      data-shell-panel={panel ?? 'none'}
      style={{ '--shell-panel-width': `${effectivePanelWidth}px` } as CSSProperties}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || panel === null || historyOpen)
          return
        if (
          !(event.target instanceof Element) ||
          !event.target.closest('.nawa-shell-section, .nawa-shell-rail') ||
          event.target.closest('[role="menu"], [popover], dialog') ||
          document.querySelector(
            'dialog[open], .ex-dialog-backdrop, .nawa-panel-backdrop, .ex-menu',
          )
        )
          return
        event.preventDefault()
        event.stopPropagation()
        closeSection()
      }}
    >
      <div className="ex-body nawa-shell-body">
        <ShellNavigation
          panel={panel}
          chatActive={!editorActive}
          historyOpen={historyOpen}
          historyAnchor={historyButtonRef}
          activity={activity}
          onTogglePanel={toggleSection}
          onShowChat={() => {
            setHistoryOpen(false)
            setPanel(null)
            void window.aiOfficeTabs.activate('home').catch(failure)
          }}
          onToggleHistory={() => setHistoryOpen((open) => !open)}
          onOpenActivity={openActivity}
          onHelp={() => void act(() => window.aiOffice.openHelp())}
        />
        {compactShell && panel && (
          <button
            type="button"
            className="nawa-section-backdrop"
            tabIndex={-1}
            aria-label={t('close')}
            onClick={closeSection}
          />
        )}
        <aside
          id={SHELL_SECTION_PANEL_ID}
          className="nawa-shell-section"
          data-section={panel ?? 'none'}
          hidden={panel === null}
          aria-labelledby="shell-section-title"
          dir={dir}
        >
          <header className="nawa-section-header">
            <h2 id="shell-section-title">{sectionTitle}</h2>
            <div
              className="nawa-files-header-actions"
              role="group"
              aria-label={t('files')}
              hidden={!showFiles}
            >
              <button
                type="button"
                className="ex-tool"
                data-testid="shell-files-add"
                aria-label={t('add')}
                title={t('add')}
                disabled={busy || rootsLoading}
                onClick={() => void addRoot()}
              >
                <Icon name="folderAdd" size={17} />
              </button>
              <div className="nawa-files-index-target" ref={setIndexTarget} />
              <button
                type="button"
                className="ex-tool"
                data-testid="shell-files-recent"
                aria-label={t('recent')}
                title={t('recent')}
                aria-pressed={location.kind === 'recent'}
                onClick={() => toggleCollection('recent')}
              >
                <Icon name="recent" size={17} />
              </button>
              <button
                type="button"
                className="ex-tool"
                data-testid="shell-files-starred"
                aria-label={t('starred')}
                title={t('starred')}
                aria-pressed={location.kind === 'starred'}
                onClick={() => toggleCollection('starred')}
              >
                <Icon name="star" size={17} />
              </button>
            </div>
            <button
              type="button"
              className="ex-tool nawa-section-close"
              aria-label={t('close')}
              title={t('close')}
              onClick={closeSection}
            >
              <Icon name="close" size={17} />
            </button>
          </header>
          <div
            className="nawa-section-view nawa-files-panel"
            hidden={!showFiles}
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
                    shortcut: 'Ctrl+V',
                    disabled: !folder || !cutItems.length || busy,
                    action: () => {
                      void paste()
                    },
                  },
                  {
                    label: t('newFolderTitle'),
                    icon: 'folderAdd',
                    disabled: !folder,
                    action: () => {
                      if (folder) beginDialog({ kind: 'newFolder', parent: folder })
                    },
                  },
                  { label: t('refresh'), icon: 'refresh', action: refresh },
                ],
              })
            }}
          >
            <div className="nawa-file-filter-row">
              <label className="nawa-file-filter" htmlFor="shell-file-filter">
                <Icon name="search" size={16} />
                <input
                  id="shell-file-filter"
                  ref={searchInput}
                  type="search"
                  aria-label={t('folderFilter')}
                  placeholder={`${t('folderFilter')}…`}
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && search) {
                      event.preventDefault()
                      event.stopPropagation()
                      setSearch('')
                    }
                  }}
                />
              </label>
              <button
                type="button"
                className="ex-tool"
                aria-label={t('sort')}
                title={t('sort')}
                aria-haspopup="menu"
                data-file-menu="sort"
                aria-expanded={menu?.anchor?.dataset.fileMenu === 'sort'}
                onClick={(event) => toolbarMenu(event, sortActions())}
              >
                <Icon name="sort" />
              </button>
              <button
                type="button"
                className="ex-tool ex-file-options"
                aria-label={homeText('moreActions')}
                title={homeText('moreActions')}
                aria-haspopup="menu"
                data-file-menu="options"
                aria-expanded={menu?.anchor?.dataset.fileMenu === 'options'}
                onClick={(event) => toolbarMenu(event, fileOptionsActions())}
              >
                <Icon name="more" />
              </button>
            </div>
            {location.kind !== 'home' && (
              <header className="ex-address-row">
                <nav aria-label={t('breadcrumb')} className="ex-breadcrumbs nawa-file-breadcrumbs">
                  <span className="ex-crumb">
                    <button type="button" onClick={() => navigate({ kind: 'home' })}>
                      {t('files')}
                    </button>
                  </span>
                  {crumbs.length ? (
                    crumbs.map((crumb, index) => (
                      <span className="ex-crumb" key={crumb.path}>
                        <Icon name="chevron" size={11} />
                        <button
                          type="button"
                          aria-current={index === crumbs.length - 1 ? 'page' : undefined}
                          onClick={() => navigate({ kind: 'folder', path: crumb.path })}
                          title={crumb.path}
                        >
                          {crumb.name}
                        </button>
                      </span>
                    ))
                  ) : (
                    <span className="ex-crumb">
                      <Icon name="chevron" size={11} />
                      <span aria-current="page">{title}</span>
                    </span>
                  )}
                </nav>
              </header>
            )}
            {selectedItems.length > 0 && (
              <div className="ex-selection-bar" role="group" aria-label={t('selectionActions')}>
                <span
                  className="ex-selection-summary"
                  role="status"
                  title={selectedItems.map((item) => item.path).join('\n')}
                >
                  {selectedItems.length.toLocaleString(dateLocale)} {t('selected')}
                  {selectedItems.some(
                    (item) => !items.some((visible) => visible.path === item.path),
                  ) && (
                    <span className="ex-selection-hidden"> · {t('includesHiddenSelection')}</span>
                  )}
                </span>
                <button
                  type="button"
                  className="ex-selection-chat"
                  onClick={() => ask(selectedItems)}
                >
                  <Icon name="chat" size={16} />
                  <span>{t('chatSelection')}</span>
                </button>
                <button
                  type="button"
                  className="ex-tool"
                  aria-label={t('selectionActions')}
                  title={t('selectionActions')}
                  aria-haspopup="menu"
                  data-file-menu="selection"
                  aria-expanded={menu?.anchor?.dataset.fileMenu === 'selection'}
                  onClick={(event) => {
                    const trigger = event.currentTarget
                    const rect = event.currentTarget.getBoundingClientRect()
                    setMenu((current) =>
                      current?.anchor === trigger
                        ? null
                        : {
                            x: rect.left,
                            y: rect.bottom + 6,
                            actions: [],
                            items: [...selectedItems],
                            anchor: trigger,
                          },
                    )
                  }}
                >
                  <Icon name="more" size={16} />
                </button>
                <ToolButton
                  icon="close"
                  label={t('clearSelection')}
                  onClick={() => setSelected(new Set())}
                />
              </div>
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
            <div
              className="ex-files-screen nawa-files-body"
              data-view={treeMode ? 'tree' : location.kind}
            >
              <div
                className="ex-tree-scroll nawa-pattern-tree-scroll nawa-files-tree-view"
                hidden={!treeMode}
              >
                <div className="nawa-pattern-tree-content">
                  {rootsLoading && !roots.length ? (
                    <p className="ex-nav-help" role="status">
                      {t('loading')}
                    </p>
                  ) : roots.length ? (
                    <DirectoryTree
                      roots={roots}
                      revision={revision}
                      active={showFiles && treeMode}
                      filter={treeMode ? search : ''}
                      preferences={prefs}
                      selected={selected}
                      cutPaths={cutPaths}
                      onVisibleItemsChange={updateTreeItems}
                      onSelect={(item, options) => {
                        knownTreeItems.current.set(item.path, item)
                        choose(item.path, options)
                      }}
                      onSelectAll={selectAll}
                      onRename={(item) =>
                        requestRename(selected.has(item.path) ? selectedItems : [item])
                      }
                      onDelete={(item) =>
                        requestDelete(selected.has(item.path) ? selectedItems : [item])
                      }
                      onRemoveRoot={(root) => beginDialog({ kind: 'remove', root })}
                      busy={busy}
                      selectedPath={editorTab?.filePath ?? folder ?? undefined}
                      get={directory}
                      load={loadDirectory}
                      navigate={(path) => navigate({ kind: 'folder', path })}
                      onOpenFile={(path) => {
                        navigate(
                          { kind: 'folder', path: parentPath(path) },
                          { preserveFilter: true },
                        )
                        openFile(path)
                      }}
                      onContext={(event, item, isRoot) => showItemMenu(event, item, isRoot)}
                    />
                  ) : (
                    <div className="ex-files-empty">
                      <FolderGlyph size={44} />
                      <h3>{t('chooseFolder')}</h3>
                      <p>{t('welcomeHelp')}</p>
                      <button
                        type="button"
                        className="ex-primary"
                        disabled={busy}
                        onClick={() => void addRoot()}
                      >
                        <Icon name="folderAdd" size={16} /> {t('add')}
                      </button>
                    </div>
                  )}
                </div>
                <SidebarPattern />
              </div>
              {!treeMode && (
                <div className="nawa-files-collection-view">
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
                      <FolderGlyph size={86} />
                      <h2>
                        {search
                          ? t('noResults')
                          : t(location.kind === 'starred' ? 'starredEmpty' : 'recentEmpty')}
                      </h2>
                      <p>
                        {search
                          ? t('noResultsHelp')
                          : t(location.kind === 'starred' ? 'starredEmptyHelp' : 'recentEmptyHelp')}
                      </p>
                      {search ? (
                        <button className="ex-secondary" onClick={() => setSearch('')}>
                          {t('clearSearch')}
                        </button>
                      ) : (
                        <div className="ex-empty-actions">
                          <button
                            className="ex-secondary"
                            onClick={() => {
                              void act(() => window.aiOffice.browse())
                            }}
                          >
                            {t('openFile')}
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <FileList
                      key={folder ?? location.kind}
                      items={items}
                      roots={roots}
                      selected={selected}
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
                  {page.entries.length < page.total && (
                    <div className="ex-pagination">
                      <span>
                        {page.entries.length.toLocaleString(dateLocale)} /{' '}
                        {page.total.toLocaleString(dateLocale)}
                      </span>
                      <button
                        disabled={pageLoading}
                        onClick={() => {
                          void loadMore()
                        }}
                      >
                        {pageLoading ? t('loading') : t('loadMore')}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <footer className="ex-status" title={t('fileInteractionHint')}>
              <span>
                {items.length.toLocaleString(dateLocale)} {t('items')}
              </span>
              <span className="ex-toolbar-spacer" />
              {!treeMode && (
                <>
                  <ToolButton
                    icon="list"
                    label={t('details')}
                    pressed={prefs.view === 'details'}
                    onClick={() => changePrefs({ view: 'details' })}
                  />
                  <ToolButton
                    icon="grid"
                    label={t('tiles')}
                    pressed={prefs.view === 'tiles'}
                    onClick={() => changePrefs({ view: 'tiles' })}
                  />
                </>
              )}
            </footer>
          </div>
          {settingsTarget && (
            <ExplorerSettings
              target={settingsTarget}
              visible={settingsOpen}
              closeRequestRef={settingsCloseRequest}
              onClose={() => {
                setPanel((current) => (current === 'settings' ? null : current))
                setSettingsTarget(null)
                requestAnimationFrame(() => {
                  const target = settingsReturnFocus.current
                  if (
                    target?.isConnected &&
                    !target.closest('[hidden], [inert]') &&
                    target.getClientRects().length
                  )
                    target.focus()
                  else
                    explorer.current
                      ?.querySelector<HTMLElement>('[data-testid="shell-destination-settings"]')
                      ?.focus()
                })
              }}
            />
          )}
        </aside>
        {panel && !compactShell && (
          <Splitter
            label={sectionTitle}
            className="nawa-section-splitter"
            value={effectivePanelWidth}
            min={300}
            max={Math.min(560, windowWidth - 420)}
            reverse={dir === 'rtl'}
            onChange={setPanelWidth}
          />
        )}
        <main
          ref={center}
          className="ex-center nawa-shell-main"
          aria-label={editorActive ? t('editor') : s('Chat')}
          inert={compactShell && panel !== null}
        >
          {notice && !showFiles && (
            <div className="ex-notice" role={notice.error ? 'alert' : 'status'}>
              {notice.text}
            </div>
          )}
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
          <WorkspaceControlPanel
            presentation="main"
            mode={chatMode}
            onModeChange={changeChatMode}
            historyAnchor={historyButtonRef}
            historyOpen={historyOpen}
            onHistoryOpenChange={handleHistoryOpenChange}
            onShowChat={showAssistant}
            agent={
              agentOpened && !!window.nawaGeneralAgent ? (
                <Suspense fallback={<p role="status">{agentLabels.loading}</p>}>
                  <GeneralAgentChat
                    visible={inspectorVisible && chatMode === 'agent'}
                    workspaceFolder={effectiveChatFolder}
                    scopePaths={chatFiles}
                    scopeDirs={chatDirectories}
                    onSelectFiles={selectChatFiles}
                    focusTitleRequest={agentFocusRequest}
                    focusComposerRequest={agentComposerFocusRequest}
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
            settingsOpen={settingsOpen}
            closeLabel={t('close')}
            folder={selectedFileScope}
            fileActionsRef={fileActionsRef}
            indexTarget={indexTarget}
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
                    navigate({ kind: 'home' }, { clearSelection: true })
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
        </main>
      </div>
      {menu && (
        <Menu
          {...menu}
          actions={menu.items ? fileActions(menu.items, menu.isRoot) : menu.actions}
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
