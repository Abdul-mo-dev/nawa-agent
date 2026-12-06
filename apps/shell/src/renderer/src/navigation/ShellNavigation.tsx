import { useEffect, useState, type KeyboardEvent, type Ref } from 'react'
import type { AgentChatSummary } from '../../../shared/general-agent-api'
import { useI18n } from '../locale'
import { Icon, type IconName } from '../explorer/Icons'
import { explorerText } from '../explorer/strings'
import { LAST_LOCATION_KEY } from '../explorer/model'
import { useSidebarText } from '../explorer/sidebar-i18n'
import { generalAgentLabels } from '../general-agent/labels'
import type { ChatMode } from '../explorer/chat-mode'
import { SHELL_SECTION_PANEL_ID, type ShellPanel, type ShellPanelName } from './shell-panel-state'
export type { ShellPanel, ShellPanelName } from './shell-panel-state'

export type ShellDestination = 'home' | 'files' | 'search' | 'agent'
const DESTINATION_KEY = 'nawa.shell.destination.v1'

export function initialDestination(): ShellDestination {
  try {
    const value = localStorage.getItem(DESTINATION_KEY)
    if (value === 'agent') return 'files'
    if (value === 'home' || value === 'search' || value === 'files') return value
    // Before the shell had destinations, Explorer restored the last folder.
    if (JSON.parse(localStorage.getItem(LAST_LOCATION_KEY) || 'null')?.kind === 'folder')
      return 'files'
  } catch {
    /* Preferences are optional. */
  }
  return 'home'
}

export function rememberDestination(value: ShellDestination) {
  try {
    localStorage.setItem(DESTINATION_KEY, value)
  } catch {
    /* Storage is optional. */
  }
}

/** The navigation reads session summaries only. Opening a destination never starts a run. */
export function useAgentSessions(agentOpened: boolean) {
  const [sessions, setSessions] = useState<AgentChatSummary[]>([])
  const api = window.nawaGeneralAgent
  useEffect(() => {
    if (!api || agentOpened) return
    let live = true
    let inFlight = false
    let dirty = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      timer = undefined
      if (inFlight) {
        dirty = true
        return
      }
      inFlight = true
      try {
        const next = await api.list()
        if (live) setSessions(next)
      } catch {
        /* The Agent screen owns connection errors and retry. */
      } finally {
        inFlight = false
        if (live && dirty) {
          dirty = false
          schedule()
        }
      }
    }
    const schedule = () => {
      timer ??= setTimeout(() => void refresh(), 180)
    }
    const off = api.onChanged(schedule)
    void refresh()
    return () => {
      live = false
      clearTimeout(timer)
      off()
    }
  }, [api, agentOpened])
  return [sessions, setSessions] as const
}

export function activeSession(sessions: AgentChatSummary[]) {
  return (
    sessions.find((session) => session.runState === 'waiting') ??
    sessions.find((session) => session.runState === 'save-failed') ??
    sessions.find((session) => session.runState === 'saving') ??
    sessions.find((session) => session.runState === 'running')
  )
}

export function ShellNavigation({
  panel,
  activity,
  chatMode,
  historyOpen,
  historyAnchor,
  onTogglePanel,
  onShowChat,
  onShowAgent,
  onToggleHistory,
  onHelp,
  onOpenActivity,
}: {
  panel: ShellPanel
  activity?: Pick<AgentChatSummary, 'runState'>
  chatMode: ChatMode
  historyOpen: boolean
  historyAnchor?: Ref<HTMLButtonElement>
  onTogglePanel(panel: ShellPanelName): void
  onShowChat(): void
  onShowAgent(): void
  onToggleHistory(): void
  onHelp(): void
  onOpenActivity?(): void
}) {
  const { lang, t: homeText } = useI18n()
  const t = explorerText(lang)
  const { s } = useSidebarText()
  const chatLabels = generalAgentLabels(lang)
  const historyLabel = lang === 'ja' ? '会話履歴' : s('Conversation history')
  const destinations: { id: ShellPanelName; icon: IconName; label: string }[] = [
    { id: 'home', icon: 'home', label: t('home') },
    { id: 'files', icon: 'folder', label: t('files') },
  ]
  const activityLabel = activity
    ? activity.runState === 'save-failed'
      ? s('Save needs attention')
      : activity.runState === 'saving'
        ? s('Saving conversation')
        : t(activity.runState === 'waiting' ? 'awaitingReview' : 'taskRunning')
    : ''
  const focusRail = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    const buttons = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-rail-control]'),
    ].filter((button) => !button.disabled)
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (current < 0 || !buttons.length) return
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    event.preventDefault()
    buttons[next]?.focus()
  }
  const sectionButton = ({ id, icon, label }: (typeof destinations)[number]) => (
    <button
      key={id}
      type="button"
      data-rail-control
      data-testid={'shell-destination-' + id}
      className={'ex-nav-item ex-rail-button' + (panel === id ? ' is-current' : '')}
      aria-expanded={panel === id}
      aria-controls={SHELL_SECTION_PANEL_ID}
      aria-label={label}
      title={label}
      onClick={() => onTogglePanel(id)}
    >
      <Icon name={icon} size={20} />
      <span className="ex-rail-sr-only">{label}</span>
    </button>
  )
  return (
    <nav
      aria-label={t('destinations')}
      className="ex-quick-nav ex-shell-rail nawa-shell-rail"
      data-testid="shell-icon-rail"
      onKeyDown={focusRail}
    >
      <button
        type="button"
        data-rail-control
        data-testid="shell-show-chat"
        className={'ex-rail-button' + (chatMode === 'workspace' ? ' is-current' : '')}
        aria-label={chatLabels.workspace}
        title={chatLabels.workspace}
        aria-pressed={chatMode === 'workspace'}
        onClick={onShowChat}
      >
        <Icon name="files" size={20} />
      </button>
      <div className="ex-rail-sections">
        <button
          type="button"
          data-rail-control
          data-testid="shell-destination-agent"
          className={'ex-rail-button' + (chatMode === 'agent' ? ' is-current' : '')}
          aria-label={t('agentChat')}
          title={t('agentChat')}
          aria-pressed={chatMode === 'agent'}
          onClick={onShowAgent}
        >
          <Icon name="sparkles" size={20} />
        </button>
        {destinations.map(sectionButton)}
        <button
          ref={historyAnchor}
          type="button"
          data-rail-control
          data-testid="shell-destination-history"
          className={'ex-rail-button' + (historyOpen ? ' is-current' : '')}
          aria-label={historyLabel}
          title={historyLabel}
          aria-haspopup="dialog"
          aria-expanded={historyOpen}
          onClick={onToggleHistory}
        >
          <Icon name="recent" size={20} />
        </button>
        {activityLabel && onOpenActivity && (
          <button
            type="button"
            data-rail-control
            data-testid="shell-activity"
            className={
              'ex-rail-button ex-rail-activity' +
              (activity?.runState === 'waiting' || activity?.runState === 'save-failed'
                ? ' is-waiting'
                : '')
            }
            aria-label={activityLabel}
            title={activityLabel}
            onClick={onOpenActivity}
          >
            <Icon name="sparkles" size={20} />
            <span className="ex-rail-status-dot" aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="ex-rail-footer">
        {sectionButton({ id: 'settings', icon: 'settings', label: t('settings') })}
        <button
          type="button"
          data-rail-control
          data-testid="shell-help"
          className="ex-rail-button"
          title={homeText('navUserGuide')}
          aria-label={homeText('navUserGuide')}
          onClick={onHelp}
        >
          <Icon name="info" size={20} />
        </button>
      </div>
    </nav>
  )
}
