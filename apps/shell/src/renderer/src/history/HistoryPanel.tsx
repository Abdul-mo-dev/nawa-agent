// Modified for Nawa: product branding and upgrade compatibility.
import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { AnchoredMenu, CHAT_LABELS, exportConversation } from '@nawa/ui'
import { Icon } from '../explorer/Icons'
import { useI18n } from '../locale'
import type { ConversationSummary } from '../../../shared/conversation-api'
import { useSidebarText } from '../explorer/sidebar-i18n'

export function HistoryPanel({
  folder,
  anchorRef,
  currentId,
  version,
  onOpen,
  onRename,
  onDelete,
  onArchive,
  onRestore,
  onPurge,
  onClose,
  recentlyDeletedId,
  folderFilterEnabled = true,
}: {
  folder: string | null
  anchorRef: RefObject<HTMLElement | null>
  currentId: string
  version: number
  onOpen: (id: string) => Promise<void>
  onRename: (id: string, title: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onArchive: (id: string, archived: boolean) => Promise<void>
  onRestore: (id: string) => Promise<void>
  onPurge: (id: string) => Promise<void>
  onClose: () => void
  recentlyDeletedId?: string | null
  folderFilterEnabled?: boolean
}) {
  const { s } = useSidebarText()
  const { lang } = useI18n(),
    labels = CHAT_LABELS[lang]
  const [view, setView] = useState<'active' | 'archived' | 'trash'>('active')
  const [refresh, setRefresh] = useState(0)
  const [deletedId, setDeletedId] = useState<string | null>(recentlyDeletedId ?? null)
  const [folderFilter, setFolderFilter] = useState(folder ?? '__workspace__')
  const [folders, setFolders] = useState<Array<{ id: string; path: string | null; name: string }>>(
    [],
  )
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [rows, setRows] = useState<ConversationSummary[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [renameId, setRenameId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [actionsOpenId, setActionsOpenId] = useState<string | null>(null)
  const actionsTrigger = useRef<HTMLButtonElement | null>(null)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  // The anchor can be remounted with a different conversation. Measure after
  // its parent ref has been attached, including when history remains open.
  useEffect(() => {
    const update = () => {
      const anchor = anchorRef.current
      if (!anchor) return
      const rect = anchor.getBoundingClientRect()
      const width = Math.min(560, window.innerWidth - 24)
      const maxHeight = Math.min(window.innerHeight * 0.7, 560)
      setPosition({
        top: Math.max(12, Math.min(rect.bottom + 8, window.innerHeight - maxHeight - 12)),
        left: Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)),
      })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchorRef])
  useEffect(() => {
    if (!folderFilterEnabled) return
    let alive = true
    void (async () => {
      const unique = new Map<string, { id: string; path: string | null; name: string }>()
      for (const folderView of ['active', 'archived', 'trash'] as const) {
        let offset = 0
        let total = Infinity
        while (offset < total) {
          const page = await window.nawaHistory.list({ offset, view: folderView })
          if (!alive) return
          for (const row of page.conversations) {
            const id = row.folder ?? '__workspace__'
            unique.set(id, { id, path: row.folder, name: row.folderName })
          }
          total = page.total
          if (!page.conversations.length) break
          offset += page.conversations.length
        }
      }
      if (folder && !unique.has(folder))
        unique.set(folder, {
          id: folder,
          path: folder,
          name: folder.split(/[\\/]/).at(-1) || folder,
        })
      if (!folder && !unique.has('__workspace__'))
        unique.set('__workspace__', {
          id: '__workspace__',
          path: null,
          name: 'Workspace selection',
        })
      if (alive) setFolders([...unique.values()].sort((a, b) => a.name.localeCompare(b.name)))
    })().catch((cause) => {
      if (alive) setError(cause instanceof Error ? cause.message : String(cause))
    })
    return () => {
      alive = false
    }
  }, [folder, folderFilterEnabled, version, refresh])
  useEffect(() => {
    if (!actionsOpenId) return
    const dismiss = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element && target.closest('.nawa-history-row-actions')))
        setActionsOpenId(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActionsOpenId(null)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [actionsOpenId])
  useEffect(() => {
    let alive = true
    const timer = setTimeout(
      () => {
        setLoading(true)
        void window.nawaHistory
          .list({
            ...(folderFilter === '__all__'
              ? {}
              : { folder: folderFilter === '__workspace__' ? null : folderFilter }),
            query,
            offset,
            view,
          })
          .then((result) => {
            if (!alive) return
            setRows((previous) =>
              offset
                ? [
                    ...previous,
                    ...result.conversations.filter(
                      (row) => !previous.some((old) => old.id === row.id),
                    ),
                  ]
                : result.conversations,
            )
            setTotal(result.total)
            setError(null)
          })
          .catch((cause) => {
            if (alive) setError(cause instanceof Error ? cause.message : String(cause))
          })
          .finally(() => {
            if (alive) setLoading(false)
          })
      },
      query ? 150 : 0,
    )
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [folderFilter, query, offset, version, view, refresh])
  const perform = async (work: () => Promise<void>) => {
    if (pending) return
    setPending(true)
    setError(null)
    try {
      await work()
      setRenameId(null)
      setDeleteId(null)
      setOffset(0)
      setRefresh((value) => value + 1)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setPending(false)
    }
  }
  if (!position) return null
  return createPortal(
    <div
      className="nawa-history-panel"
      role="region"
      aria-label={s('Conversation history')}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      style={{ position: 'fixed', top: position.top, left: position.left, zIndex: 1000 }}
    >
      <div className="nawa-history-heading">
        <strong>{s('Conversation history')}</strong>
        <button
          type="button"
          className="nawa-history-icon"
          aria-label={s('Close history')}
          title={s('Close history')}
          onClick={onClose}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
      <div className="nawa-history-filters">
        <input
          type="search"
          aria-label={labels.search}
          placeholder={labels.search}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setOffset(0)
          }}
        />
        <select
          aria-label={labels.history}
          value={view}
          onChange={(event) => {
            setView(event.target.value as typeof view)
            setOffset(0)
            setRows([])
            setDeleteId(null)
            setRenameId(null)
          }}
        >
          <option value="active">{labels.active}</option>
          <option value="archived">{labels.archived}</option>
          <option value="trash">{labels.trash}</option>
        </select>
        {folderFilterEnabled && (
          <select
            aria-label={s('Conversation folder')}
            value={folderFilter}
            onChange={(event) => {
              setFolderFilter(event.target.value)
              setOffset(0)
              setRows([])
              setDeleteId(null)
              setRenameId(null)
              setActionsOpenId(null)
            }}
          >
            <option value="__all__">{s('All folders')}</option>
            {folders.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {deletedId && (
        <div role="status">
          {labels.trash}{' '}
          <button
            type="button"
            className="ws-chat-close"
            disabled={pending}
            onClick={() =>
              void perform(async () => {
                await onRestore(deletedId)
                setDeletedId(null)
              })
            }
          >
            {labels.undo}
          </button>
        </div>
      )}
      <div className="nawa-history-rows" aria-busy={loading}>
        {!rows.length && !loading && <p>{s('No saved conversations here yet.')}</p>}
        {rows.map((row) => (
          <div
            className={`nawa-history-row${row.id === currentId ? ' is-active' : ''}`}
            key={row.id}
          >
            <div className="nawa-history-row-heading">
              <button
                type="button"
                className="nawa-history-open"
                data-conversation-id={row.id}
                disabled={pending || view === 'trash'}
                aria-current={row.id === currentId ? 'true' : undefined}
                onClick={() => void perform(() => onOpen(row.id))}
              >
                <strong>{row.title}</strong>
                <span>
                  {new Date(row.updatedAt).toLocaleString()} · {row.messageCount} {s('messages')}
                </span>
                <span>
                  {s('Sources unchecked — open the conversation to recheck its answer sources.')}
                </span>
                {folderFilter === '__all__' && (
                  <span title={row.folder || 'Workspace'}>
                    {row.folder || 'Workspace selection'}
                  </span>
                )}
              </button>
              <div className="nawa-history-row-actions">
                <button
                  type="button"
                  className="nawa-history-icon"
                  aria-label={s('Conversation actions')}
                  title={s('Conversation actions')}
                  aria-haspopup="menu"
                  aria-expanded={actionsOpenId === row.id}
                  disabled={pending}
                  onClick={(event) => {
                    actionsTrigger.current = event.currentTarget
                    setActionsOpenId((id) => (id === row.id ? null : row.id))
                  }}
                >
                  <Icon name="more" size={16} />
                </button>
                {actionsOpenId === row.id && (
                  <AnchoredMenu
                    className="nawa-history-actions-menu"
                    anchor={actionsTrigger.current}
                    label={s('Conversation actions')}
                    onClose={() => setActionsOpenId(null)}
                  >
                    {view === 'trash' ? (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={pending}
                          onClick={() => {
                            setActionsOpenId(null)
                            void perform(() => onRestore(row.id))
                          }}
                        >
                          <Icon name="restore" size={15} />
                          {labels.restore}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="is-danger"
                          disabled={pending}
                          onClick={() => {
                            setDeleteId(row.id)
                            setActionsOpenId(null)
                          }}
                        >
                          <Icon name="trash" size={15} />
                          {labels.permanent}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={pending}
                          onClick={() => {
                            setRenameId(row.id)
                            setTitle(row.title)
                            setDeleteId(null)
                            setActionsOpenId(null)
                          }}
                        >
                          <Icon name="rename" size={15} />
                          {labels.rename}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={pending}
                          onClick={() => {
                            setActionsOpenId(null)
                            void perform(() => onArchive(row.id, view !== 'archived'))
                          }}
                        >
                          <Icon name={view === 'archived' ? 'restore' : 'archive'} size={15} />
                          {view === 'archived' ? labels.restore : labels.archive}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="is-danger"
                          disabled={pending}
                          onClick={() => (
                            setActionsOpenId(null),
                            void perform(async () => {
                              await onDelete(row.id)
                              setDeletedId(row.id)
                            })
                          )}
                        >
                          <Icon name="trash" size={15} />
                          {labels.trash}
                        </button>
                        {(['md', 'json'] as const).map((format) => (
                          <button
                            key={format}
                            type="button"
                            role="menuitem"
                            disabled={pending}
                            onClick={() => (
                              setActionsOpenId(null),
                              void perform(async () => {
                                const record = await window.nawaHistory.get(row.id)
                                exportConversation(
                                  record.title,
                                  record.messages,
                                  format,
                                  format === 'json'
                                    ? await window.nawaHistory.export(row.id)
                                    : undefined,
                                )
                              })
                            )}
                          >
                            <Icon name={format === 'md' ? 'download' : 'code'} size={15} />
                            {format === 'md' ? labels.export : labels.exportJson}
                          </button>
                        ))}
                      </>
                    )}
                  </AnchoredMenu>
                )}
              </div>
            </div>
            {renameId === row.id && (
              <form
                className="nawa-history-inline"
                onSubmit={(event) => {
                  event.preventDefault()
                  void perform(() => onRename(row.id, title.trim()))
                }}
              >
                <input
                  autoFocus
                  aria-label={s('Conversation title')}
                  value={title}
                  maxLength={200}
                  onChange={(event) => setTitle(event.target.value)}
                />
                <button type="submit" className="ws-chat-send" disabled={pending || !title.trim()}>
                  {s('Save title')}
                </button>
                <button type="button" className="ws-chat-close" onClick={() => setRenameId(null)}>
                  {s('Cancel')}
                </button>
              </form>
            )}
            {deleteId === row.id && (
              <div
                className="nawa-history-inline"
                role="group"
                aria-label={s('Delete conversation confirmation')}
              >
                <p>{labels.permanentHint}</p>
                <button type="button" className="ws-chat-close" onClick={() => setDeleteId(null)}>
                  {s('Cancel')}
                </button>
                <button
                  type="button"
                  className="ws-chat-send"
                  disabled={pending}
                  onClick={() => void perform(() => onPurge(row.id))}
                >
                  {labels.permanent}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      {rows.length < total && (
        <button
          type="button"
          className="ws-chat-close"
          disabled={loading}
          onClick={() => setOffset(rows.length)}
        >
          {s('Load more conversations')}
        </button>
      )}
      <div className="nawa-history-storage">
        <span>
          {s('Saved locally in SQLite ·')} {total} {s('conversations')}
        </span>
      </div>
    </div>,
    document.body,
  )
}
