import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import type { FolderRoot } from '../../../shared/home-api'
import type { DirectoryState } from './useDirectories'
import { EXPANDED_KEY, isWithin, samePath } from './model'
import type { Item } from './model'
import { FolderGlyph, Icon } from './Icons'
import { useI18n } from '../locale'
import { explorerText } from './strings'

interface Props {
  root: FolderRoot
  selectedPath?: string
  revision: number
  get: (path: string) => DirectoryState | undefined
  load: (path: string, force?: boolean) => Promise<unknown>
  navigate: (path: string) => void
  onContext: (event: MouseEvent, item: Item, root: boolean) => void
}
export function DirectoryTree({
  root,
  selectedPath,
  revision,
  get,
  load,
  navigate,
  onContext,
}: Props) {
  const { lang } = useI18n()
  const t = explorerText(lang)
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(EXPANDED_KEY) || '[]')
      return new Set([
        root.path,
        ...(Array.isArray(saved)
          ? saved.filter((s): s is string => typeof s === 'string').slice(0, 128)
          : []),
      ])
    } catch {
      return new Set([root.path])
    }
  })
  const [focused, setFocused] = useState(root.path)
  const tree = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setExpanded((old) => new Set([...old, root.path]))
    setFocused(root.path)
  }, [root.path])
  useEffect(() => {
    if (!(root.readable ?? root.usable)) return
    // Saved expansion paths are preferences, not evidence that a directory still exists.
    // Discover each expanded child through its current parent listing before loading it.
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
    loadExpanded(root.path)
  }, [expanded, root.path, root.readable, root.usable, get, load, revision])
  useEffect(() => {
    try {
      localStorage.setItem(EXPANDED_KEY, JSON.stringify([...expanded].slice(-128)))
    } catch {
      /* Private windows can deny storage. */
    }
  }, [expanded])
  useEffect(() => {
    if (!selectedPath || !isWithin(selectedPath, root.path)) return
    const components = selectedPath.replace(/\\/g, '/').split('/')
    const paths: string[] = []
    for (let i = 1; i < components.length; i++) {
      const p = components.slice(0, i).join(selectedPath.includes('\\') ? '\\' : '/')
      if (isWithin(p, root.path)) paths.push(p)
    }
    setExpanded((old) => new Set([...old, root.path, ...paths]))
  }, [selectedPath, root.path])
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
      ].find((el) => el.dataset.path === path)
      row?.focus()
      row?.scrollIntoView({ block: 'nearest' })
    })
  }
  const keyDown = (e: KeyboardEvent<HTMLElement>, path: string, parent?: string) => {
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl'
    const rows = [...(tree.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])]
    const index = rows.findIndex((row) => row.dataset.path === path)
    let next: HTMLElement | undefined
    if (e.key === 'ArrowDown') next = rows[Math.min(rows.length - 1, index + 1)]
    else if (e.key === 'ArrowUp') next = rows[Math.max(0, index - 1)]
    else if (e.key === 'Home') next = rows[0]
    else if (e.key === 'End') next = rows[rows.length - 1]
    else if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) {
      if (e.currentTarget.getAttribute('aria-expanded') === 'false') toggle(path)
      else if (
        e.currentTarget.getAttribute('aria-expanded') === 'true' &&
        rows[index + 1]?.dataset.path &&
        isWithin(rows[index + 1].dataset.path!, path)
      )
        next = rows[index + 1]
    } else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) {
      if (e.currentTarget.getAttribute('aria-expanded') === 'true') toggle(path)
      else if (parent) focusRow(parent)
    } else if (e.key === 'Enter' || e.key === ' ') {
      navigate(path)
    } else return
    e.preventDefault()
    e.stopPropagation()
    if (next?.dataset.path) focusRow(next.dataset.path)
  }
  const render = (
    path: string, name: string, depth: number, parent?: string, hint = false,
  ): ReactNode => {
    if (depth > 40) return null
    const state = (root.readable ?? root.usable) ? get(path) : undefined
    const folders = [...(state?.listing?.folders ?? [])].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true }),
    )
    const hasChildren = state?.listing && !state.stale && !state.listing.missing
      ? folders.length > 0
      : hint
    const open = hasChildren && expanded.has(path)
    const showStatus = expanded.has(path) && (
      state?.loading || state?.error || state?.listing?.missing || !(root.readable ?? root.usable)
    )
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
          tabIndex={samePath(focused, path) ? 0 : -1}
          style={{ paddingInlineStart: 6 + Math.min(depth, 9) * 16 }}
          onFocus={() => setFocused(path)}
          onClick={() => {
            setFocused(path)
            navigate(path)
          }}
          onKeyDown={(event) => keyDown(event, path, parent)}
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
          ) : <span className="ex-tree-toggle-spacer" aria-hidden="true" />}
          <FolderGlyph size={20} open={open} />
          <span className="ex-tree-name" dir="auto">
            {name}
          </span>
          {depth === 0 && <span className="ex-root-dot" aria-hidden="true" />}
        </div>
        {(open || showStatus) && (
          <div role="group">
            {(!(root.readable ?? root.usable) || state?.listing?.missing) && (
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
            {open && folders.map((folder) => render(folder.path, folder.name, depth + 1, path, folder.hasSubfolders))}
          </div>
        )}
      </div>
    )
  }
  return (
    <div ref={tree} role="tree" className="ex-tree" aria-label={`${t('folders')} · ${root.name}`}>
      {render(root.path, root.name, 0)}
    </div>
  )
}
