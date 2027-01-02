import { useState } from 'react'
import { isReasoningSelection, type AiReasoningSelection } from '@nawa/ai-provider/browser'

/** Both conversation views remount on a new record. Keep this preference scoped to its model. */
export function useConversationReasoning(id: string, modelId: string) {
  const key = 'nawa.chat-effort.v1:' + id
  const [choice, setChoice] = useState<{ modelId: string; level: AiReasoningSelection } | null>(
    () => {
      try {
        const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
        if (saved?.modelId === modelId && isReasoningSelection(saved.level)) return saved
      } catch {
        /* Preferences are optional. */
      }
      return null
    },
  )
  const choose = (modelId: string, level: AiReasoningSelection) => {
    const next = { modelId, level }
    setChoice(next)
    try {
      if (level === 'default') localStorage.removeItem(key)
      else localStorage.setItem(key, JSON.stringify(next))
    } catch {
      /* Keep the in-memory choice. */
    }
  }
  return [choice?.modelId === modelId ? choice.level : 'default', choose] as const
}
