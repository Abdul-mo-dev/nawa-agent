import { useChatPins } from '@nawa/ui'
import { chatError, chatLabel } from '@nawa/ui/chat-feedback'
// Modified for Nawa: product branding and upgrade compatibility.
import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { AnchoredMenu, CHAT_LABELS, exportConversation } from '@nawa/ui'
import { explorerText } from '../explorer/strings'
import { Icon } from '../explorer/Icons'
import { useI18n } from '../locale'
import type { ConversationSummary } from '../../../shared/conversation-api'
import type { AgentChatSummary, AgentHistoryScope } from '../../../shared/general-agent-api'
import { generalAgentLabels } from '../general-agent/labels'
import { useSidebarText } from '../explorer/sidebar-i18n'
import { useHistoryPopup, type HistoryPlacement } from './history-popup'
import { resourcePathKey } from '../../../shared/resource-selection'
import { useWorkspaceRuns } from '../chat/useWorkspaceRuns'
import { historyPrefix, mergeHistoryPrefix, type UnifiedHistoryRow } from './history-query'
import { HistoryEntryButton } from './HistoryEntryButton'
import { HistoryFilters, type HistoryFilterGroup } from './HistoryFilters'
import { historyLabels } from '../i18n/strings-history'

export type ConversationScope = 'all' | 'workspace' | AgentHistoryScope

function belongsToAgent(row: AgentChatSummary, agent: AgentHistoryScope) {
  if (agent.kind === 'computer') return row.builtinRole === 'computer'
  if (row.builtinRole) return false
  if (agent.kind === 'general') return !row.specialistName
  return agent.id
    ? row.specialistId === agent.id
    : !row.specialistId && row.specialistName === agent.name
}

