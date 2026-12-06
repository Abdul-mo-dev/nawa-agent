import { useEffect, useState } from 'react'
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  normalizeAppearancePreferences,
  type AppearancePreferences,
} from './appearance-preferences'
import { PatternArtwork } from './PatternArtwork'
import './chat-pattern.css'

type AppearanceBridge = {
  get(): Promise<unknown>
  onChanged(listener: (preferences: unknown) => void): () => void
}

/** File chats read the shell's saved choice; this bridge cannot change settings. */
function useChatAppearance() {
  const [preferences, setPreferences] = useState<AppearancePreferences>(
    DEFAULT_APPEARANCE_PREFERENCES,
  )
  useEffect(() => {
    const bridge = (window as Window & { nawaAppearance?: AppearanceBridge }).nawaAppearance
    if (!bridge) return
    let live = true
    let revision = 0
    const refresh = () => {
      const current = ++revision
      void bridge
        .get()
        .then((value) => {
          if (live && current === revision) setPreferences(normalizeAppearancePreferences(value))
        })
        .catch(() => {
          // Standalone editors can run without the shell's appearance service.
        })
    }
    const unsubscribe = bridge.onChanged((value) => {
      revision++
      if (live) setPreferences(normalizeAppearancePreferences(value))
    })
    refresh()
    // A prewarmed editor may become a registered tab only after its first render.
    window.addEventListener('focus', refresh)
    return () => {
      live = false
      revision++
      unsubscribe()
      window.removeEventListener('focus', refresh)
    }
  }, [])
  return preferences
}

/** Decoration is limited to unused transcript space, never document or message content. */
export function ChatPattern({ empty }: { empty: boolean }) {
  const preferences = useChatAppearance()
  if (!preferences.chat || preferences.pattern === 'none') return null
  const pattern = (
    <div
      className="nawa-editor-chat-pattern"
      data-pattern={preferences.pattern}
      data-intensity={preferences.intensity}
      data-color={preferences.color}
      data-empty={empty}
      aria-hidden="true"
    >
      <PatternArtwork pattern={preferences.pattern} />
    </div>
  )
  return empty ? (
    pattern
  ) : (
    <div className="nawa-editor-pattern-space" aria-hidden="true">
      {pattern}
    </div>
  )
}
