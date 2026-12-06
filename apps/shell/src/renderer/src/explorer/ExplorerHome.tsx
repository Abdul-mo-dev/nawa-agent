// Modified for Nawa: product branding and upgrade compatibility.
import { useSidebarText } from './sidebar-i18n'
import { aiPanelPhysicalSide, useAiPanelPrefs } from '@nawa/ui'
import type { PanelActivity } from './panel-state'
import { WorkspaceControlPanel } from './WorkspaceControlPanel'
import { initialChatMode, rememberChatMode, type ChatMode } from './chat-mode'
import { WorkspaceSearch } from './WorkspaceSearch'
import { StarredGroupFilter, StarredGroupPicker } from './StarredGroups'
import { PanelDialog } from './PanelDialog'
import { RagToolbar } from '../rag/RagToolbar'
import { AnalyticsToolbar } from '../analytics/AnalyticsToolbar'
import { RagBadge, useRagStatuses } from '../rag/RagStatus'
import { AnalyticsBadge, useAnalyticsStatuses } from '../analytics/AnalyticsStatus'
import type { SelectedFileActions } from './IndexSelectedButton'
import { fileChatSelection, fileIndexAction } from './file-chat-actions'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  activeSession,
  initialDestination,
  rememberDestination,
  ShellNavigation,
  useAgentSessions,
  type ShellDestination,
} from '../navigation/ShellNavigation'
import { HomeScreen } from '../navigation/HomeScreen'
import { useWorkspaceRuns } from '../chat/useWorkspaceRuns'
import { EmptySpacePattern, SidebarPattern } from '../appearance/EmptySpacePattern'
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
import { FolderGlyph, Icon, NawaIcon } from './Icons'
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
  sizeLabel,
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
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function ExplorerHome({ editorTab }: Props) {
  const { lang, dateLocale, t: homeText } = useI18n()
  const { s, dir } = useSidebarText()
  const { side: aiPanelSide } = useAiPanelPrefs()
  const [destination, setDestination] = useState<ShellDestination>(initialDestination)
  const [chatMode, setChatMode] = useState<ChatMode>(initialChatMode)
  const [agentOpened, setAgentOpened] = useState(chatMode === 'agent')
  const [agentRequest, setAgentRequest] = useState<{ key: number; id: string | null }>()
  const [workspaceRequest, setWorkspaceRequest] = useState<{ key: number; id: string }>()
  const [currentAgentId, setCurrentAgentId] = useState<string | null>(null)
  const [sessions, setSessions] = useAgentSessions(agentOpened)
  const [agentFocusRequest, setAgentFocusRequest] = useState(0)
  const [agentComposerFocusRequest, setAgentComposerFocusRequest] = useState(0)
  const [chatHistoryTarget, setChatHistoryTarget] = useState<HTMLDivElement | null>(null)
  const [chatHistoryOpen, setChatHistoryOpen] = useState(false)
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
  const workspaceSearchOpen = destination === 'search'
  useEffect(() => rememberDestination(destination), [destination])
  useEffect(() => rememberChatMode(chatMode), [chatMode])
  const [panelActivity, setPanelActivity] = useState<PanelActivity | undefined>()
  const t = explorerText(lang)
  const [prefs, setPrefs] = useState<Preferences>(() => {
    try {
      return parsePreferences(localStorage.getItem(PREFERENCES_KEY))
    } catch {
      return { ...DEFAULT_PREFERENCES }
    }
  })
  const [roots, setRoots] = useState<FolderRoot[]>([])
  const [rootsLoading, setRootsLoading] = useState(true)
  const [activeRoot, setActiveRoot] = useState<string | null>(null)
  const [history, setHistory] = useState<Navigation>({ entries: [{ kind: 'home' }], index: 0 })
  const [revision, setRevision] = useState(0)
  const [selected, setSelected] = useState(new Set<string>())
  const [starredGroup, setStarredGroup] = useState<string | null>(null)
  const [groupPaths, setGroupPaths] = useState<string[] | null>(null)
  const anchor = useRef<string | null>(null)
  const [search, setSearch] = useState('')
  const [searchExpanded, setSearchExpanded] = useState(false)
  const [previousSearchDestination, setPreviousSearchDestination] =
    useState<ShellDestination>('files')
  const closeWorkspaceSearch = useCallback(() => {
    setDestination(previousSearchDestination)
    requestAnimationFrame(() =>
      explorer.current
        ?.querySelector<HTMLElement>('[data-testid="shell-destination-search"]')
        ?.focus(),
    )
  }, [previousSearchDestination])
  const searchInput = useRef<HTMLInputElement>(null)
  const addressInput = useRef<HTMLInputElement>(null)
  const [editingAddress, setEditingAddress] = useState(false)
  const [address, setAddress] = useState('')
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState<{
    x: number
    y: number
    actions: MenuAction[]
    items?: Item[]
    isRoot?: boolean
  } | null>(null)
  const fileActionsRef = useRef<SelectedFileActions>(null)
  const [indexTarget, setIndexTarget] = useState<HTMLDivElement | null>(null)
  const [indexBusy, setIndexBusy] = useState(false)
  const [fileDetails, setFileDetails] = useState<Item[] | null>(null)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [name, setName] = useState('')
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [fileTools, setFileTools] = useState<'search' | 'tables' | 'sources' | null>(null)
  const [managedSources, setManagedSources] = useState<string[]>([])
  const [settingsTarget, setSettingsTarget] = useState<SettingsTarget | null>(null)
  const settingsReturnFocus = useRef<HTMLElement | null>(null)
  const openSettings = useCallback((section: SettingsSection | SettingsTarget = 'general') => {
    const focused = document.activeElement
    if (focused instanceof HTMLElement && !focused.closest('.set-panel-host'))
      settingsReturnFocus.current = focused
    setSettingsTarget(typeof section === 'string' ? { section } : section)
    setSettingsOpen(true)
  }, [])
  useEffect(
    () =>
      window.aiOffice.onOpenSettings?.((target) => {
        openSettings(target.section as SettingsSection)
      }),
    [openSettings],
  )
  useEffect(
    () =>
      window.aiOfficeTabs?.onChanged?.((tabs) => {
        if (tabs.find((tab) => tab.active)?.id !== (editorTab?.id ?? 'home')) setSettingsOpen(false)
      }),
    [editorTab?.id],
  )
  useEffect(() => {
    if (!settingsOpen) return
    const selectTab = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.tab-item'))
        setSettingsOpen(false)
    }
    document.addEventListener('pointerdown', selectTab, true)
    return () => document.removeEventListener('pointerdown', selectTab, true)
  }, [settingsOpen])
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
  const editorActive = !!editorTab && editorTab.kind !== 'home'
  const currentRootPath = folder ? rootFor(folder, roots) : undefined
  const currentFolderRoot = roots.find((root) => samePath(root.path, currentRootPath || ''))
  // Reveal the editor's root without replacing the Files selection or its return location.
  const treeRoot =
    (editorTab?.filePath && rootFor(editorTab.filePath, roots)) || currentRootPath || activeRoot
  const currentRoot = roots.find((root) => samePath(root.path, treeRoot || '')) ?? roots[0]
  const state = folder ? directory(folder) : undefined
  const showFiles = destination === 'files' && !editorActive && !settingsOpen
  const drawer = windowWidth < 1100
  const [drawerOpen, setDrawerOpen] = useState(false)
  useEffect(() => {
    if (!drawer || !showFiles) setDrawerOpen(false)
  }, [drawer, showFiles])
  const inspectorVisible = showFiles && prefs.pane !== 'none' && (!drawer || drawerOpen)
  const navigationVisible = prefs.navigationVisible && windowWidth >= 540
  const effectiveNavWidth = Math.min(prefs.navigationWidth, Math.max(180, windowWidth - 400))
  const maxInspectorWidth = Math.max(
    300,
    windowWidth - (navigationVisible ? effectiveNavWidth : 0) - 250,
  )
  const effectiveInspectorWidth = Math.min(prefs.inspectorWidth, maxInspectorWidth)
  const title = folder
    ? basename(folder)
    : t(location.kind === 'home' ? 'files' : (location.kind as 'recent' | 'starred'))
  const suspended =
    !!menu ||
    !!dialog ||
    !!groupPaths ||
    settingsOpen ||
    !!fileTools ||
    !!fileDetails ||
    chatHistoryOpen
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
    if (drawer) setDrawerOpen(true)
    changePrefs({ pane: 'ai' })
  }
  const closeAssistant = () => {
    if (drawer) setDrawerOpen(false)
    else changePrefs({ pane: 'none' })
  }

  const openDestination = (next: ShellDestination) => {
    setSettingsOpen(false)
    setEditingAddress(false)
    setMenu(null)
    setNotice(null)
    if (next === 'search' && destination !== 'search') setPreviousSearchDestination(destination)
    if (next === 'agent') setAgentOpened(true)
    setDestination(next)
    void window.aiOfficeTabs.activate('home').catch(failure)
  }
  const openAgent = (id?: string | null) => {
    if (id !== undefined) setAgentRequest((prev) => ({ key: (prev?.key ?? 0) + 1, id }))
    setChatMode('agent')
    setAgentOpened(true)
    openDestination('files')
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
    openDestination('files')
    showAssistant()
  }
  const openActivity = () =>
    workspaceAttention ? enterWorkspace(workspaceRun.id) : enterAgent(run?.id)
  const toggleNavigation = () => {
    changePrefs({ navigationVisible: !prefs.navigationVisible })
    // The wide sidebar and the collapsed toolbar render different buttons.
    requestAnimationFrame(() => {
      explorer.current
        ?.querySelector<HTMLElement>(
          '.ex-layout-controls .ex-tool, .ex-nav-hide:not([hidden]), .ex-quick-nav .ex-nav-toggle',
        )
        ?.focus()
    })
  }

  const openGeneralButton = window.nawaGeneralAgent && (
    <button
      className="ex-secondary"
      type="button"
      onClick={() => {
        enterAgent(run?.id)
      }}
    >
      <Icon name="code" size={15} />
      {generalAgentLabels(lang).open}
    </button>
  )

  const loadRoots = useCallback(async () => {
    const current = ++rootSequence.current
    setRootsLoading(true)
    try {
      const result = await window.aiOffice.workspaceRoots()
      if (current !== rootSequence.current) return result
      setRoots(result)
      setActiveRoot(
        (old) =>
          result.find((root) => old && samePath(root.path, old))?.path ?? result[0]?.path ?? null,
      )
      if (!restored.current) {
        restored.current = true
        try {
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
    (next: Location) => {
      setSettingsOpen(false)
      setDestination('files')
      setHistory((old) => visit(old, next))
      setSelected(new Set())
      anchor.current = null
      setSearch('')
      setEditingAddress(false)
      setNotice(null)
      void window.aiOfficeTabs.activate('home').catch(failure)
    },
    [failure],
  )
  const moveHistory = (delta: number) => {
    if (settingsOpen && delta < 0) {
      setSettingsOpen(false)
      return
    }
    if (workspaceSearchOpen && !editorActive && delta < 0) {
      closeWorkspaceSearch()
      return
    }
    const next = history.index + delta
    if (next < 0 || next >= history.entries.length) return
    setDestination('files')
    setHistory((old) => ({ ...old, index: next }))
    setSelected(new Set())
    anchor.current = null
    setSearch('')
    setEditingAddress(false)
    setNotice(null)
    void window.aiOfficeTabs.activate('home').catch(failure)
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
    if (folder)
      return [
        ...(state?.listing?.folders ?? []).map((item) => ({
          ...item,
          kind: 'folder' as const,
          ext: '',
          sizeBytes: 0,
        })),
        ...(state?.listing?.files ?? []).map((item) => ({ ...item, kind: 'file' as const })),
      ]
    const recent = page.entries.map((item) => ({ ...item, kind: 'file' as const }))
    return location.kind === 'home'
      ? [
          ...roots.map((root) => ({
            ...root,
            kind: 'folder' as const,
            ext: '',
            mtimeMs: 0,
            sizeBytes: 0,
          })),
          ...recent,
        ]
      : recent
  }, [folder, state?.listing, page.entries, location.kind, roots])
  const items = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase(dateLocale)
    return sortItems(
      needle
        ? allItems.filter((item) => item.name.toLocaleLowerCase(dateLocale).includes(needle))
        : allItems,
      prefs.sort,
      prefs.descending,
      dateLocale,
    )
  }, [allItems, search, prefs.sort, prefs.descending, dateLocale])
  const selectedItems = allItems.filter((item) => selected.has(item.path))
  const protectedItem = (item: Item) =>
    item.kind === 'folder' && roots.some((root) => isWithin(root.path, item.path))
  const currentContext: Item | undefined = selectedItems.length === 1 ? selectedItems[0] : undefined
  const cutPaths = new Set(clipboardMode === 'cut' ? cutItems.map((item) => item.path) : [])
  const choose = (
    path: string,
    options: { toggle?: boolean; range?: boolean; additive?: boolean },
  ) => {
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
  const selectAll = (toggle = false) =>
    setSelected((old) =>
      toggle && items.length > 0 && items.every((item) => old.has(item.path))
        ? new Set()
        : new Set(items.map((item) => item.path)),
    )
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
    setSettingsOpen(false)
    setDestination('files')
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
      ask(selection.files)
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
        icon: 'open',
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
        icon: 'sparkles',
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
                        : ('search' as const),
                    disabled: !selection.folder || indexBusy,
                    action: () => prepareFiles('all'),
                  },
                ]
              : []),
            ...(selection.tables.length
              ? [
                  {
                    label: t('prepareTables'),
                    icon: 'grid' as const,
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
        label: location.kind === 'starred' ? homeText('unstar') : t('starred'),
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
        icon: 'open',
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
  const showItemMenu = (event: MouseEvent, item: Item, isRoot = false, fromTree = false) => {
    event.preventDefault()
    event.stopPropagation()
    const list = !fromTree && selected.has(item.path) ? selectedItems : [item]
    if (!fromTree && !selected.has(item.path)) {
      setSelected(new Set([item.path]))
      anchor.current = item.path
    }
    setMenu({ x: event.clientX, y: event.clientY, actions: [], items: [...list], isRoot })
  }
  const toolbarMenu = (event: MouseEvent, actions: MenuAction[]) => {
    const rect = event.currentTarget.getBoundingClientRect()
    setMenu({ x: rect.left, y: rect.bottom + 6, actions })
  }
  const createFile = (
    kind: 'document' | 'spreadsheet' | 'presentation' | 'pdf' | 'markdown' | 'html',
  ) => {
    const operations = {
      document: window.aiOffice.newDoc,
      spreadsheet: window.aiOffice.newSheet,
      presentation: window.aiOffice.newSlide,
      pdf: window.aiOffice.newPdf,
      markdown: window.aiOffice.newMarkdown,
      html: window.aiOffice.newHtml,
    }
    void act(() => operations[kind](folder ? { dir: folder } : undefined))
  }
  const newActions = (): MenuAction[] => [
    {
      label: t('newFolder'),
      icon: 'folder',
      disabled: !folder,
      action: () => {
        if (folder) beginDialog({ kind: 'newFolder', parent: folder })
      },
    },
    ...(['document', 'spreadsheet', 'presentation', 'pdf', 'markdown', 'html'] as const).map(
      (kind) => ({ label: t(kind), action: () => createFile(kind) }),
    ),
  ]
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
      label: t('compact'),
      checked: prefs.compact,
      action: () => changePrefs({ compact: !prefs.compact }),
    },
    ...sortActions().map((action, index) => ({
      ...action,
      divider: index === 0 || action.divider,
    })),
    {
      label: t('openFile'),
      icon: 'open',
      divider: true,
      action: () => {
        void act(() => window.aiOffice.browse())
      },
    },
    {
      label: chatUxLabels(lang).sourceManagerTitle,
      icon: 'list',
      disabled: !selectedItems.length && !folder,
      action: () =>
        requestSourceManagement(
          selectedItems.length ? selectedItems.map((item) => item.path) : folder ? [folder] : [],
        ),
    },
    {
      label: s('Indexing details'),
      icon: 'search',
      disabled: !folder || !selectedItems.some((item) => item.kind === 'file'),
      action: () => setFileTools('search'),
    },
    {
      label: s('Review table data'),
      icon: 'list',
      disabled: !folder,
      action: () => setFileTools('tables'),
    },
    {
      label: s('Knowledge'),
      icon: 'search',
      action: () => openSettings('knowledge'),
    },
    {
      label: s('Models'),
      icon: 'settings',
      action: () => openSettings('aiModel'),
    },
    { label: t('resetLayout'), divider: true, action: () => setPrefs({ ...DEFAULT_PREFERENCES }) },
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
  const startAddress = () => {
    setAddress(folder || currentRoot?.path || '')
    setEditingAddress(true)
    requestAnimationFrame(() => {
      addressInput.current?.focus()
      addressInput.current?.select()
    })
  }
  const focusSearch = useCallback(() => {
    setDestination('files')
    setSearchExpanded(true)
    requestAnimationFrame(() => {
      searchInput.current?.focus()
      searchInput.current?.select()
    })
  }, [])
  const upPath = editorActive
    ? editorTab?.filePath
      ? parentPath(editorTab.filePath)
      : null
    : folder && currentRootPath && !samePath(folder, currentRootPath)
      ? parentPath(folder)
      : null
  const submitAddress = () => {
    const value = address.trim().replace(/^"|"$/g, '')
    const root = rootFor(value, roots)
    if (!root) {
      notify(t('notMounted'), true)
      return
    }
    void loadDirectory(value, true).then((result) => {
      if (!result || result.missing) {
        notify(t('notMounted'), true)
        return
      }
      navigate({ kind: 'folder', path: result.dir })
    })
  }
  const keyboardRef = useRef({
    startAddress,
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
    startAddress,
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
        (!editorActive && !showFiles) ||
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector(
          '.ex-dialog-backdrop, .set-overlay, dialog[open], .nawa-panel-backdrop',
        )
      )
        return
      // File commands must not hijack text copying, typing, history controls or approvals.
      if (
        e.target instanceof Element &&
        e.target.closest(
          '.ex-inspector, .workspace-chat-main, .ex-menu, .nawa-panel-dialog, .set-panel-host',
        )
      )
        return
      const input =
        e.target instanceof HTMLElement &&
        (e.target.matches('input,textarea,select') || e.target.isContentEditable)
      const ctrl = e.ctrlKey || e.metaKey,
        commands = keyboardRef.current
      if (
        (ctrl && ['l', 'd'].includes(e.key.toLowerCase())) ||
        (e.altKey && e.key.toLowerCase() === 'd')
      ) {
        e.preventDefault()
        commands.startAddress()
      } else if (
        !editorActive &&
        ((ctrl && ['f', 'e'].includes(e.key.toLowerCase())) || e.key === 'F3')
      ) {
        e.preventDefault()
        focusSearch()
      } else if (e.key === 'F5' && !editorActive) {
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
      } else if (!input && !editorActive && e.key === 'Backspace') {
        e.preventDefault()
        commands.moveHistory(-1)
      } else if (!editorActive && ctrl && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        commands.newFolder()
      } else if (
        !input &&
        !editorActive &&
        ctrl &&
        e.key.toLowerCase() === 'c' &&
        !window.getSelection()?.toString()
      ) {
        e.preventDefault()
        if (e.shiftKey) commands.copyPaths(commands.selectedItems.map((item) => item.path))
        else commands.beginCopy(commands.selectedItems)
      } else if (!input && !editorActive && ctrl && e.key.toLowerCase() === 'x') {
        e.preventDefault()
        commands.beginCut(commands.selectedItems)
      } else if (!input && !editorActive && ctrl && e.key.toLowerCase() === 'v') {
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
  }, [editorActive, closeMenu, focusSearch, showFiles])

  const crumbPath = editorActive && editorTab?.filePath ? parentPath(editorTab.filePath) : folder
  const crumbRoot = crumbPath ? rootFor(crumbPath, roots) : undefined
  const crumbs = crumbPath && crumbRoot ? breadcrumbs(crumbPath, crumbRoot) : []
  const itemCount = allItems.length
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
  const headerIcon = folder ? (
    <FolderGlyph size={34} open />
  ) : location.kind === 'home' ? (
    <NawaIcon size={34} />
  ) : (
    <Icon
      name={location.kind === 'starred' ? 'star' : location.kind === 'recent' ? 'recent' : 'home'}
      size={28}
    />
  )
  const openFiles = () => {
    if (currentRoot && (location.kind === 'home' || (showFiles && location.kind !== 'folder')))
      navigate({ kind: 'folder', path: currentRoot.path })
    else openDestination('files')
  }
  const chatFiles = selectedItems.filter((item) => item.kind === 'file').map((item) => item.path)
  const chatDirectories = selectedItems
    .filter((item) => item.kind === 'folder')
    .map((item) => item.path)
  const quickNavigation = (
    <ShellNavigation
      destination={!editorActive && !settingsOpen ? destination : undefined}
      collapsed={!navigationVisible}
      activity={activity}
      historyControl={
        !navigationVisible && <div ref={setChatHistoryTarget} className="ex-chat-history-slot" />
      }
      onOpenActivity={openActivity}
      onOpen={(next) => {
        if (next === 'agent') openAgent(run?.id)
        else if (next === 'files') openFiles()
        else openDestination(next)
      }}
      onToggleNavigation={toggleNavigation}
      onSettings={() => openSettings()}
      onHelp={() => void act(() => window.aiOffice.openHelp())}
    />
  )
  const selectChatFiles = () => {
    setDestination('files')
    if (drawer) setDrawerOpen(false)
    setTimeout(() => explorer.current?.querySelector<HTMLElement>('.ex-file-list')?.focus(), 0)
  }
  const selectSearchResult = (path: string) => {
    setChatMode('workspace')
    navigate({ kind: 'folder', path: parentPath(path) })
    setSelected(new Set([path]))
    anchor.current = path
    showAssistant()
  }

  return (
    <div
      ref={explorer}
      className={`explorer${prefs.compact ? ' ex-compact' : ''}${editorActive ? ' ex-editor-active' : ''}`}
      data-testid="nawa-explorer"
      style={
        {
          '--ex-nav-width': `${effectiveNavWidth}px`,
          '--ex-inspector-width': `${effectiveInspectorWidth}px`,
        } as CSSProperties
      }
    >
      {(showFiles || editorActive) && !settingsOpen && (
        <header className="ex-address-row">
          <div className="ex-history">
            <ToolButton
              icon="left"
              label={`${t('back')} (Alt+←)`}
              disabled={
                !settingsOpen && history.index === 0 && (!workspaceSearchOpen || editorActive)
              }
              onClick={() => moveHistory(-1)}
            />
            <ToolButton
              icon="right"
              label={`${t('forward')} (Alt+→)`}
              disabled={history.index >= history.entries.length - 1}
              onClick={() => moveHistory(1)}
            />
            <ToolButton
              icon="up"
              label={t('up')}
              disabled={!upPath || !rootFor(upPath, roots)}
              onClick={() => {
                if (upPath) navigate({ kind: 'folder', path: upPath })
              }}
            />
            <ToolButton icon="refresh" label={`${t('refresh')} (F5)`} onClick={refresh} />
          </div>
          <div className="ex-address" onDoubleClick={startAddress}>
            {editingAddress ? (
              <input
                ref={addressInput}
                className="ex-address-input"
                aria-label={t('address')}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                onBlur={() => setEditingAddress(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    submitAddress()
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setEditingAddress(false)
                  }
                }}
              />
            ) : (
              <>
                <button
                  className="ex-address-home"
                  aria-label={t('home')}
                  onClick={() => openDestination('home')}
                >
                  <Icon name="home" size={17} />
                </button>
                <nav aria-label={t('breadcrumb')} className="ex-breadcrumbs">
                  {crumbs.length ? (
                    crumbs.map((crumb, index) => (
                      <span className="ex-crumb" key={crumb.path}>
                        <Icon name="chevron" size={11} />
                        <button
                          aria-current={
                            !editorActive && index === crumbs.length - 1 ? 'page' : undefined
                          }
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
                      <span>{title}</span>
                    </span>
                  )}
                  {editorActive && (
                    <span className="ex-crumb ex-file-crumb">
                      <Icon name="chevron" size={11} />
                      <span aria-current="page" dir="auto">
                        {editorTab?.title}
                      </span>
                    </span>
                  )}
                </nav>
                <button
                  className="ex-address-edit"
                  aria-label={`${t('address')} (Ctrl+L)`}
                  title="Ctrl+L"
                  onClick={startAddress}
                >
                  <Icon name="down" size={12} />
                </button>
              </>
            )}
          </div>
          <div className="ex-layout-controls">
            <ToolButton
              icon="pane"
              label={t('navigation')}
              pressed={navigationVisible}
              onClick={toggleNavigation}
            />
          </div>
          <button
            type="button"
            className="ex-tool ex-search-toggle"
            aria-label={t('folderFilter')}
            title={`${t('folderFilter')} (Ctrl+F)`}
            aria-expanded={!workspaceSearchOpen && (searchExpanded || !!search)}
            aria-controls={workspaceSearchOpen ? undefined : 'ex-file-search'}
            disabled={editorActive}
            onClick={focusSearch}
          >
            <Icon name="search" size={17} />
          </button>
          {!workspaceSearchOpen && (
            <label
              id="ex-file-search"
              className={`ex-search${searchExpanded || search ? ' is-expanded' : ''}`}
            >
              <Icon name="search" size={17} />
              <input
                ref={searchInput}
                type="search"
                aria-label={t('folderFilter')}
                placeholder={`${t('folderFilter')}…`}
                value={search}
                disabled={editorActive}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setSelected(new Set())
                }}
                onBlur={() => {
                  if (!search) setSearchExpanded(false)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    e.stopPropagation()
                    setSearch('')
                    setSearchExpanded(false)
                    explorer.current?.querySelector<HTMLElement>('.ex-file-list')?.focus()
                  }
                }}
              />
              <kbd>Ctrl F</kbd>
            </label>
          )}
        </header>
      )}
      {!navigationVisible && quickNavigation}
      <div className="ex-body">
        {navigationVisible && (
          <>
            <aside className="ex-navigation" aria-label={t('navigation')} dir={dir}>
              <div className="ex-brand">
                <span className="ex-brand-mark">
                  <NawaIcon size={22} />
                </span>
                <span>Nawa</span>
                <button
                  type="button"
                  hidden={showFiles || editorActive}
                  className="ex-tool ex-nav-hide"
                  title={t('navigation')}
                  aria-label={t('navigation')}
                  aria-pressed={navigationVisible}
                  onClick={toggleNavigation}
                >
                  <Icon name="pane" size={16} />
                </button>
              </div>
              {quickNavigation}
              <div className="ex-nav-section">
                <h2>
                  <button
                    type="button"
                    className="ex-folder-section-label"
                    data-testid="shell-destination-files"
                    aria-current={showFiles ? 'page' : undefined}
                    onClick={openFiles}
                  >
                    {t('folders')}
                  </button>
                </h2>
                {activity && (
                  <button
                    type="button"
                    className={
                      'ex-run-state' +
                      (activity.runState === 'waiting' || activity.runState === 'save-failed'
                        ? ' is-waiting'
                        : '')
                    }
                    onClick={openActivity}
                  >
                    {activity.runState === 'save-failed'
                      ? s('Save needs attention')
                      : activity.runState === 'saving'
                        ? s('Saving conversation')
                        : t(activity.runState === 'waiting' ? 'awaitingReview' : 'taskRunning')}
                  </button>
                )}
                <ToolButton
                  icon="plus"
                  label={t('add')}
                  disabled={busy || rootsLoading}
                  onClick={() => {
                    void addRoot()
                  }}
                />
                <ToolButton
                  icon="minus"
                  label={t('remove')}
                  disabled={!currentRoot || busy}
                  onClick={() => {
                    if (currentRoot) beginDialog({ kind: 'remove', root: currentRoot })
                  }}
                />
              </div>
              <div ref={setChatHistoryTarget} className="ex-chat-history-slot" />
              {roots.length > 1 && (
                <div className="ex-root-tabs" role="tablist" aria-label={t('rootTabs')}>
                  {roots.map((root) => (
                    <button
                      role="tab"
                      aria-selected={currentRoot?.path === root.path}
                      key={root.path}
                      title={root.path}
                      onClick={() => {
                        setActiveRoot(root.path)
                        navigate({ kind: 'folder', path: root.path })
                      }}
                    >
                      <FolderGlyph size={15} />
                      <span>{root.name}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="ex-tree-scroll nawa-pattern-tree-scroll">
                <div className="nawa-pattern-tree-content">
                  {rootsLoading && !roots.length ? (
                    <p className="ex-nav-help" role="status">
                      {t('loading')}
                    </p>
                  ) : currentRoot ? (
                    <DirectoryTree
                      root={currentRoot}
                      revision={revision}
                      selectedPath={
                        editorActive && editorTab?.filePath
                          ? parentPath(editorTab.filePath)
                          : currentContext?.kind === 'folder'
                            ? currentContext.path
                            : (folder ?? undefined)
                      }
                      get={directory}
                      load={loadDirectory}
                      navigate={(path) => navigate({ kind: 'folder', path })}
                      onContext={(event, item, isRoot) => showItemMenu(event, item, isRoot, true)}
                    />
                  ) : (
                    <button
                      className="ex-add-empty"
                      onClick={() => {
                        void addRoot()
                      }}
                    >
                      <Icon name="plus" />
                      <span>{t('rootsEmpty')}</span>
                    </button>
                  )}
                </div>
                <SidebarPattern />
              </div>
              <div className="ex-nav-footer">
                <div className="ex-local-badge" title={t('local')}>
                  <span aria-hidden="true" />
                  <span className="ex-local-label">{t('local')}</span>
                </div>
                <button
                  type="button"
                  className="ex-tool"
                  aria-label={homeText('navUserGuide')}
                  title={homeText('navUserGuide')}
                  onClick={() => {
                    void act(() => window.aiOffice.openHelp())
                  }}
                >
                  <Icon name="info" />
                </button>
                <button
                  type="button"
                  className="ex-tool"
                  aria-label={t('settings')}
                  title={t('settings')}
                  aria-pressed={settingsOpen}
                  onClick={() => openSettings()}
                >
                  <Icon name="settings" />
                </button>
              </div>
            </aside>
            <Splitter
              label={t('navigation')}
              className="ex-navigation-splitter"
              reverse={lang === 'ar'}
              value={effectiveNavWidth}
              min={180}
              max={380}
              onChange={(navigationWidth) => changePrefs({ navigationWidth })}
            />
          </>
        )}
        <main
          ref={center}
          className={`ex-center${settingsOpen ? ' is-settings' : ''}`}
          dir={dir}
          aria-label={
            settingsOpen
              ? t('settings')
              : editorActive
                ? t('editor')
                : workspaceSearchOpen
                  ? t('workspaceSearch')
                  : destination === 'home'
                    ? t('home')
                    : destination === 'agent'
                      ? agentLabels.agent
                      : t('files')
          }
          onContextMenu={(event) => {
            if (!showFiles || event.defaultPrevented) return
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
                  label: t('newFolder'),
                  icon: 'folder',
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
          <WorkspaceSearch
            active={workspaceSearchOpen && !editorActive && !settingsOpen}
            initialQuery=""
            backLabel={t(previousSearchDestination === 'files' ? 'backToFiles' : 'back')}
            onClose={closeWorkspaceSearch}
            onOpenFile={openFile}
            onOpenSettings={openSettings}
            canSelectForChat={(path) =>
              roots.some((root) => (root.readable ?? root.usable) && isWithin(path, root.path))
            }
            onSelectForChat={selectSearchResult}
          />
          {destination === 'home' && !editorActive && !settingsOpen && (
            <HomeScreen
              sessions={sessions}
              busy={busy}
              revision={revision}
              onFolder={() => void addRoot()}
              onNewDocument={() => void act(() => window.aiOffice.newDoc())}
              onBrowse={() => void act(() => window.aiOffice.browse())}
              onFile={openFile}
              onAgent={enterAgent}
              onFiles={(kind) => navigate({ kind })}
            />
          )}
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
          <div hidden={!showFiles} className="ex-files-screen">
            <div className="ex-content-heading">
              <span className="ex-heading-icon">{headerIcon}</span>
              <div className="ex-location-title">
                <h1 title={title}>
                  <bdi>{title}</bdi>
                </h1>
                <p>
                  {loading ? t('loading') : `${itemCount.toLocaleString(dateLocale)} ${t('items')}`}
                  {selectedItems.length > 0 && ` · ${selectedItems.length} ${t('selected')}`}
                </p>
              </div>
              <div className="ex-file-controls">
                <div ref={setIndexTarget} />
                <button
                  type="button"
                  className="ex-tool with-label ex-new-button"
                  aria-label={t('new')}
                  title={t('new')}
                  disabled={busy}
                  aria-haspopup="menu"
                  onClick={(event) => toolbarMenu(event, newActions())}
                >
                  <Icon name="plus" />
                  <span>{t('new')}</span>
                  <Icon name="down" size={12} />
                </button>
                <button
                  type="button"
                  className="ex-tool"
                  aria-label={t('sort')}
                  title={t('sort')}
                  aria-haspopup="menu"
                  onClick={(event) => toolbarMenu(event, sortActions())}
                >
                  <Icon name="sort" />
                </button>
                <button
                  type="button"
                  className="ex-tool ex-assistant-toggle"
                  aria-label={t('assistant')}
                  title={t('assistant')}
                  aria-pressed={inspectorVisible && prefs.pane === 'ai'}
                  onClick={() => (inspectorVisible ? closeAssistant() : showAssistant())}
                >
                  <Icon name="sparkles" />
                  {panelActivity && (
                    <span
                      className="nawa-toolbar-activity"
                      title={panelActivity.text}
                      aria-label={panelActivity.text}
                    >
                      ●
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="ex-tool ex-file-options"
                  aria-label={homeText('moreActions')}
                  title={homeText('moreActions')}
                  aria-haspopup="menu"
                  onClick={(event) => toolbarMenu(event, fileOptionsActions())}
                >
                  <Icon name="more" />
                </button>
              </div>
            </div>
            {location.kind === 'starred' && (
              <StarredGroupFilter
                revision={revision}
                group={starredGroup}
                onChange={(group) => {
                  setStarredGroup(group)
                  setSelected(new Set())
                  anchor.current = null
                }}
              />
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
                {!search && (location.kind === 'home' || location.kind === 'folder') && (
                  <EmptySpacePattern placement="directory" />
                )}
                <FolderGlyph size={86} />
                <h2>
                  {search
                    ? t('noResults')
                    : !roots.length && location.kind === 'home'
                      ? t('welcome')
                      : t('empty')}
                </h2>
                <p>
                  {search
                    ? t('noResultsHelp')
                    : !roots.length && location.kind === 'home'
                      ? t('welcomeHelp')
                      : t('emptyHelp')}
                </p>
                {search ? (
                  <button className="ex-secondary" onClick={() => setSearch('')}>
                    {t('clearSearch')}
                  </button>
                ) : (
                  <div className="ex-empty-actions">
                    <button
                      className="ex-primary"
                      onClick={() => {
                        void addRoot()
                      }}
                    >
                      <Icon name="plus" size={16} />
                      {t('add')}
                    </button>
                    <button
                      className="ex-secondary"
                      onClick={() => {
                        void act(() => window.aiOffice.browse())
                      }}
                    >
                      {t('openFile')}
                    </button>
                    {location.kind === 'home' && !inspectorVisible && openGeneralButton}
                  </div>
                )}
              </div>
            ) : (
              <FileList
                key={folder ?? location.kind}
                items={items}
                decorate={!search && (location.kind === 'home' || location.kind === 'folder')}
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
            {!folder && page.entries.length < page.total && (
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
          {settingsTarget && (
            <ExplorerSettings
              target={settingsTarget}
              visible={settingsOpen}
              onClose={() => {
                setSettingsOpen(false)
                setSettingsTarget(null)
                requestAnimationFrame(() => {
                  if (settingsReturnFocus.current?.isConnected) settingsReturnFocus.current.focus()
                })
              }}
            />
          )}
        </main>
        {inspectorVisible && !drawer && (
          <Splitter
            label={t('assistant')}
            className="ex-assistant-splitter"
            value={effectiveInspectorWidth}
            min={300}
            max={maxInspectorWidth}
            reverse={aiPanelPhysicalSide(aiPanelSide, dir) === 'right'}
            onChange={(inspectorWidth) => changePrefs({ inspectorWidth })}
          />
        )}
        <WorkspaceControlPanel
          mode={chatMode}
          onModeChange={changeChatMode}
          historyTarget={chatHistoryTarget}
          onHistoryOpenChange={setChatHistoryOpen}
          onShowChat={() => {
            openDestination('files')
            showAssistant()
          }}
          agent={
            agentOpened && !!window.nawaGeneralAgent ? (
              <Suspense fallback={<p role="status">{agentLabels.loading}</p>}>
                <GeneralAgentChat
                  visible={inspectorVisible && chatMode === 'agent'}
                  workspaceFolder={folder}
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
          drawer={drawer}
          settingsOpen={settingsOpen}
          onActivity={setPanelActivity}
          closeLabel={t('close')}
          folder={folder && currentRootPath ? folder : null}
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
              folder={folder}
              folderName={folder ? basename(folder) : s('Workspace selection')}
              registeredRoots={roots.map((root) => root.path)}
              onOpenAgentHistory={window.nawaGeneralAgent ? enterAgent : undefined}
              onActivateWorkspaceMode={() => setChatMode('workspace')}
              onSelectFiles={selectChatFiles}
              onNavigateToFolder={(path) => {
                if (path === null) {
                  navigate({ kind: 'home' })
                  return true
                }
                if (!rootFor(path, roots)) {
                  notify(s('This folder is not in a registered workspace.'), true)
                  return false
                }
                navigate({ kind: 'folder', path })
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
      </div>
      {(showFiles || editorActive) && !settingsOpen && (
        <footer className="ex-status">
          <span>
            {settingsOpen
              ? t('settings')
              : editorActive
                ? editorTab?.title
                : `${items.length.toLocaleString(dateLocale)} ${t('items')}`}
          </span>
          {!settingsOpen && !editorActive && selectedItems.length > 0 && (
            <>
              <span className="ex-status-divider" />
              <span>
                {selectedItems.length} {t('selected')}
              </span>
              <span>
                {sizeLabel(
                  selectedItems
                    .filter((item) => item.kind === 'file')
                    .reduce((sum, item) => sum + item.sizeBytes, 0),
                  dateLocale,
                )}
              </span>
            </>
          )}
          <span className="ex-toolbar-spacer" />
          <span className="ex-status-scope">{editorActive ? t('editor') : t('local')}</span>
          <ToolButton
            icon="list"
            label={t('details')}
            disabled={editorActive}
            pressed={prefs.view === 'details'}
            onClick={() => changePrefs({ view: 'details' })}
          />
          <ToolButton
            icon="grid"
            label={t('tiles')}
            disabled={editorActive}
            pressed={prefs.view === 'tiles'}
            onClick={() => changePrefs({ view: 'tiles' })}
          />
        </footer>
      )}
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
            folder={folder}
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
        {fileTools === 'tables' && <AnalyticsToolbar folder={folder} inSidebar />}
        {fileTools === 'sources' && <SourceManagementPanel paths={managedSources} />}
      </PanelDialog>
    </div>
  )
}
