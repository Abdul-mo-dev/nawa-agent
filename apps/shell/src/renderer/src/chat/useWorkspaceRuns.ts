import { useEffect, useState } from 'react'
import type { WorkspaceRunSummary } from '../../../shared/workspace-run-api'

/** Task discovery belongs to the shell, so leaving a conversation cannot hide its approval. */
export function useWorkspaceRuns() {
  const [runs, setRuns] = useState<WorkspaceRunSummary[]>([])
  const api = window.nawaWorkspaceRuns
  useEffect(() => {
    if (!api?.list) return
    let alive = true,
      refreshing = false,
      again = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      if (refreshing) {
        again = true
        return
      }
      refreshing = true
      try {
        do {
          again = false
          const next = await api.list()
          if (alive) setRuns(next)
        } while (again && alive)
      } catch {
        /* Reconnect on the next change or focus; the conversation exposes detailed errors. */
      } finally {
        refreshing = false
      }
    }
    const schedule = () => {
      timer ??= setTimeout(() => {
        timer = undefined
        void refresh()
      }, 100)
    }
    const unsubscribe = api.onChanged(schedule)
    window.addEventListener('focus', schedule)
    void refresh()
    return () => {
      alive = false
      clearTimeout(timer)
      unsubscribe()
      window.removeEventListener('focus', schedule)
    }
  }, [api])
  return runs
}
