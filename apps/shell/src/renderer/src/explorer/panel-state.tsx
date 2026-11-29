import { createContext, useContext, useEffect } from 'react'
export type PanelActivityArea = 'ai' | 'ragAnalytics' | 'provider'

export interface PanelActivity {
  kind: 'busy' | 'attention' | 'error' | 'unsaved'
  text: string
  dirty?: boolean
}
export const PanelVisibility = createContext(true)
export const PanelActivityContext = createContext<
  (area: PanelActivityArea, source: string, activity: PanelActivity | null) => void
>(() => {})

/** Tab changes and presentation changes do not own the lifetime of a running task. */
export function usePanelActivity(
  tab: PanelActivityArea,
  source: string,
  activity: PanelActivity | null,
) {
  const publish = useContext(PanelActivityContext)
  const kind = activity?.kind,
    text = activity?.text,
    dirty = activity?.dirty
  useEffect(() => {
    publish(tab, source, kind && text ? { kind, text, dirty } : null)
    return () => publish(tab, source, null)
  }, [publish, tab, source, kind, text, dirty])
}

export function mostImportantActivity(
  values: Array<PanelActivity | undefined>,
): PanelActivity | undefined {
  const priority = { attention: 0, error: 1, busy: 2, unsaved: 3 }
  return values
    .filter((value): value is PanelActivity => !!value)
    .sort((a, b) => priority[a.kind] - priority[b.kind])[0]
}
