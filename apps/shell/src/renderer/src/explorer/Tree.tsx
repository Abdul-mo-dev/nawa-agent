import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import type { FolderListing, FolderRoot } from '../../../shared/home-api'
import type { DirectoryState } from './useDirectories'
import { EXPANDED_KEY, isWithin, samePath } from './model'
import type { Item, Preferences } from './model'
import { DocumentIcon, FolderGlyph, Icon } from './Icons'
import { useI18n } from '../locale'
import { explorerText } from './strings'
import { RagBadge, useRagStatuses } from '../rag/RagStatus'
import { AnalyticsBadge, useAnalyticsStatuses } from '../analytics/AnalyticsStatus'

const TREE_PAGE_SIZE = 50
type OrderedChildren = Pick<FolderListing, 'folders' | 'files'> & {
  path: string
  lang: string
  documents: boolean
  sort: Preferences['sort']
  descending: boolean
}

type SelectionOptions = { toggle?: boolean; range?: boolean; additive?: boolean }
const FileStatuses = createContext<{
  paths: Set<string>
  search: ReturnType<typeof useRagStatuses>
  tables: ReturnType<typeof useAnalyticsStatuses>
} | null>(null)

function TreeFileBadges({ item }: { item: Item }) {
  const statuses = useContext(FileStatuses)
  if (!statuses?.paths.has(item.path)) return null
  return (
    <span className="ex-tree-file-statuses">
      <span>
        <RagBadge
          path={item.path}
          value={statuses.search.statuses[item.path]}
          error={statuses.search.error}
          progress={statuses.search.progress}
        />
      </span>
      <span>
        <AnalyticsBadge
          path={item.path}
          value={statuses.tables.statuses[item.path]}
          error={statuses.tables.error}
          progress={statuses.tables.progress}
        />
      </span>
    </span>
  )
}

type Props = {
  showCheckboxes?: boolean
  selectedPath?: string
  revision: number
  get: (path: string) => DirectoryState | undefined
  load: (path: string, force?: boolean) => Promise<unknown>
  navigate: (path: string) => void
  onOpenFile?: (path: string) => void
  onContext: (event: MouseEvent, item: Item, root: boolean) => void
  active?: boolean
  filter?: string
  preferences?: Pick<Preferences, 'sort' | 'descending'>
  selected?: ReadonlySet<string>
  mixed?: ReadonlySet<string>
  selecting?: ReadonlySet<string>
  cutPaths?: ReadonlySet<string>
  onSelect?: (item: Item, options: SelectionOptions) => void
  onSelectAll?: () => void
  onRename?: (item: Item) => void
  onDelete?: (item: Item) => void
  onVisibleItemsChange?: (items: Item[]) => void
  onRemoveRoot?: (root: FolderRoot) => void
  busy?: boolean
} & ({ root: FolderRoot; roots?: never } | { roots: readonly FolderRoot[]; root?: never })

