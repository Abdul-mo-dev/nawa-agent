import { Fragment, useEffect, useState, type ReactNode } from 'react'
import type { AgentChatSummary } from '../../../shared/general-agent-api'
import { useI18n } from '../locale'
import { Icon, type IconName } from '../explorer/Icons'
import { explorerText } from '../explorer/strings'
import { LAST_LOCATION_KEY } from '../explorer/model'
import { useSidebarText } from '../explorer/sidebar-i18n'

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
  destination,
  collapsed,
  activity,
  onOpen,
  onToggleNavigation,
  onSettings,
  onHelp,
  historyControl,
  onOpenActivity,
}: {
  destination?: ShellDestination
  collapsed: boolean
  activity?: Pick<AgentChatSummary, 'runState'>
  onOpen(destination: ShellDestination): void
  onToggleNavigation(): void
  onSettings(): void
  onHelp(): void
  historyControl?: ReactNode
  onOpenActivity?(): void
}) {
  const { lang, t: homeText } = useI18n()
  const t = explorerText(lang)
  const { s } = useSidebarText()
  const destinations: { id: ShellDestination; icon: IconName; label: string }[] = [
    { id: 'home', icon: 'home', label: t('home') },
    ...(collapsed ? [{ id: 'files' as const, icon: 'folder' as const, label: t('files') }] : []),
    { id: 'search', icon: 'search', label: t('searchDestination') },
  ]
  return (
    <nav
      aria-label={t('navigation')}
      className={'ex-quick-nav' + (collapsed ? ' is-collapsed' : '')}
    >
      {destinations.map(({ id, icon, label }) => {
        const state =
          id === 'files' && activity
            ? activity.runState === 'save-failed'
              ? s('Save needs attention')
              : activity.runState === 'saving'
                ? s('Saving conversation')
                : t(activity.runState === 'waiting' ? 'awaitingReview' : 'taskRunning')
            : ''
        return (
          <Fragment key={id}>
            <div className="ex-nav-destination">
              <button
                type="button"
                data-testid={'shell-destination-' + id}
                className={'ex-nav-item' + (destination === id ? ' is-current' : '')}
                aria-current={destination === id ? 'page' : undefined}
                title={state ? label + ' · ' + state : label}
                aria-label={state ? label + ' · ' + state : label}
                onClick={() => onOpen(id)}
              >
                <Icon name={icon} />
                <span className="ex-nav-label">{label}</span>
              </button>
              {state && (
                <button
                  type="button"
                  className={
                    'ex-run-state' +
                    (activity?.runState === 'waiting' || activity?.runState === 'save-failed'
                      ? ' is-waiting'
                      : '')
                  }
                  aria-label={state}
                  title={state}
                  onClick={onOpenActivity}
                >
                  {state}
                </button>
              )}
            </div>
            {id === 'files' && historyControl}
          </Fragment>
        )
      })}
      {collapsed && (
        <>
          <button
            type="button"
            className="ex-tool ex-nav-toggle"
            aria-pressed={false}
            title={t('navigation')}
            aria-label={t('navigation')}
            onClick={onToggleNavigation}
          >
            <Icon name="pane" />
          </button>
          <button
            type="button"
            className="ex-tool"
            title={t('settings')}
            aria-label={t('settings')}
            onClick={onSettings}
          >
            <Icon name="settings" />
          </button>
          <button
            type="button"
            className="ex-tool"
            title={homeText('navUserGuide')}
            aria-label={homeText('navUserGuide')}
            onClick={onHelp}
          >
            <Icon name="info" />
          </button>
        </>
      )}
    </nav>
  )
}
