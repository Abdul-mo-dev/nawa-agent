import { useEffect, useState, type KeyboardEvent, type Ref } from 'react'
import type { AgentChatSummary } from '../../../shared/general-agent-api'
import { useI18n } from '../locale'
import { Icon, type IconName } from '../explorer/Icons'
import { explorerText } from '../explorer/strings'
import { useSidebarText } from '../explorer/sidebar-i18n'
import { SHELL_SECTION_PANEL_ID, type ShellPanel, type ShellPanelName } from './shell-panel-state'
export type { ShellPanel, ShellPanelName } from './shell-panel-state'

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
  chatActive,
  historyOpen,
  historyAnchor,
  onTogglePanel,
  onShowChat,
  onToggleHistory,
  onOpenSettings,
  onHelp,
  onOpenActivity,
}: {
  panel: ShellPanel
  activity?: Pick<AgentChatSummary, 'runState'>
  chatActive: boolean
  historyOpen: boolean
  historyAnchor?: Ref<HTMLButtonElement>
  onTogglePanel(panel: ShellPanelName): void
  onShowChat(): void
  onToggleHistory(): void
  onOpenSettings(): void
  onHelp(): void
  onOpenActivity?(): void
}) {
  const { lang, t: homeText } = useI18n()
  const t = explorerText(lang)
  const { s } = useSidebarText()
  const chatLabel = lang === 'ja' ? 'チャット' : s('Chat')
  const historyLabel = lang === 'ja' ? '会話履歴' : s('Conversation history')
  const destinations: { id: ShellPanelName; icon: IconName; label: string }[] = [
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
        className={'ex-rail-button' + (chatActive ? ' is-current' : '')}
        aria-label={chatLabel}
        title={chatLabel}
        aria-pressed={chatActive}
        onClick={onShowChat}
      >
        <Icon name="chat" size={20} />
      </button>
      <div className="ex-rail-sections">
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
            <Icon name="activity" size={20} />
            <span className="ex-rail-status-dot" aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="ex-rail-footer">
        <button
          type="button"
          data-rail-control
          data-testid="shell-destination-settings"
          className="ex-rail-button"
          aria-label={t('settings')}
          title={t('settings')}
          onClick={onOpenSettings}
        >
          <Icon name="settings" size={20} />
        </button>
        <button
          type="button"
          data-rail-control
          data-testid="shell-help"
          className="ex-rail-button"
          title={homeText('navUserGuide')}
          aria-label={homeText('navUserGuide')}
          onClick={onHelp}
        >
          <Icon name="help" size={20} />
        </button>
      </div>
    </nav>
  )
}
