import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import type { FolderListing, FolderRoot } from '../../../shared/home-api'
import type { DirectoryState } from './useDirectories'
import { EXPANDED_KEY, isWithin, samePath } from './model'
import type { Item } from './model'
import { DocumentIcon, FolderGlyph, Icon } from './Icons'
import { useI18n } from '../locale'
import { explorerText } from './strings'

const TREE_PAGE_SIZE = 50
type OrderedChildren = Pick<FolderListing, 'folders' | 'files'> & {
  path: string
  lang: string
  documents: boolean
}

type Props = {
  selectedPath?: string
  revision: number
  get: (path: string) => DirectoryState | undefined
  load: (path: string, force?: boolean) => Promise<unknown>
  navigate: (path: string) => void
  onOpenFile?: (path: string) => void
  onContext: (event: MouseEvent, item: Item, root: boolean) => void
} & ({ root: FolderRoot; roots?: never } | { roots: readonly FolderRoot[]; root?: never })

/** One keyboard tree covers every registered root and its lazily loaded documents. */
export function DirectoryTree({
  root,
  roots: providedRoots,
  selectedPath,
  revision,
  get,
  load,
  navigate,
  onOpenFile,
  onContext,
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
  const tree = useRef<HTMLDivElement>(null)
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
    if (item.kind === 'folder') navigate(item.path)
    else onOpenFile?.(item.path)
  }
  const keyDown = (event: KeyboardEvent<HTMLElement>, item: Item, parent?: string) => {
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
      if (!event.repeat) activate(item)
    } else return
    event.preventDefault()
    event.stopPropagation()
    if (next?.dataset.path) focusRow(next.dataset.path)
  }
  const renderFile = (item: Item, depth: number, parent: string) => (
    <div
      key={item.path}
      role="treeitem"
      aria-label={item.name}
      aria-selected={!!selectedPath && samePath(item.path, selectedPath)}
      aria-level={depth + 1}
      className={`ex-tree-row ex-tree-file${selectedPath && samePath(item.path, selectedPath) ? ' is-current' : ''}`}
      data-path={item.path}
      data-kind="file"
      tabIndex={samePath(focused, item.path) ? 0 : -1}
      style={{ paddingInlineStart: 6 + Math.min(depth, 9) * 16 }}
      onFocus={() => setFocused(item.path)}
      onClick={(event) => {
        if (event.detail > 1) return
        setFocused(item.path)
        onOpenFile?.(item.path)
      }}
      onKeyDown={(event) => keyDown(event, item, parent)}
      onContextMenu={(event) => onContext(event, item, false)}
      title={item.path}
    >
      <span className="ex-tree-toggle-spacer" aria-hidden="true" />
      <DocumentIcon ext={item.ext} size={20} />
      <span className="ex-tree-name" dir="auto">
        {item.name}
      </span>
    </div>
  )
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
        children.documents !== !!onOpenFile)
    ) {
      const order = <T extends { path: string; name: string }>(entries: readonly T[]) =>
        entries
          .filter((entry) => isWithin(entry.path, path) && !samePath(entry.path, path))
          .sort((a, b) => a.name.localeCompare(b.name, lang, { numeric: true }))
      children = {
        path,
        lang,
        documents: !!onOpenFile,
        folders: order(state.listing.folders),
        files: onOpenFile ? order(state.listing.files) : [],
      }
      orderedChildren.current.set(state.listing, children)
    }
    const folders = children?.folders ?? []
    const files = children?.files ?? []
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
    return (
      <div key={path} role="none">
        <div
          role="treeitem"
          aria-label={name}
          aria-expanded={hasChildren ? open : undefined}
          aria-selected={current}
          aria-level={depth + 1}
          className={`ex-tree-row${current ? ' is-current' : ''}`}
          data-path={path}
          data-kind="folder"
          tabIndex={samePath(focused, path) ? 0 : -1}
          style={{ paddingInlineStart: 6 + Math.min(depth, 9) * 16 }}
          onFocus={() => setFocused(path)}
          onClick={() => {
            setFocused(path)
            navigate(path)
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
          <FolderGlyph size={20} open={open} />
          <span className="ex-tree-name" dir="auto">
            {name}
          </span>
          {depth === 0 && <span className="ex-root-dot" aria-hidden="true" />}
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
  return (
    <div
      ref={tree}
      role="tree"
      className="ex-tree"
      aria-label={onOpenFile ? t('files') : `${t('folders')} · ${roots[0]?.name ?? ''}`}
    >
      {roots.map((entry) => renderFolder(entry, entry.path, entry.name, 0))}
    </div>
  )
}
