// Modified for Nawa: product branding and upgrade compatibility.
import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { AnchoredMenu, CHAT_LABELS, exportConversation } from '@nawa/ui'
import { Icon } from '../explorer/Icons'
import { useI18n } from '../locale'
import type { ConversationSummary } from '../../../shared/conversation-api'
import type { AgentChatSummary } from '../../../shared/general-agent-api'
import { generalAgentLabels } from '../general-agent/labels'
import { useSidebarText } from '../explorer/sidebar-i18n'
import { useHistoryPopup, type HistoryPlacement } from './history-popup'
import { resourcePathKey } from '../../../shared/resource-selection'
import { useWorkspaceRuns } from '../chat/useWorkspaceRuns'
import { historyPrefix, mergeHistoryPrefix, type UnifiedHistoryRow } from './history-query'
import { historyRunStatusLabel } from './run-status'
import { HistoryFilters, type HistoryFilterGroup } from './HistoryFilters'
import { historyLabels } from '../i18n/strings-history'

export function HistoryPanel({
  folder,
  anchorRef,
  currentId,
  currentAgentId,
  workspaceActive = true,
  version,
  onOpen,
  onOpenAgent,
  onRename,
  onDelete,
  onArchive,
  onRestore,
  onPurge,
  onClose,
  recentlyDeletedId,
  folderFilterEnabled = true,
  placement = 'below',
  panelTarget,
}: {
  folder: string | null
  anchorRef: RefObject<HTMLElement | null>
  currentId: string
  currentAgentId?: string | null
  workspaceActive?: boolean
  version: number
  onOpen: (id: string) => Promise<void>
  onOpenAgent?: (id: string) => void
  onRename: (id: string, title: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onArchive: (id: string, archived: boolean) => Promise<void>
  onRestore: (id: string) => Promise<void>
  onPurge: (id: string) => Promise<void>
  onClose: () => void
  recentlyDeletedId?: string | null
  folderFilterEnabled?: boolean
  placement?: HistoryPlacement
  panelTarget?: HTMLElement | null
}) {
  const { s } = useSidebarText()
  const { lang } = useI18n(),
    labels = CHAT_LABELS[lang]
  const filterLabels = historyLabels(lang)
  const [view, setView] = useState<'active' | 'archived' | 'trash'>('active')
  const [refresh, setRefresh] = useState(0)
  const [deletedId, setDeletedId] = useState<{ id: string; mode: 'workspace' | 'agent' } | null>(
    recentlyDeletedId ? { id: recentlyDeletedId, mode: 'workspace' } : null,
  )
  const [query, setQuery] = useState('')
  const [folderFilter, setFolderFilter] = useState(
    onOpenAgent ? '__all__' : (folder ?? '__workspace__'),
  )
  const [agentRows, setAgentRows] = useState<AgentChatSummary[]>([])
  const [agentError, setAgentError] = useState<string | null>(null)
  const [agentLoading, setAgentLoading] = useState(false)
  const [agentRetry, setAgentRetry] = useState(0)
  const [agentTotal, setAgentTotal] = useState(0)
  const workspaceRuns = useWorkspaceRuns()
  const [modeFilter, setModeFilter] = useState<'all' | 'workspace' | 'agent'>('all')
  const agentLabels = generalAgentLabels(lang)
  const includeAgent = !!onOpenAgent && !!window.nawaGeneralAgent
  useEffect(() => {
    if (!includeAgent) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = window.nawaGeneralAgent.onChanged(() => {
      timer ??= setTimeout(() => {
        timer = undefined
        setAgentRetry((value) => value + 1)
      }, 150)
    })
    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [includeAgent])
  const [folders, setFolders] = useState<Array<{ id: string; path: string | null; name: string }>>(
    [],
  )
  const folderOptions = [
    ...new Map(
      folders.map((entry) => [entry.path ? resourcePathKey(entry.path) : '__workspace__', entry]),
    ).values(),
  ]
  const [offset, setOffset] = useState(0)
  const [rows, setRows] = useState<ConversationSummary[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [renameId, setRenameId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [actionsOpenId, setActionsOpenId] = useState<string | null>(null)
  const actionsTrigger = useRef<HTMLButtonElement | null>(null)
  const { panelRef, position } = useHistoryPopup({
    anchorRef,
    placement,
    rtl: lang === 'ar',
    onClose,
    enabled: !panelTarget,
  })
  useEffect(() => {
    if (!folderFilterEnabled) return
    let alive = true
    void (async () => {
      const unique = new Map<string, { id: string; path: string | null; name: string }>()
      const [workspaceFolders, agentFolders] = await Promise.allSettled([
        window.nawaHistory?.listFolders
          ? window.nawaHistory.listFolders({ view })
          : Promise.resolve([]),
        includeAgent && window.nawaGeneralAgent.listFolders
          ? window.nawaGeneralAgent.listFolders()
          : Promise.resolve([]),
      ])
      if (!alive) return
      const available = workspaceFolders.status === 'fulfilled' ? workspaceFolders.value : []
      if (workspaceFolders.status === 'rejected') setError(String(workspaceFolders.reason))
      for (const row of available) {
        const id = row.folder ?? '__workspace__'
        unique.set(id, { id, path: row.folder, name: row.folderName })
      }
      if (agentFolders.status === 'fulfilled')
        for (const path of agentFolders.value)
          if (!unique.has(path))
            unique.set(path, { id: path, path, name: path.split(/[\\/]/).at(-1) || path })
      if (
        folderFilter !== '__all__' &&
        folderFilter !== '__workspace__' &&
        !unique.has(folderFilter)
      )
        unique.set(folderFilter, {
          id: folderFilter,
          path: folderFilter,
          name: folderFilter.split(/[\\/]/).at(-1) || folderFilter,
        })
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
  }, [folder, folderFilter, folderFilterEnabled, version, refresh, view, agentRetry, includeAgent])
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
    const input = {
      ...(folderFilter === '__all__'
        ? {}
        : { folder: folderFilter === '__workspace__' ? null : folderFilter }),
      query,
      view,
    }
    const count = offset + 50
    setLoading(modeFilter !== 'agent')
    setAgentLoading(includeAgent && modeFilter !== 'workspace')
    const timer = setTimeout(
      () => {
        if (modeFilter !== 'agent')
          void historyPrefix(
            (pageOffset) => window.nawaHistory.list({ ...input, offset: pageOffset }),
            count,
            () => alive,
          )
            .then((result) => {
              if (alive) {
                setRows(result.conversations)
                setTotal(result.total)
                setError(null)
              }
            })
            .catch((cause) => {
              if (alive) setError(String(cause))
            })
            .finally(() => {
              if (alive) setLoading(false)
            })
        if (includeAgent && modeFilter !== 'workspace')
          void historyPrefix<AgentChatSummary>(
            async (pageOffset) => {
              if (window.nawaGeneralAgent.query)
                return window.nawaGeneralAgent.query({ ...input, offset: pageOffset, limit: 50 })
              // Compatibility with older embedded hosts; production uses the paginated query API.
              const records = (await window.nawaGeneralAgent.list()).filter(
                (row) =>
                  view === 'active' &&
                  (folderFilter === '__all__' ||
                    resourcePathKey(row.cwd) === resourcePathKey(folderFilter)) &&
                  `${row.title}\n${row.cwd}`
                    .toLocaleLowerCase()
                    .includes(query.trim().toLocaleLowerCase()),
              )
              return {
                conversations: records.slice(pageOffset, pageOffset + 50),
                total: records.length,
              }
            },
            count,
            () => alive,
          )
            .then((result) => {
              if (alive) {
                setAgentRows(result.conversations)
                setAgentTotal(result.total)
                setAgentError(null)
              }
            })
            .catch((cause) => {
              if (alive) setAgentError(String(cause))
            })
            .finally(() => {
              if (alive) setAgentLoading(false)
            })
      },
      query ? 150 : 0,
    )
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [folderFilter, query, offset, version, view, refresh, agentRetry, includeAgent, modeFilter])
  const combined = mergeHistoryPrefix(
    modeFilter === 'agent' ? [] : rows,
    modeFilter === 'workspace' ? [] : agentRows,
    offset + 50,
  )
  const combinedTotal =
    (modeFilter === 'agent' ? 0 : total) + (modeFilter === 'workspace' ? 0 : agentTotal)
  const actions = (row: Pick<UnifiedHistoryRow, 'mode'>) =>
    row.mode === 'agent'
      ? window.nawaGeneralAgent
      : {
          rename: onRename,
          archive: onArchive,
          delete: onDelete,
          restore: onRestore,
          purge: onPurge,
        }
  const perform = async (work: () => Promise<void>) => {
    if (pending) return
    setPending(true)
    setActionError(null)
    try {
      await work()
      setRenameId(null)
      setDeleteId(null)
      setOffset(0)
      setRefresh((value) => value + 1)
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setPending(false)
    }
  }
  const resetFilterPage = () => {
    setOffset(0)
    setRows([])
    setAgentRows([])
    setDeleteId(null)
    setRenameId(null)
    setActionsOpenId(null)
  }
  const filterGroups: HistoryFilterGroup[] = []
  if (includeAgent)
    filterGroups.push({
      id: 'mode',
      label: filterLabels.mode,
      value: modeFilter,
      options: [
        { value: 'all', label: filterLabels.allModes },
        { value: 'workspace', label: agentLabels.workspace },
        { value: 'agent', label: agentLabels.agent },
      ],
      onChange: (value) => {
        setModeFilter(value as typeof modeFilter)
        resetFilterPage()
      },
    })
  filterGroups.push({
    id: 'status',
    label: filterLabels.status,
    value: view,
    options: [
      { value: 'active', label: labels.active },
      { value: 'archived', label: labels.archived },
      { value: 'trash', label: labels.trash },
    ],
    onChange: (value) => {
      setView(value as typeof view)
      resetFilterPage()
    },
  })
  if (folderFilterEnabled)
    filterGroups.push({
      id: 'folder',
      label: filterLabels.folder,
      value: folderFilter,
      options: [
        { value: '__all__', label: filterLabels.allFolders },
        ...folderOptions.map((option) => ({
          value: option.id,
          label: option.path ? option.name : filterLabels.workspaceSelection,
          title: option.path ?? filterLabels.workspaceSelection,
        })),
      ],
      onChange: (value) => {
        setFolderFilter(value)
        resetFilterPage()
      },
    })
  const activeFilterCount =
    Number(includeAgent && modeFilter !== 'all') +
    Number(view !== 'active') +
    Number(folderFilterEnabled && folderFilter !== '__all__')
  if (!position && !panelTarget) return null
  return createPortal(
    <div
      ref={panelRef}
      className={'nawa-history-panel' + (panelTarget ? ' is-embedded' : '')}
      role={panelTarget ? 'region' : 'dialog'}
      aria-label={s('Conversation history')}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      style={
        panelTarget
          ? undefined
          : { position: 'fixed', boxSizing: 'border-box', ...position, zIndex: 1000 }
      }
    >
      {!panelTarget && (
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
      )}
      <div className="nawa-history-filters">
        <input
          type="search"
          aria-label={labels.search}
          placeholder={labels.search}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setRows([])
            setAgentRows([])
            setOffset(0)
          }}
        />
        <HistoryFilters
          groups={filterGroups}
          activeCount={activeFilterCount}
          onReset={() => {
            setModeFilter('all')
            setView('active')
            if (folderFilterEnabled) setFolderFilter('__all__')
            resetFilterPage()
          }}
        />
      </div>
      {error && (
        <p role="alert">
          {agentLabels.workspace}: {error}{' '}
          <button
            type="button"
            className="ws-chat-close"
            onClick={() => setRefresh((value) => value + 1)}
          >
            {s('Retry')}
          </button>
        </p>
      )}
      {agentError && (
        <p role="alert">
          {agentLabels.agent}: {agentError}{' '}
          <button
            type="button"
            className="ws-chat-close"
            onClick={() => setAgentRetry((value) => value + 1)}
          >
            {s('Retry')}
          </button>
        </p>
      )}
      {actionError && <p role="alert">{actionError}</p>}
      {deletedId && (
        <div role="status">
          {labels.trash}{' '}
          <button
            type="button"
            className="ws-chat-close"
            disabled={pending}
            onClick={() =>
              void perform(async () => {
                await actions(deletedId).restore(deletedId.id)
                setDeletedId(null)
              })
            }
          >
            {labels.undo}
          </button>
        </div>
      )}
      <div className="nawa-history-rows" aria-busy={loading || agentLoading}>
        {!combined.length && !loading && !agentLoading && (
          <p>{s('No saved conversations here yet.')}</p>
        )}
        {combined.map((row) => (
          <div
            className={`nawa-history-row${(row.mode === 'workspace' ? workspaceActive && row.id === currentId : !workspaceActive && row.id === currentAgentId) ? ' is-active' : ''}`}
            key={row.key}
          >
            <div className="nawa-history-row-heading">
              <button
                type="button"
                className="nawa-history-open"
                data-conversation-id={row.id}
                disabled={pending || view === 'trash'}
                aria-current={
                  (
                    row.mode === 'workspace'
                      ? workspaceActive && row.id === currentId
                      : !workspaceActive && row.id === currentAgentId
                  )
                    ? 'true'
                    : undefined
                }
                onClick={() =>
                  void perform(async () => {
                    if (row.mode === 'agent') onOpenAgent?.(row.id)
                    else await onOpen(row.id)
                  })
                }
              >
                <strong>{row.title}</strong>
                <span>
                  {includeAgent &&
                    `${row.mode === 'agent' ? agentLabels.agent : agentLabels.workspace} · `}
                  {new Date(row.updatedAt).toLocaleString()}
                  {row.messageCount !== undefined && ` · ${row.messageCount} ${s('messages')}`}
                </span>
                {row.mode === 'workspace' && (
                  <span>
                    {s('Sources unchecked — open the conversation to recheck its answer sources.')}
                  </span>
                )}
                {(() => {
                  const status =
                    row.mode === 'agent'
                      ? row.runState
                      : workspaceRuns.find((run) => run.id === row.id)?.status
                  return status && <span>{s(historyRunStatusLabel(status)!)}</span>
                })()}
                {folderFilter === '__all__' && (
                  <span title={row.folder || filterLabels.workspaceSelection}>
                    <bdi>{row.folder || filterLabels.workspaceSelection}</bdi>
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
                  aria-expanded={actionsOpenId === row.key}
                  disabled={pending}
                  onClick={(event) => {
                    actionsTrigger.current = event.currentTarget
                    setActionsOpenId((id) => (id === row.key ? null : row.key))
                  }}
                >
                  <Icon name="more" size={16} />
                </button>
                {actionsOpenId === row.key && (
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
                            void perform(() => actions(row).restore(row.id))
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
                            setDeleteId(row.key)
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
                            setRenameId(row.key)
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
                            void perform(() => actions(row).archive(row.id, view !== 'archived'))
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
                              await actions(row).delete(row.id)
                              setDeletedId({ id: row.id, mode: row.mode })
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
                                if (row.mode === 'agent') {
                                  const exported = await window.nawaGeneralAgent.export(row.id)
                                  const messages = exported.entries
                                    .filter(
                                      (entry) =>
                                        entry.role === 'user' || entry.role === 'assistant',
                                    )
                                    .map((entry) => ({
                                      role: entry.role as 'user' | 'assistant',
                                      text: entry.text,
                                    }))
                                  exportConversation(
                                    exported.chat.title,
                                    messages,
                                    format,
                                    format === 'json' ? exported : undefined,
                                  )
                                  return
                                }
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
            {renameId === row.key && (
              <form
                className="nawa-history-inline"
                onSubmit={(event) => {
                  event.preventDefault()
                  void perform(() => actions(row).rename(row.id, title.trim()))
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
            {deleteId === row.key && (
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
                  onClick={() => void perform(() => actions(row).purge(row.id))}
                >
                  {labels.permanent}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      {combined.length < combinedTotal && (
        <button
          type="button"
          className="ws-chat-close"
          disabled={loading || agentLoading}
          onClick={() => setOffset(offset + 50)}
        >
          {s('Load more conversations')}
        </button>
      )}
      <div className="nawa-history-storage">
        <span>
          {s('Saved locally in SQLite ·')} {combinedTotal} {s('conversations')}
        </span>
      </div>
    </div>,
    panelTarget ?? document.body,
  )
}
