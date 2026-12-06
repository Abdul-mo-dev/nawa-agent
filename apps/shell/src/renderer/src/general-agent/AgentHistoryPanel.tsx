import { useMemo, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { CHAT_LABELS } from '@nawa/ui'
import type { AgentChatSummary } from '../../../shared/general-agent-api'
import { Icon } from '../explorer/Icons'
import { useSidebarText } from '../explorer/sidebar-i18n'
import { useHistoryPopup, type HistoryPlacement } from '../history/history-popup'
import { historyRunStatusLabel } from '../history/run-status'
import { useI18n } from '../locale'
import { generalAgentLabels } from './labels'
import '../history/history.css'

export function AgentHistoryPanel({
  sessions,
  currentId,
  anchorRef,
  placement = 'sidebar',
  panelTarget,
  onOpen,
  onClose,
  onNew,
}: {
  sessions: AgentChatSummary[]
  currentId: string | null
  anchorRef: RefObject<HTMLElement | null>
  placement?: HistoryPlacement
  panelTarget?: HTMLElement | null
  onOpen: (id: string) => void
  onClose: () => void
  onNew?: () => void
}) {
  const { lang } = useI18n()
  const { s } = useSidebarText()
  const labels = CHAT_LABELS[lang]
  const agent = generalAgentLabels(lang)
  const [query, setQuery] = useState('')
  const { panelRef, position } = useHistoryPopup({
    anchorRef,
    placement,
    rtl: lang === 'ar',
    onClose,
    enabled: !panelTarget,
  })
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return needle
      ? sessions.filter((item) => `${item.title}\n${item.cwd}`.toLocaleLowerCase().includes(needle))
      : sessions
  }, [query, sessions])
  if (!position && !panelTarget) return null
  return createPortal(
    <div
      ref={panelRef}
      className={
        'nawa-history-panel nawa-agent-history-panel' + (panelTarget ? ' is-embedded' : '')
      }
      role={panelTarget ? 'region' : 'dialog'}
      aria-label={agent.history}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      style={
        panelTarget
          ? undefined
          : { position: 'fixed', boxSizing: 'border-box', ...position, zIndex: 1000 }
      }
    >
      {!panelTarget && (
        <div className="nawa-history-heading">
          <strong>{agent.history}</strong>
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
          onChange={(event) => setQuery(event.target.value)}
        />
        {onNew && (
          <button
            type="button"
            className="ws-chat-close"
            onClick={() => {
              onNew()
              onClose()
            }}
          >
            {agent.newChat}
          </button>
        )}
      </div>
      <div className="nawa-history-rows">
        {!filtered.length && <p>{labels.empty}</p>}
        {filtered.map((session) => (
          <div
            key={session.id}
            className={`nawa-history-row${session.id === currentId ? ' is-active' : ''}`}
          >
            <button
              type="button"
              className="nawa-history-open"
              data-conversation-id={session.id}
              aria-current={session.id === currentId ? 'true' : undefined}
              onClick={() => {
                onOpen(session.id)
                onClose()
              }}
            >
              <strong dir="auto">{session.title}</strong>
              <span>{new Date(session.updatedAt).toLocaleString()}</span>
              <span title={session.cwd}>
                <bdi>{session.cwd}</bdi>
              </span>
              {session.runState && <span>{s(historyRunStatusLabel(session.runState)!)}</span>}
            </button>
          </div>
        ))}
      </div>
    </div>,
    panelTarget ?? document.body,
  )
}
