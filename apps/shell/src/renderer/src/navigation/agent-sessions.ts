import { useEffect, useState } from 'react'
import type { AgentChatSummary } from '../../../shared/general-agent-api'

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