/** One keyboard tree covers every registered root and its lazily loaded documents. */
export function DirectoryTree({
  showCheckboxes = true,
  root,
  roots: providedRoots,
  selectedPath,
  revision,
  get,
  load,
  navigate,
  onOpenFile,
  onContext,
  active = true,
  filter = '',
  preferences,
  selected,
  mixed,
  selecting,
  cutPaths,
  onSelect,
  onSelectAll,
  onRename,
  onDelete,
  onVisibleItemsChange,
  onRemoveRoot,
  busy = false,
}: Props) {
  const { lang } = useI18n()
  const t = explorerText(lang)
  const roots = useMemo(() => providedRoots ?? (root ? [root] : []), [providedRoots, root])
  const knownRoots = useRef(new Set(roots.map((entry) => entry.path)))
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(EXPANDED_KEY) || '[]')
      return new Set([
        ...roots.map((entry) => entry.path),
        ...(Array.isArray(saved)
          ? saved.filter((path): path is string => typeof path === 'string').slice(0, 128)
          : []),
      ])
    } catch {
      return new Set(roots.map((entry) => entry.path))
    }
  })
  const [focused, setFocused] = useState(roots[0]?.path ?? '')
  const [visibleCounts, setVisibleCounts] = useState(() => new Map<string, number>())
  const orderedChildren = useRef(new WeakMap<FolderListing, OrderedChildren>())
  const itemSnapshot = useRef<{ key: string; items: Item[] }>({ key: '', items: [] })
  const [viewportPaths, setViewportPaths] = useState<Set<string> | null>(null)
  const typeahead = useRef({ text: '', time: 0 })
  const tree = useRef<HTMLDivElement>(null)
  const visibleItems: Item[] = []
  const needle = filter.trim().toLocaleLowerCase(lang)
  const sort = preferences?.sort ?? 'name'
  const descending = preferences?.descending ?? false
  useEffect(() => setVisibleCounts(new Map()), [needle])
  useEffect(() => {
    const added = roots.filter((entry) => !knownRoots.current.has(entry.path))
    if (added.length) setExpanded((old) => new Set([...old, ...added.map((entry) => entry.path)]))
    knownRoots.current = new Set(roots.map((entry) => entry.path))
    setFocused((old) =>
      roots.some((entry) => isWithin(old, entry.path)) ? old : (roots[0]?.path ?? ''),
    )
  }, [roots])
  useEffect(() => {
    // Saved paths are preferences. Discover expanded children through current parent listings.
    const loadExpanded = (path: string, depth = 0) => {
      if (depth > 40) return
      if (depth === 0 || expanded.has(path)) void load(path)
      if (!expanded.has(path)) return
      const state = get(path)
      if (!state?.listing || state.loading || state.stale || state.error || state.listing.missing)
        return
      for (const child of state.listing.folders) {
        if (isWithin(child.path, path) && !samePath(child.path, path))
          loadExpanded(child.path, depth + 1)
      }
    }
    for (const entry of roots) if (entry.readable ?? entry.usable) loadExpanded(entry.path)
  }, [expanded, roots, get, load, revision])
  useEffect(() => {
    try {
      localStorage.setItem(EXPANDED_KEY, JSON.stringify([...expanded].slice(-128)))
    } catch {
      /* Private windows can deny storage. */
    }
  }, [expanded])
  useEffect(() => {
    if (!selectedPath) return
    const selectedRoot = roots.find((entry) => isWithin(selectedPath, entry.path))
    if (!selectedRoot) return
    const components = selectedPath.replace(/\\/g, '/').split('/')
    const paths: string[] = []
    for (let i = 1; i < components.length; i++) {
      const path = components.slice(0, i).join(selectedPath.includes('\\') ? '\\' : '/')
      if (isWithin(path, selectedRoot.path)) paths.push(path)
    }
    setExpanded((old) => new Set([...old, selectedRoot.path, ...paths]))
  }, [selectedPath, roots])
  const toggle = (path: string) =>
    setExpanded((old) => {
      const next = new Set(old)
      next.has(path) ? next.delete(path) : next.add(path)
      return next
    })
  const focusRow = (path: string) => {
    setFocused(path)
    requestAnimationFrame(() => {
      const row = [
        ...(tree.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []),
      ].find((element) => element.dataset.path === path)
      row?.focus()
      row?.scrollIntoView({ block: 'nearest' })
    })
  }
  const activate = (item: Item) => {
    if (item.kind === 'folder') {
      navigate(item.path)
      setExpanded((old) => (old.has(item.path) ? old : new Set([...old, item.path])))
    } else onOpenFile?.(item.path)
  }
  const keyDown = (event: KeyboardEvent<HTMLElement>, item: Item, parent?: string) => {
    if (event.target !== event.currentTarget) return
    const ctrl = event.ctrlKey || event.metaKey
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
    const rows = [...(tree.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])]
    const index = rows.findIndex((row) => row.dataset.path === item.path)
    let next: HTMLElement | undefined
    if (event.key === 'ArrowDown') next = rows[Math.min(rows.length - 1, index + 1)]
    else if (event.key === 'ArrowUp') next = rows[Math.max(0, index - 1)]
    else if (event.key === 'Home') next = rows[0]
    else if (event.key === 'End') next = rows[rows.length - 1]
    else if (event.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) {
      if (event.currentTarget.getAttribute('aria-expanded') === 'false') toggle(item.path)
      else if (
        event.currentTarget.getAttribute('aria-expanded') === 'true' &&
        rows[index + 1]?.dataset.path &&
        isWithin(rows[index + 1].dataset.path!, item.path)
      )
        next = rows[index + 1]
    } else if (event.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) {
      if (event.currentTarget.getAttribute('aria-expanded') === 'true') toggle(item.path)
      else if (parent) focusRow(parent)
    } else if (event.key === 'Enter' || event.key === ' ') {
      if (!event.repeat) {
        if (event.key === ' ' && onSelect) onSelect(item, { toggle: true })
        else activate(item)
      }
    } else if (ctrl && event.key.toLowerCase() === 'a' && onSelectAll) onSelectAll()
    else if (event.key === 'F2' && onRename) onRename(item)
    else if (event.key === 'Delete' && onDelete) onDelete(item)
    else if (!ctrl && !event.altKey && event.key.length === 1) {
      const now = Date.now(),
        prior = typeahead.current
      const text = (now - prior.time < 800 ? prior.text : '') + event.key.toLocaleLowerCase(lang)
      typeahead.current = { text, time: now }
      next = rows.find((row) =>
        row.getAttribute('aria-label')?.toLocaleLowerCase(lang).startsWith(text),
      )
    } else return
    event.preventDefault()
    event.stopPropagation()
    if (next?.dataset.path) {
      focusRow(next.dataset.path)
      if (event.shiftKey && onSelect) {
        const nextItem = itemSnapshot.current.items.find(
          (entry) => entry.path === next.dataset.path,
        )
        if (nextItem) onSelect(nextItem, { range: true, additive: ctrl })
      }
    }
  }
  const checkbox = (item: Item) =>
    showCheckboxes &&
    onSelect && (
      <input
        className="ex-tree-checkbox"
        type="checkbox"
        tabIndex={-1}
        title={t('checked')}
        aria-label={`${t('checked')}: ${item.name}`}
        aria-busy={selecting?.has(item.path) || undefined}
        aria-description={selecting?.has(item.path) ? t('loading') : undefined}
        ref={(input) => {
          if (input) input.indeterminate = !!mixed?.has(item.path) || !!selecting?.has(item.path)
        }}
        checked={selected?.has(item.path) ?? false}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => {
          setFocused(item.path)
          onSelect(item, { toggle: true })
          event.currentTarget
            .closest<HTMLElement>('[role="treeitem"]')
            ?.focus({ preventScroll: true })
        }}
      />
    )
  const renderFile = (item: Item, depth: number, parent: string) => {
    visibleItems.push(item)
    return (
      <div
        key={item.path}
        role="treeitem"
        aria-label={item.name}
        aria-selected={
          selected ? selected.has(item.path) : !!selectedPath && samePath(item.path, selectedPath)
        }
        aria-level={depth + 1}
        className={`ex-tree-row ex-tree-file${selectedPath && samePath(item.path, selectedPath) ? ' is-current' : ''}${cutPaths?.has(item.path) ? ' is-cut' : ''}`}
        data-path={item.path}
        data-kind="file"
        tabIndex={samePath(focused, item.path) ? 0 : -1}
        style={{ paddingInlineStart: 6 + Math.min(depth, 9) * 16 }}
        onFocus={() => setFocused(item.path)}
        onClick={(event) => {
          if (event.detail > 1) return
          setFocused(item.path)
          if (onSelect && (event.ctrlKey || event.metaKey || event.shiftKey))
            onSelect(item, {
              toggle: event.ctrlKey || event.metaKey,
              range: event.shiftKey,
              additive: event.ctrlKey || event.metaKey,
            })
          else onOpenFile?.(item.path)
        }}
        onKeyDown={(event) => keyDown(event, item, parent)}
        onContextMenu={(event) => onContext(event, item, false)}
        title={item.path}
      >
        <span className="ex-tree-toggle-spacer" aria-hidden="true" />
        {checkbox(item)}
        <DocumentIcon ext={item.ext} size={20} />
        <span className="ex-tree-name" dir="auto">
          {item.name}
        </span>
        {item.starred && <Icon name="star" size={12} className="ex-starred-mark" />}
        <TreeFileBadges item={item} />
      </div>
    )
  }
  const renderFolder = (
    workspace: FolderRoot,
    path: string,
    name: string,
    depth: number,
    parent?: string,
    hint = false,
  ): ReactNode => {
    if (depth > 40) return null
    const readable = workspace.readable ?? workspace.usable
    const state = readable ? get(path) : undefined
    let children = state?.listing ? orderedChildren.current.get(state.listing) : undefined
    if (
      state?.listing &&
      (!children ||
        children.path !== path ||
        children.lang !== lang ||
        children.documents !== !!onOpenFile ||
        children.sort !== sort ||
        children.descending !== descending)
    ) {
      const order = <
        T extends { path: string; name: string; mtimeMs: number; ext?: string; sizeBytes?: number },
      >(
        entries: readonly T[],
      ) =>
        entries
          .filter((entry) => isWithin(entry.path, path) && !samePath(entry.path, path))
          .sort((a, b) => {
            const byName = () => a.name.localeCompare(b.name, lang, { numeric: true })
            const compared =
              sort === 'modified'
                ? a.mtimeMs - b.mtimeMs
                : sort === 'size'
                  ? (a.sizeBytes ?? 0) - (b.sizeBytes ?? 0)
                  : sort === 'type'
                    ? (a.ext ?? '').localeCompare(b.ext ?? '', lang)
                    : byName()
            return (compared || byName()) * (descending ? -1 : 1)
          })
      children = {
        path,
        lang,
        documents: !!onOpenFile,
        sort,
        descending,
        folders: order(state.listing.folders),
        files: onOpenFile ? order(state.listing.files) : [],
      }
      orderedChildren.current.set(state.listing, children)
    }
    const folders = children?.folders ?? []
    const files = needle
      ? (children?.files ?? []).filter((item) => item.name.toLocaleLowerCase(lang).includes(needle))
      : (children?.files ?? [])
    const visibleCount = visibleCounts.get(path) ?? TREE_PAGE_SIZE
    const visibleFolders = folders.slice(0, visibleCount)
    const visibleFiles = files.slice(0, Math.max(0, visibleCount - folders.length))
    // Keep a restored selection reachable without mounting every preceding sibling.
    const selectedDescendant =
      selectedPath && !samePath(selectedPath, path) && isWithin(selectedPath, path)
    const selectedFolder =
      selectedDescendant && folders.find((entry) => isWithin(selectedPath, entry.path))
    if (selectedFolder && !visibleFolders.includes(selectedFolder))
      visibleFolders.push(selectedFolder)
    const selectedFile =
      selectedDescendant && files.find((entry) => samePath(selectedPath, entry.path))
    if (selectedFile && !visibleFiles.includes(selectedFile)) visibleFiles.push(selectedFile)
    const remaining = folders.length + files.length - visibleFolders.length - visibleFiles.length
    const hasChildren =
      state?.listing && !state.stale && !state.listing.missing
        ? folders.length + files.length > 0
        : !!onOpenFile || hint
    const open = hasChildren && expanded.has(path)
    const showStatus =
      expanded.has(path) && (state?.loading || state?.error || state?.listing?.missing || !readable)
    const current = !!selectedPath && samePath(path, selectedPath)
    const item: Item = { path, name, kind: 'folder', ext: '', mtimeMs: 0, sizeBytes: 0 }
    visibleItems.push(item)
    return (
      <div key={path} role="none">
        <div
          role="treeitem"
          aria-label={name}
          aria-expanded={hasChildren ? open : undefined}
          aria-selected={showCheckboxes && selected ? selected.has(path) : current}
          aria-current={current ? 'location' : undefined}
          aria-checked={
            showCheckboxes ? undefined : mixed?.has(path) ? 'mixed' : selected?.has(path)
          }
          aria-busy={!showCheckboxes && selecting?.has(path) ? true : undefined}
          aria-level={depth + 1}
          className={`ex-tree-row${current ? ' is-current' : ''}${cutPaths?.has(path) ? ' is-cut' : ''}`}
          data-path={path}
          data-kind="folder"
          tabIndex={samePath(focused, path) ? 0 : -1}
          style={{ paddingInlineStart: 6 + Math.min(depth, 9) * 16 }}
          onFocus={() => setFocused(path)}
          onClick={(event) => {
            if (event.detail > 1) return
            setFocused(path)
            if (onSelect && (event.ctrlKey || event.metaKey || event.shiftKey))
              onSelect(item, {
                toggle: event.ctrlKey || event.metaKey,
                range: event.shiftKey,
                additive: event.ctrlKey || event.metaKey,
              })
            else activate(item)
          }}
          onKeyDown={(event) => keyDown(event, item, parent)}
          onContextMenu={(event) => onContext(event, item, depth === 0)}
          title={path}
        >
          {hasChildren ? (
            <button
              type="button"
              tabIndex={-1}
              className={`ex-tree-toggle${open ? ' is-open' : ''}`}
              aria-label={`${t(open ? 'collapseFolder' : 'expandFolder')} · ${name}`}
              onClick={(event) => {
                event.stopPropagation()
                toggle(path)
                focusRow(path)
              }}
            >
              <Icon name="chevron" size={12} />
            </button>
          ) : (
            <span className="ex-tree-toggle-spacer" aria-hidden="true" />
          )}
          {checkbox(item)}
          <FolderGlyph size={20} open={open} />
          <span className="ex-tree-name" dir="auto">
            {name}
          </span>
          {depth === 0 && onRemoveRoot ? (
            <button
              type="button"
              className="ex-tree-remove"
              data-testid="shell-root-remove"
              data-root-path={workspace.path}
              aria-label={`${t('remove')}: ${name}`}
              title={t('remove')}
              disabled={busy}
              onClick={(event) => {
                event.stopPropagation()
                onRemoveRoot(workspace)
              }}
            >
              <Icon name="minus" size={14} />
            </button>
          ) : depth === 0 ? (
            <span className="ex-root-dot" aria-hidden="true" />
          ) : null}
        </div>
        {(open || showStatus) && (
          <div role="group">
            {(!readable || state?.listing?.missing) && (
              <div className="ex-tree-message ex-error" role="status">
                {t('folderUnavailable')}
              </div>
            )}
            {state?.loading && !state.listing && (
              <div className="ex-tree-message" role="status">
                {t('loading')}
              </div>
            )}
            {state?.error && (
              <div className="ex-tree-message ex-error">
                <span>{state.error}</span>
                <button type="button" onClick={() => void load(path, true)}>
                  {t('retry')}
                </button>
              </div>
            )}
            {open &&
              visibleFolders.map((entry) =>
                renderFolder(
                  workspace,
                  entry.path,
                  entry.name,
                  depth + 1,
                  path,
                  entry.hasSubfolders,
                ),
              )}
            {open &&
              visibleFiles.map((entry) => renderFile({ ...entry, kind: 'file' }, depth + 1, path))}
            {open && remaining > 0 && (
              <div
                className="ex-tree-message"
                role="none"
                style={{ paddingInlineStart: 6 + Math.min(depth + 1, 9) * 16 }}
              >
                <button
                  type="button"
                  aria-label={`${t('loadMore')} · ${name}`}
                  onClick={() => {
                    setVisibleCounts((old) => new Map(old).set(path, visibleCount + TREE_PAGE_SIZE))
                    const next = folders[visibleCount] ?? files[visibleCount - folders.length]
                    if (next) focusRow(next.path)
                  }}
                >
                  {t('loadMore')} ({remaining})
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }
  const content = roots.map((entry) => renderFolder(entry, entry.path, entry.name, 0))
  const snapshotKey = JSON.stringify(
    visibleItems.map((item) => [
      item.path,
      item.name,
      item.kind,
      item.mtimeMs,
      item.sizeBytes,
      item.starred,
      item.missing,
    ]),
  )
  if (itemSnapshot.current.key !== snapshotKey)
    itemSnapshot.current = { key: snapshotKey, items: visibleItems }
  const snapshot = itemSnapshot.current.items
  useEffect(() => onVisibleItemsChange?.(snapshot), [snapshot, onVisibleItemsChange])
  useEffect(() => {
    if (!snapshot.some((item) => samePath(item.path, focused))) setFocused(snapshot[0]?.path ?? '')
  }, [snapshot, focused])
  useEffect(() => {
    if (!active || typeof IntersectionObserver === 'undefined') {
      setViewportPaths(null)
      return
    }
    const visible = new Set<string>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const path = (entry.target as HTMLElement).dataset.path
          if (path) entry.isIntersecting ? visible.add(path) : visible.delete(path)
        }
        setViewportPaths(new Set(visible))
      },
      { root: tree.current?.closest('.ex-tree-scroll'), rootMargin: '160px 0px' },
    )
    for (const row of tree.current?.querySelectorAll('[data-kind="file"]') ?? [])
      observer.observe(row)
    return () => observer.disconnect()
  }, [active, snapshot])
  const statusFiles = active
    ? snapshot
        .filter(
          (item) =>
            item.kind === 'file' &&
            (!viewportPaths || viewportPaths.has(item.path)) &&
            roots.some(
              (entry) => (entry.readable ?? entry.usable) && isWithin(item.path, entry.path),
            ),
        )
        .slice(0, 256)
    : []
  const searchStatuses = useRagStatuses(statusFiles)
  const tableStatuses = useAnalyticsStatuses(statusFiles)
  return (
    <FileStatuses.Provider
      value={{
        paths: new Set(statusFiles.map((item) => item.path)),
        search: searchStatuses,
        tables: tableStatuses,
      }}
    >
      <div
        ref={tree}
        role="tree"
        className="ex-tree"
        aria-label={onOpenFile ? t('files') : `${t('folders')} · ${roots[0]?.name ?? ''}`}
        aria-multiselectable={showCheckboxes && onSelect ? true : undefined}
      >
        {content}
      </div>
    </FileStatuses.Provider>
  )
}