export function HistoryPanel({
  scope,
  historyTitle,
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
  scope?: ConversationScope | undefined
  historyTitle?: string | undefined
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
  const nav = explorerText(lang)
  const { pins, togglePin } = useChatPins()
  const filterLabels = historyLabels(lang)
  const [view, setView] = useState<'active' | 'archived' | 'trash'>('active')
  const [refresh, setRefresh] = useState(0)
  const [deletedId, setDeletedId] = useState<{ id: string; mode: 'workspace' | 'agent' } | null>(
    recentlyDeletedId ? { id: recentlyDeletedId, mode: 'workspace' } : null,
  )
  const [searchOpen, setSearchOpen] = useState(false)
  const searchId = useId()
  const [query, setQuery] = useState('')
  const [folderFilter, setFolderFilter] = useState(
    scope === 'workspace' && folder
      ? folder
      : scope || onOpenAgent
        ? '__all__'
        : (folder ?? '__workspace__'),
  )
  const [agentRows, setAgentRows] = useState<AgentChatSummary[]>([])
  const [agentError, setAgentError] = useState<string | null>(null)
  const [agentLoading, setAgentLoading] = useState(false)
  const [agentRetry, setAgentRetry] = useState(0)
  const [agentTotal, setAgentTotal] = useState(0)
  const workspaceRuns = useWorkspaceRuns()
  const [selectedMode, setModeFilter] = useState<'all' | 'workspace' | 'agent'>('all')
  const agentScope = typeof scope === 'object' ? scope : undefined
  const modeFilter = agentScope ? 'agent' : scope === 'workspace' ? 'workspace' : selectedMode
  const agentLabels = generalAgentLabels(lang)
  const includeAgent = scope !== 'workspace' && !!onOpenAgent && !!window.nawaGeneralAgent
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
        !agentScope && window.nawaHistory?.listFolders
          ? window.nawaHistory.listFolders({
              view,
              ...(scope === 'workspace' && { workspaceOnly: true }),
            })
          : Promise.resolve([]),
        includeAgent && window.nawaGeneralAgent.listFolders
          ? window.nawaGeneralAgent.listFolders({ view, agent: agentScope })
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
      if (!agentScope && folder && !unique.has(folder))
        unique.set(folder, {
          id: folder,
          path: folder,
          name: folder.split(/[\\/]/).at(-1) || folder,
        })
      if (!agentScope && !folder && !unique.has('__workspace__'))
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
  }, [
    folder,
    folderFilter,
    folderFilterEnabled,
    version,
    refresh,
    view,
    agentRetry,
    includeAgent,
    agentScope,
    scope,
  ])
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
            (pageOffset) =>
              window.nawaHistory.list({
                ...input,
                ...(scope === 'workspace' && { workspaceOnly: true }),
                offset: pageOffset,
              }),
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
                return window.nawaGeneralAgent.query({
                  ...input,
                  agent: agentScope,
                  offset: pageOffset,
                  limit: 50,
                })
              // Compatibility with older embedded hosts; production uses the paginated query API.
              const records = (await window.nawaGeneralAgent.list()).filter(
                (row) =>
                  view === 'active' &&
                  (!agentScope || belongsToAgent(row, agentScope)) &&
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
  }, [
    folderFilter,
    query,
    offset,
    version,
    view,
    refresh,
    agentRetry,
    includeAgent,
    modeFilter,
    agentScope,
    scope,
  ])
  const combined = mergeHistoryPrefix(
    modeFilter === 'agent' ? [] : rows,
    modeFilter === 'workspace' ? [] : agentRows,
    offset + 50,
  )
  if (view === 'active' && pins.size)
    combined.sort((a, b) => Number(pins.has(b.key)) - Number(pins.has(a.key)))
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
  if (includeAgent && !agentScope)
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
    Number(includeAgent && !agentScope && modeFilter !== 'all') +
    Number(view !== 'active') +
    Number(folderFilterEnabled && folderFilter !== '__all__')
  if (!position && !panelTarget) return null
  const filters = (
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
  )
  return createPortal(
    <div
      ref={panelRef}
      className={'nawa-history-panel' + (panelTarget ? ' is-embedded' : '')}
      role={panelTarget ? 'region' : 'dialog'}
      aria-label={historyTitle ?? s('Conversation history')}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      style={
        panelTarget
          ? undefined
          : { position: 'fixed', boxSizing: 'border-box', ...position, zIndex: 1000 }
      }
    >
      {!panelTarget && (
        <div className="nawa-history-heading">
          <strong>{historyTitle ?? s('Conversation history')}</strong>
          <div className="nawa-history-tools">
            <button
              type="button"
              className="nawa-history-icon nawa-history-search-toggle"
              aria-label={labels.search}
              title={labels.search}
              aria-expanded={searchOpen}
              aria-controls={searchOpen ? searchId : undefined}
              onClick={() => {
                if (searchOpen && query) {
                  setQuery('')
                  resetFilterPage()
                }
                setSearchOpen(!searchOpen)
              }}
            >
              <Icon name="search" size={17} />
            </button>
            {filters}
          </div>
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
      {(searchOpen || panelTarget) && (
        <div className="nawa-history-filters">
          <input
            id={searchId}
            autoFocus={searchOpen}
            type="search"
            aria-label={labels.search}
            placeholder={labels.search}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              resetFilterPage()
            }}
          />
          {panelTarget && filters}
        </div>
      )}
      {error && (
        <p role="alert">
          {agentLabels.workspace}: {chatError(lang, error, 'history')}{' '}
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
          {agentLabels.agent}: {chatError(lang, agentError, 'history')}{' '}
          <button
            type="button"
            className="ws-chat-close"
            onClick={() => setAgentRetry((value) => value + 1)}
          >
            {s('Retry')}
          </button>
        </p>
      )}
      {actionError && <p role="alert">{chatError(lang, actionError)}</p>}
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
          <p role="status">
            {s(query.trim() ? 'No matching conversations.' : 'No saved conversations here yet.')}
          </p>
        )}
        {combined.map((row) => {
          const active =
            row.mode === 'workspace'
              ? workspaceActive && row.id === currentId
              : !workspaceActive && row.id === currentAgentId
          return (
            <div className={`nawa-history-row${active ? ' is-active' : ''}`} key={row.key}>
              {view === 'active' && pins.has(row.key) && (
                <small className="nawa-pinned">
                  <Icon name="star" size={12} /> {nav('pinned')}
                </small>
              )}
              <div className="nawa-history-row-heading">
                <HistoryEntryButton
                  id={row.id}
                  title={row.title}
                  updatedAt={row.updatedAt}
                  folder={row.folder}
                  mode={row.mode}
                  showMode={scope === 'all'}
                  sourceLabel={row.chatKind === 'file' ? nav('file') : row.specialistName}
                  active={active}
                  disabled={pending || view === 'trash'}
                  status={
                    row.mode === 'agent'
                      ? row.runState
                      : workspaceRuns.find((run) => run.id === row.id)?.status
                  }
                  onOpen={() =>
                    void perform(async () => {
                      if (row.mode === 'agent') onOpenAgent?.(row.id)
                      else await onOpen(row.id)
                    })
                  }
                />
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
                          {view === 'active' && (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={pending}
                              onClick={() => {
                                togglePin(row.key)
                                setActionsOpenId(null)
                              }}
                            >
                              <Icon name="star" size={15} />
                              {nav(pins.has(row.key) ? 'unpin' : 'pin')}
                            </button>
                          )}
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
                          {(['md', 'json', 'archive'] as const).map((format) => (
                            <button
                              key={format}
                              type="button"
                              role="menuitem"
                              disabled={pending}
                              onClick={() => (
                                setActionsOpenId(null),
                                void perform(async () => {
                                  if (
                                    format === 'archive' &&
                                    !window.confirm(chatLabel(lang, 'confirm'))
                                  )
                                    return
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
                                      format === 'archive' ? exported : undefined,
                                    )
                                    return
                                  }
                                  const record = await window.nawaHistory.get(row.id)
                                  exportConversation(
                                    record.title,
                                    record.messages,
                                    format,
                                    format === 'archive'
                                      ? await window.nawaHistory.export(row.id)
                                      : undefined,
                                  )
                                })
                              )}
                            >
                              <Icon name={format === 'md' ? 'download' : 'code'} size={15} />
                              {format === 'md'
                                ? labels.export
                                : format === 'archive'
                                  ? chatLabel(lang, 'archive')
                                  : labels.exportJson}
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
                    aria-label={labels.title}
                    value={title}
                    maxLength={200}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                  <button
                    type="submit"
                    className="ws-chat-send"
                    disabled={pending || !title.trim()}
                  >
                    {labels.saveTitle}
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
          )
        })}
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
          {s('Saved locally')} · {s('Conversations')} ({combinedTotal})
        </span>
      </div>
    </div>,
    panelTarget ?? document.body,
  )
}
