import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import type { Item, Preferences, SortKey } from './model'
import { isWithin, sizeLabel } from './model'
import type { FolderRoot } from '../../../shared/home-api'
import { readiness } from './readiness'
import { RagBadge, useRagStatuses } from '../rag/RagStatus'
import { AnalyticsBadge, useAnalyticsStatuses } from '../analytics/AnalyticsStatus'
import { DocumentIcon, FolderGlyph, Icon } from './Icons'
import type { ExplorerString } from './strings'
import { PatternBlankSpace } from '../appearance/EmptySpacePattern'
interface Props {
  items: Item[]
  decorate?: boolean
  roots: readonly FolderRoot[]
  selected: Set<string>
  highlighted?: ReadonlySet<string>
  onHighlight?: (
    path: string,
    options: { toggle?: boolean; range?: boolean; additive?: boolean },
  ) => void
  onHighlightAll?: () => void
  mixed?: ReadonlySet<string>
  selecting?: ReadonlySet<string>
  cutPaths: Set<string>
  preferences: Preferences
  locale: string
  text: (key: ExplorerString) => string
  onSelect: (
    path: string,
    options: { toggle?: boolean; range?: boolean; additive?: boolean },
  ) => void
  onSelectAll: (toggle?: boolean) => void
  onOpen: (item: Item) => void
  onContext: (event: MouseEvent, item: Item) => void
  onRename: () => void
  onDelete: () => void
  onSort: (key: SortKey) => void
}
/** Window both details and icon views so a 10,000-entry folder does not create 10,000 DOM rows. */
export function FileList({
  items,
  decorate = false,
  roots,
  selected,
  highlighted = selected,
  onHighlight,
  onHighlightAll,
  mixed,
  selecting,
  cutPaths,
  preferences: p,
  locale,
  text: t,
  onSelect,
  onSelectAll,
  onOpen,
  onContext,
  onRename,
  onDelete,
  onSort,
}: Props) {
  const host = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({
    height: 600,
    width: 800,
    top: 0,
    padding: 0,
    measured: false,
  })
  const [focused, setFocused] = useState<string | null>(null)
  const typeahead = useRef({ text: '', time: 0 })
  const tile = p.view === 'tiles',
    rowHeight = tile ? 190 : p.compact ? 32 : 42
  const columns = tile ? Math.max(1, Math.floor((viewport.width - 24) / 156)) : 1
  const rows = Math.ceil(items.length / columns)
  // The virtual row height includes the tile gap, so this conservative remainder
  // never overlaps a file or adds scrolling to a list that already fits.
  const unusedHeight =
    decorate && viewport.measured && viewport.top === 0
      ? Math.max(0, viewport.height - viewport.padding - rows * rowHeight)
      : 0
  const firstRow = Math.max(0, Math.floor(viewport.top / rowHeight) - 4)
  const lastRow = Math.min(rows, Math.ceil((viewport.top + viewport.height) / rowHeight) + 4)
  const first = firstRow * columns,
    last = Math.min(items.length, lastRow * columns)
  const statusFiles = items
    .slice(first, last)
    .filter(
      (item) =>
        item.kind === 'file' &&
        roots.some((root) => (root.readable ?? root.usable) && isWithin(item.path, root.path)),
    )
  const statusPaths = new Set(statusFiles.map((item) => item.path))
  const {
    statuses: ragStatuses,
    error: ragStatusError,
    progress: ragProgress,
  } = useRagStatuses(statusFiles)
  const {
    statuses: analyticsStatuses,
    error: analyticsStatusError,
    progress: analyticsProgress,
  } = useAnalyticsStatuses(statusFiles)
  const agentStatus = (item: Item) => {
    if (!statusPaths.has(item.path)) return null
    const state =
      ragStatusError || analyticsStatusError
        ? 'prepFailed'
        : readiness(
            item.path,
            ragStatuses[item.path],
            analyticsStatuses[item.path],
            ragProgress,
            analyticsProgress,
          ).state
    if (state === 'notPrepared') return null
    return (
      <span
        className="ex-ready"
        data-ready={state}
        title={t(state) + ' · ' + t('readinessHelp')}
        aria-label={t(state)}
      >
        <Icon
          name={state === 'agentReady' ? 'check' : state === 'preparing' ? 'refresh' : 'info'}
          size={13}
        />
        <span>{t(state)}</span>
      </span>
    )
  }
  useEffect(() => {
    const el = scroll.current
    if (!el) return
    const measure = () => {
      const style = getComputedStyle(el)
      setViewport((v) => ({
        ...v,
        width: el.clientWidth,
        height: el.clientHeight,
        top: el.scrollTop,
        padding: (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0),
        measured: true,
      }))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (focused && items.some((item) => item.path === focused)) return
    setFocused(items.find((item) => selected.has(item.path))?.path ?? items[0]?.path ?? null)
  }, [items, focused, selected])
  useEffect(() => {
    const el = scroll.current
    if (!el) return
    el.scrollTop = 0
    setViewport((v) => ({ ...v, top: 0 }))
  }, [p.view, p.compact, items.length, p.sort, p.descending])
  const bringIntoView = (index: number) => {
    const el = scroll.current
    if (!el) return
    const y = Math.floor(index / columns) * rowHeight
    if (y < el.scrollTop) el.scrollTop = y
    else if (y + rowHeight > el.scrollTop + el.clientHeight)
      el.scrollTop = y + rowHeight - el.clientHeight
  }
  const keyboard = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLInputElement || e.altKey) return
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl'
    const ctrl = e.ctrlKey || e.metaKey
    const index = Math.max(
      0,
      items.findIndex((item) => item.path === focused),
    )
    let next: number | undefined
    if (e.key === 'ArrowDown') next = Math.min(items.length - 1, index + columns)
    else if (e.key === 'ArrowUp') next = Math.max(0, index - columns)
    else if (tile && e.key === (rtl ? 'ArrowLeft' : 'ArrowRight'))
      next = Math.min(items.length - 1, index + 1)
    else if (tile && e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) next = Math.max(0, index - 1)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = items.length - 1
    else if (e.key === 'PageDown')
      next = Math.min(
        items.length - 1,
        index + Math.max(columns, Math.floor(viewport.height / rowHeight) * columns),
      )
    else if (e.key === 'PageUp')
      next = Math.max(
        0,
        index - Math.max(columns, Math.floor(viewport.height / rowHeight) * columns),
      )
    else if (e.key === 'Enter' && items[index]) onOpen(items[index])
    else if (e.key === ' ' && items[index]) onSelect(items[index].path, { toggle: true })
    else if (ctrl && e.key.toLowerCase() === 'a') (onHighlightAll ?? onSelectAll)()
    else if (e.key === 'F2') onRename()
    else if (e.key === 'Delete') onDelete()
    else if (!ctrl && !e.altKey && e.key.length === 1 && e.key !== ' ') {
      const now = Date.now(),
        prior = typeahead.current
      const needle = (now - prior.time < 800 ? prior.text : '') + e.key.toLocaleLowerCase(locale)
      typeahead.current = { text: needle, time: now }
      const match = items.findIndex((item) =>
        item.name.toLocaleLowerCase(locale).startsWith(needle),
      )
      if (match >= 0) next = match
    } else return
    e.preventDefault()
    if (next !== undefined && items[next]) {
      setFocused(items[next].path)
      bringIntoView(next)
      if (onHighlight && (e.shiftKey || !ctrl))
        onHighlight(items[next].path, { range: e.shiftKey, additive: ctrl })
      else if (e.shiftKey) onSelect(items[next].path, { range: true, additive: ctrl })
    }
  }
  const date = (ms: number) =>
    ms > 0
      ? new Intl.DateTimeFormat(locale, {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(ms)
      : '—'
  const type = (item: Item) =>
    item.kind === 'folder' ? t('folder') : `${item.ext.toUpperCase()} ${t('file')}`
  const visibleFocused = focused
    ? items.slice(first, last).findIndex((item) => item.path === focused)
    : -1
  return (
    <div
      ref={host}
      className={`ex-file-list${tile ? ' is-tiles' : ''}`}
      role="grid"
      aria-label={t('files')}
      aria-rowcount={items.length + (tile ? 0 : 1)}
      aria-colcount={tile ? 2 : 7}
      aria-multiselectable="true"
      aria-description={t('fileInteractionHint')}
      tabIndex={0}
      aria-activedescendant={visibleFocused >= 0 ? `ex-item-${first + visibleFocused}` : undefined}
      onKeyDown={keyboard}
    >
      {!tile && (
        <div className="ex-list-heading ex-row-layout" role="row">
          <span className="ex-check-cell" role="columnheader">
            <input
              type="checkbox"
              title={t('selectVisible')}
              aria-label={t('selectVisible')}
              checked={items.length > 0 && items.every((item) => selected.has(item.path))}
              ref={(el) => {
                if (el)
                  el.indeterminate =
                    selected.size > 0 && !items.every((item) => selected.has(item.path))
              }}
              onChange={() => onSelectAll(true)}
            />
          </span>
          <div
            role="columnheader"
            aria-sort={p.sort === 'name' ? (p.descending ? 'descending' : 'ascending') : 'none'}
            className="ex-column-name"
          >
            <button type="button" onClick={() => onSort('name')}>
              {t('name')}
              {p.sort === 'name' && <Icon name={p.descending ? 'down' : 'up'} size={12} />}
            </button>
          </div>
          <div
            role="columnheader"
            className="ex-column-indexed"
            aria-label={t('indexed')}
            title={t('indexed')}
          >
            <Icon name="library" size={15} />
          </div>
          <div
            role="columnheader"
            className="ex-column-data"
            aria-label={t('data')}
            title={t('data')}
          >
            <Icon name="table" size={15} />
          </div>
          {(['modified', 'type', 'size'] as const).map((key) => (
            <div
              role="columnheader"
              aria-sort={p.sort === key ? (p.descending ? 'descending' : 'ascending') : 'none'}
              key={key}
              className={`ex-column-${key}`}
            >
              <button type="button" onClick={() => onSort(key)}>
                {t(key)}
                {p.sort === key && <Icon name={p.descending ? 'down' : 'up'} size={12} />}
              </button>
            </div>
          ))}
        </div>
      )}
      <div
        ref={scroll}
        className="ex-file-scroll"
        role="rowgroup"
        onScroll={(e) => {
          const el = e.currentTarget
          setViewport((v) => ({ ...v, top: el.scrollTop }))
        }}
      >
        <div style={{ height: firstRow * rowHeight }} aria-hidden="true" />
        <div
          className={tile ? 'ex-tile-grid' : ''}
          style={tile ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : undefined}
        >
          {items.slice(first, last).map((item, offset) => (
            <div
              role="row"
              id={`ex-item-${first + offset}`}
              aria-rowindex={first + offset + (tile ? 1 : 2)}
              aria-selected={highlighted.has(item.path)}
              key={item.path}
              data-path={item.path}
              className={`${tile ? 'ex-tile' : 'ex-file-row ex-row-layout'}${highlighted.has(item.path) ? ' is-selected' : ''}${focused === item.path ? ' is-focused' : ''}${cutPaths.has(item.path) ? ' is-cut' : ''}`}
              style={{ height: tile ? 178 : rowHeight }}
              title={`${item.name}\n${item.path}`}
              onClick={(e) => {
                if (e.detail > 1) return
                setFocused(item.path)
                host.current?.focus({ preventScroll: true })
                const ctrl = e.ctrlKey || e.metaKey
                ;(onHighlight ?? onSelect)(item.path, {
                  toggle: ctrl,
                  range: e.shiftKey,
                  additive: ctrl,
                })
              }}
              onDoubleClick={(e) => {
                if (
                  !(e.target instanceof HTMLInputElement) &&
                  !e.ctrlKey &&
                  !e.metaKey &&
                  !e.shiftKey
                )
                  onOpen(item)
              }}
              onContextMenu={(e) => {
                setFocused(item.path)
                onContext(e, item)
              }}
            >
              <div role="gridcell" className="ex-check-cell">
                <input
                  type="checkbox"
                  tabIndex={-1}
                  title={t('checked')}
                  aria-label={`${t('checked')}: ${item.name}`}
                  checked={selected.has(item.path)}
                  aria-busy={selecting?.has(item.path) || undefined}
                  ref={(element) => {
                    if (element)
                      element.indeterminate = !!mixed?.has(item.path) || !!selecting?.has(item.path)
                  }}
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onChange={() => {
                    setFocused(item.path)
                    onSelect(item.path, { toggle: true })
                  }}
                />
              </div>
              <div role="gridcell" className="ex-file-name">
                <span className="ex-file-symbol">
                  {item.kind === 'folder' ? (
                    <FolderGlyph size={tile ? 70 : 24} />
                  ) : (
                    <DocumentIcon ext={item.ext} size={tile ? 66 : 26} />
                  )}
                </span>
                <span className="ex-file-label" dir="auto">
                  {item.name}
                </span>
                {agentStatus(item)}
                {tile && statusPaths.has(item.path) && (
                  <RagBadge
                    path={item.path}
                    value={ragStatuses[item.path]}
                    error={ragStatusError}
                    progress={ragProgress}
                  />
                )}
                {tile && statusPaths.has(item.path) && (
                  <AnalyticsBadge
                    path={item.path}
                    value={analyticsStatuses[item.path]}
                    error={analyticsStatusError}
                    progress={analyticsProgress}
                  />
                )}
                {item.starred && <Icon name="star" size={12} className="ex-starred-mark" />}
                {item.missing && <span className="ex-error">{t('unavailable')}</span>}
              </div>
              {!tile && (
                <>
                  <div role="gridcell" className="ex-column-indexed">
                    {statusPaths.has(item.path) ? (
                      <RagBadge
                        path={item.path}
                        value={ragStatuses[item.path]}
                        error={ragStatusError}
                        progress={ragProgress}
                      />
                    ) : (
                      <span className="ex-column-empty">—</span>
                    )}
                  </div>
                  <div role="gridcell" className="ex-column-data">
                    {statusPaths.has(item.path) ? (
                      <AnalyticsBadge
                        path={item.path}
                        value={analyticsStatuses[item.path]}
                        error={analyticsStatusError}
                        progress={analyticsProgress}
                      />
                    ) : (
                      <span className="ex-column-empty">—</span>
                    )}
                  </div>
                  <div role="gridcell" className="ex-column-modified">
                    {date(item.mtimeMs)}
                  </div>
                  <div role="gridcell" className="ex-column-type">
                    {type(item)}
                  </div>
                  <div role="gridcell" className="ex-column-size">
                    {item.kind === 'file' ? sizeLabel(item.sizeBytes, locale) : '—'}
                  </div>
                </>
              )}
              {tile && (
                <span className="ex-tile-meta">
                  {item.kind === 'folder' ? t('folder') : sizeLabel(item.sizeBytes, locale)}
                </span>
              )}
            </div>
          ))}
        </div>
        <div style={{ height: Math.max(0, rows - lastRow) * rowHeight }} aria-hidden="true" />
        {unusedHeight > 0 && (
          <PatternBlankSpace
            placement="directory"
            className="ex-file-pattern-space"
            style={{ blockSize: unusedHeight }}
          />
        )}
      </div>
    </div>
  )
}
