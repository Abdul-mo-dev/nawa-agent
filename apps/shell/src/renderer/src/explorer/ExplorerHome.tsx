// Modified for Nawa: product branding and upgrade compatibility.
import { useSidebarText } from './sidebar-i18n'
import { aiPanelPhysicalSide, useAiPanelPrefs } from '@nawa/ui'
import type { PanelActivity } from './panel-state'
import { WorkspaceControlPanel } from './WorkspaceControlPanel'
import { WorkspaceSearch } from './WorkspaceSearch'
import { StarredGroupFilter, StarredGroupPicker } from './StarredGroups'
import { PanelDialog } from './PanelDialog'
import { RagToolbar } from '../rag/RagToolbar'
import { AnalyticsToolbar } from '../analytics/AnalyticsToolbar'
import { RagBadge, useRagStatuses } from '../rag/RagStatus'
import { AnalyticsBadge, useAnalyticsStatuses } from '../analytics/AnalyticsStatus'
import type { SelectedFileActions } from './IndexSelectedButton'
import { fileChatSelection, fileIndexAction } from './file-chat-actions'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent } from 'react'
import type { FolderRoot, HomeApi, RecentPage } from '../../../shared/home-api'
import type { TabSummary } from '../../../shared/tabs-api'
import type { ExplorerLayout } from '../../../shared/explorer-layout'
import { useI18n } from '../locale'
import type { SettingsSection, SettingsTarget } from '../SettingsModal'
import { WorkspaceChat } from '../WorkspaceChat'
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
const PAGE_SIZE = 200
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function ExplorerHome({ editorTab }: Props) {
  const { lang, dateLocale, t: homeText } = useI18n()
  const { s, dir } = useSidebarText()
  const { side: aiPanelSide } = useAiPanelPrefs()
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
  const [workspaceSearchOpen, setWorkspaceSearchOpen] = useState(false)
  const workspaceSearchButton = useRef<HTMLButtonElement>(null)
  const closeWorkspaceSearch = useCallback(() => {
    setWorkspaceSearchOpen(false)
    requestAnimationFrame(() => workspaceSearchButton.current?.focus())
  }, [])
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
  const [indexBusy, setIndexBusy] = useState(false)
  const [fileDetails, setFileDetails] = useState<Item[] | null>(null)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [name, setName] = useState('')
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [fileTools, setFileTools] = useState<'search' | 'tables' | null>(null)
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
  const currentRoot =
    roots.find((root) => samePath(root.path, currentRootPath || activeRoot || '')) ?? roots[0]
  const state = folder ? directory(folder) : undefined
  const drawer = windowWidth < 1100
  const inspectorVisible =
    !settingsOpen && !editorActive && prefs.pane !== 'none' && !(workspaceSearchOpen && drawer)
  const navigationVisible = prefs.navigationVisible && windowWidth >= 540
  const effectiveNavWidth = Math.min(prefs.navigationWidth, Math.max(180, windowWidth - 400))
  const maxInspectorWidth = Math.max(
    300,
    windowWidth - (navigationVisible ? effectiveNavWidth : 0) - 250,
  )
  const effectiveInspectorWidth = Math.min(prefs.inspectorWidth, maxInspectorWidth)
  const title = folder ? basename(folder) : t(location.kind as 'home' | 'recent' | 'starred')
  const suspended =
    !!menu || !!dialog || !!groupPaths || settingsOpen || !!fileTools || !!fileDetails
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
  useEffect(() => {
    if (!editorActive || !editorTab?.filePath) return
    const root = rootFor(editorTab.filePath, roots)
    if (!root) return
    const parent = parentPath(editorTab.filePath)
    setActiveRoot(root)
    setHistory((old) => visit(old, { kind: 'folder', path: parent }))
    setSelected(new Set([editorTab.filePath]))
    anchor.current = editorTab.filePath
    setSearch('')
  }, [editorTab?.id, editorTab?.filePath, editorActive, roots])

  const navigate = useCallback(
    (next: Location) => {
      setSettingsOpen(false)
      setWorkspaceSearchOpen(false)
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
    setWorkspaceSearchOpen(false)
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
    window.addEventListener('nawa:prepare-source', prepare)
    window.addEventListener('nawa:review-source', review)
    return () => {
      window.removeEventListener('nawa:source-located', located)
      window.removeEventListener('nawa:prepare-source', prepare)
      window.removeEventListener('nawa:review-source', review)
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
    void window.aiOfficeTabs.activate('home').catch(failure)
    if (!list.length) {
      changePrefs({ pane: 'ai' })
      return
    }
    if (list.length === 1 && !allItems.some((item) => samePath(item.path, list[0].path))) {
      const parent = parentPath(list[0].path)
      if (rootFor(parent, roots)) navigate({ kind: 'folder', path: parent })
      else navigate({ kind: 'home' })
    }
    setSelected(new Set(list.map((item) => item.path)))
    changePrefs({ pane: 'ai' })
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
    setWorkspaceSearchOpen(false)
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
        workspaceSearchOpen ||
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
  }, [editorActive, closeMenu, focusSearch, workspaceSearchOpen])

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
  const quickNavigation = (
    <nav
      className={`ex-quick-nav${navigationVisible ? '' : ' is-collapsed'}`}
      aria-label="Quick access"
    >
      {(['home', 'recent', 'starred'] as const).map((kind) => (
        <button
          type="button"
          className={`ex-nav-item${location.kind === kind && !editorActive && !workspaceSearchOpen && !settingsOpen ? ' is-current' : ''}`}
          key={kind}
          aria-label={t(kind)}
          title={t(kind)}
          aria-current={
            location.kind === kind && !editorActive && !workspaceSearchOpen && !settingsOpen
              ? 'page'
              : undefined
          }
          onClick={() => navigate({ kind })}
        >
          <Icon name={kind === 'starred' ? 'star' : kind} size={18} />
        </button>
      ))}
      <button
        ref={workspaceSearchButton}
        type="button"
        className={`ex-nav-item${workspaceSearchOpen && !editorActive && !settingsOpen ? ' is-current' : ''}`}
        aria-current={workspaceSearchOpen && !editorActive && !settingsOpen ? 'page' : undefined}
        aria-label={homeText('searchFilesPlaceholder')}
        title={homeText('searchFilesPlaceholder')}
        onClick={() => {
          setSettingsOpen(false)
          setEditingAddress(false)
          setWorkspaceSearchOpen(true)
          void window.aiOfficeTabs.activate('home').catch(failure)
        }}
      >
        <Icon name="search" size={18} />
      </button>
    </nav>
  )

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
                onClick={() => navigate({ kind: 'home' })}
              >
                <Icon name="home" size={17} />
              </button>
              <nav aria-label="Breadcrumb" className="ex-breadcrumbs">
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
            onClick={() => changePrefs({ navigationVisible: !prefs.navigationVisible })}
          />
        </div>
        <button
          type="button"
          className="ex-tool ex-search-toggle"
          aria-label={folder ? t('search') : t('searchFiles')}
          title={`${folder ? t('search') : t('searchFiles')} (Ctrl+F)`}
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
              aria-label={folder ? t('search') : t('searchFiles')}
              placeholder={folder ? `${t('search')}…` : `${t('searchFiles')}…`}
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
      {!navigationVisible && quickNavigation}
      <div className="ex-body">
        {navigationVisible && (
          <>
            <aside className="ex-navigation" aria-label={t('navigation')} dir={dir}>
              {quickNavigation}
              <div className="ex-brand">
                <span className="ex-brand-mark">
                  <NawaIcon size={22} />
                </span>
                <span>
                  Nawa<span className="ex-brand-caption">Workspace</span>
                </span>
              </div>
              <div className="ex-nav-section">
                <h2>{t('folders')}</h2>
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
              <div className="ex-tree-scroll">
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
                        ? editorTab.filePath
                        : (currentContext?.path ?? folder ?? undefined)
                    }
                    get={directory}
                    load={loadDirectory}
                    navigate={(path) => navigate({ kind: 'folder', path })}
                    openFile={openFile}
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
                  ? t('searchFiles')
                  : t('files')
          }
          onContextMenu={(event) => {
            if (settingsOpen || editorActive || workspaceSearchOpen || event.defaultPrevented)
              return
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
          {workspaceSearchOpen && (
            <WorkspaceSearch
              active={!editorActive && !settingsOpen}
              initialQuery={search}
              onClose={closeWorkspaceSearch}
              onOpenFile={openFile}
              onOpenSettings={openSettings}
            />
          )}
          {workspaceSearchOpen && !editorActive ? null : editorTab?.kind === 'preview' &&
            editorTab.filePath ? (
            <FilePreview key={editorTab.id} path={editorTab.filePath} tabId={editorTab.id} />
          ) : editorActive ? (
            <div className="ex-editor-placeholder" aria-hidden="true">
              <Icon name="open" size={28} />
              <span>{editorTab?.title}</span>
            </div>
          ) : (
            <>
              <div className="ex-content-heading">
                <span className="ex-heading-icon">{headerIcon}</span>
                <div className="ex-location-title">
                  <h1 title={title}>
                    <bdi>{title}</bdi>
                  </h1>
                  <p>
                    {loading
                      ? t('loading')
                      : `${itemCount.toLocaleString(dateLocale)} ${t('items')}`}
                    {selectedItems.length > 0 && ` · ${selectedItems.length} ${t('selected')}`}
                  </p>
                </div>
                <div className="ex-file-controls">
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
                    onClick={() => changePrefs({ pane: prefs.pane === 'ai' ? 'none' : 'ai' })}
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
                <div className="ex-empty">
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
            </>
          )}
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
          visible={inspectorVisible}
          drawer={drawer}
          settingsOpen={settingsOpen}
          onActivity={setPanelActivity}
          closeLabel={t('close')}
          folder={folder && currentRootPath ? folder : null}
          fileActionsRef={fileActionsRef}
          onIndexBusyChange={setIndexBusy}
          selectedFiles={selectedItems
            .filter((item) => item.kind === 'file')
            .map((item) => item.path)}
          onOpenSettings={() => openSettings('knowledge')}
          onClose={() => changePrefs({ pane: 'none' })}
          assistant={
            (folder && currentRootPath) || selectedItems.length > 0 ? (
              <WorkspaceChat
                folder={folder}
                folderName={folder ? basename(folder) : 'Selected items'}
                registeredRoots={roots.map((root) => root.path)}
                onSelectFiles={() => {
                  setWorkspaceSearchOpen(false)
                  if (drawer) changePrefs({ pane: 'none' })
                  setTimeout(
                    () => explorer.current?.querySelector<HTMLElement>('.ex-file-list')?.focus(),
                    0,
                  )
                }}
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
                scopePaths={selectedItems
                  .filter((item) => item.kind === 'file')
                  .map((item) => item.path)}
                scopeDirs={selectedItems
                  .filter((item) => item.kind === 'folder')
                  .map((item) => item.path)}
                onOpenFile={openFile}
                onClose={() => changePrefs({ pane: 'none' })}
              />
            ) : (
              <div className="ex-pane-empty">
                <span className="ex-ai-orb">
                  <Icon name="sparkles" size={32} />
                </span>
                <h2>{t('chooseFolder')}</h2>
                <p>{t('chooseFolderHelp')}</p>
                <button
                  className="ex-secondary"
                  onClick={() => {
                    void addRoot()
                  }}
                >
                  <Icon name="plus" size={15} />
                  {t('add')}
                </button>
                <div className="ex-readonly">
                  <Icon name="check" size={13} />
                  {t('readOnly')}
                </div>
              </div>
            )
          }
        />
      </div>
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
        title={s(fileTools === 'search' ? 'Index selected files' : 'Review table data')}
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
      </PanelDialog>
    </div>
  )
}
