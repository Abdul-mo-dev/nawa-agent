import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type RefObject,
  type SetStateAction,
} from 'react'
import {
  DEFAULT_AI_PANEL_PREFS,
  aiPanelZoom,
  aiPanelPhysicalSide,
  normalizeAiPanelPrefs,
  sameAiPanelPrefs,
  type AiPanelPrefs,
} from './ai-panel-prefs'

let current: AiPanelPrefs = DEFAULT_AI_PANEL_PREFS
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Renderer-side entry for the shell's AI panel preferences: mirrors the font
 * size onto `<html data-ai-font-size>` plus `--ai-font-zoom` (see
 * ai-panel-prefs.css) and feeds `useAiPanelPrefs()` consumers such as the
 * composer's spellcheck flag.
 */
export function applyAiPanelPrefs(raw: unknown): void {
  const next = normalizeAiPanelPrefs(raw)
  const changed = !sameAiPanelPrefs(next, current)
  current = next
  const html = document.documentElement
  html.dataset.aiPanelSide = next.side
  if (next.fontSize === 'default') {
    delete html.dataset.aiFontSize
    html.style.removeProperty('--ai-font-zoom')
  } else {
    html.dataset.aiFontSize = next.fontSize
    html.style.setProperty('--ai-font-zoom', String(aiPanelZoom(next)))
  }
  if (changed) for (const listener of listeners) listener()
}

/** Panels meet the window edge on either side; each app retains its own width limits. */
export function aiPanelWidthAtPointer(clientX: number): number {
  return aiPanelPhysicalSide(current.side, document.documentElement.dir) === 'right'
    ? window.innerWidth - clientX
    : clientX
}

/**
 * Initial open state of an app's AI panel: the app's remembered last state,
 * unless the user turned off "open the AI panel in new documents". Call after
 * the shell prefs have been applied (the apps await them before first render).
 */
export function aiPanelInitiallyOpen(storageKey: string): boolean {
  if (!current.openInNewDocs) return false
  return localStorage.getItem(storageKey) !== '0'
}

/** Persist the panel state for `aiPanelInitiallyOpen`; a no-op while the setting is off so the memory survives */
export function rememberAiPanelOpen(storageKey: string, open: boolean): void {
  if (!current.openInNewDocs) return
  localStorage.setItem(storageKey, open ? '1' : '0')
}

export function useAiPanelPrefs(): AiPanelPrefs {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => DEFAULT_AI_PANEL_PREFS,
  )
}

// An editor can be much narrower than the window when Files is open. Yield
// space to the document without persisting the temporary rail as a preference.
const compactChatWidth = 640
export function useEditorChatOpen(storageKey: string, hostRef?: RefObject<HTMLElement | null>) {
  const [state, setState] = useState(() => {
    const preferred = aiPanelInitiallyOpen(storageKey)
    const compact = window.innerWidth < compactChatWidth
    return { preferred, compact, open: preferred && !compact }
  })
  useLayoutEffect(() => {
    const host = hostRef?.current
    const resize = () => {
      const compact = (host?.clientWidth ?? window.innerWidth) < compactChatWidth
      setState((current) =>
        current.compact === compact
          ? current
          : {
              ...current,
              compact,
              open: current.preferred && !compact,
            },
      )
    }
    resize()
    // Previews live within the shell. Resizing Files changes the preview's
    // width without dispatching a window resize event.
    if (host && typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(resize)
      observer.observe(host)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [hostRef])
  useEffect(() => {
    rememberAiPanelOpen(storageKey, state.preferred)
  }, [storageKey, state.preferred])
  const setOpen = useCallback((action: SetStateAction<boolean>) => {
    setState((current) => {
      const open = typeof action === 'function' ? action(current.open) : action
      return { ...current, open, preferred: open }
    })
  }, [])
  return [state.open, setOpen] as const
}
