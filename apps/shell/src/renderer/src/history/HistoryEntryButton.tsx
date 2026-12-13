import type { AgentChatSummary } from '../../../shared/general-agent-api'
import { Icon } from '../explorer/Icons'
import { useSidebarText } from '../explorer/sidebar-i18n'
import { generalAgentLabels } from '../general-agent/labels'
import { useI18n } from '../locale'
import { historyRunStatusLabel } from './run-status'

interface HistoryEntryProps {
  id: string
  title: string
  updatedAt: number
  folder?: string | null | undefined
  mode: 'workspace' | 'agent'
  status?: AgentChatSummary['runState']
  active: boolean
  disabled?: boolean
  onOpen: () => void
}

export function HistoryEntryButton({
  id,
  title,
  updatedAt,
  folder,
  mode,
  status,
  active,
  disabled,
  onOpen,
}: HistoryEntryProps) {
  const { lang, dateLocale } = useI18n()
  const { s } = useSidebarText()
  const labels = generalAgentLabels(lang)
  const modeLabel = mode === 'agent' ? labels.agent : labels.workspace
  const time = new Date(updatedAt).toLocaleString(dateLocale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
  const details = [
    folder,
    mode === 'workspace' && s('Open this conversation to recheck its sources.'),
  ]
    .filter(Boolean)
    .join('\n')
  const statusLabel = historyRunStatusLabel(status)
  return (
    <button
      type="button"
      className="nawa-history-open"
      data-conversation-id={id}
      title={[title, time, details].filter(Boolean).join('\n')}
      aria-description={details || undefined}
      aria-current={active ? 'true' : undefined}
      disabled={disabled}
      onClick={onOpen}
    >
      <span className="nawa-history-row-title">
        <strong dir="auto">{title}</strong>
        <span
          className="nawa-history-mode-icon"
          role="img"
          aria-label={modeLabel}
          title={modeLabel}
        >
          <Icon name={mode === 'agent' ? 'sparkles' : 'folder'} size={14} />
        </span>
      </span>
      <span>{time}</span>
      {statusLabel && <span>{s(statusLabel)}</span>}
    </button>
  )
}
