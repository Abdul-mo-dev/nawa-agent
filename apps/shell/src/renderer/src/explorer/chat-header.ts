import { createContext, type ReactNode, type RefObject } from 'react'

/** Chat retains ownership of its actions while the panel supplies their placement. */
export const ChatHeaderTarget = createContext<{
  title?: HTMLElement | null
  versions?: HTMLElement | null
  controls: HTMLElement
  newChat: HTMLElement
  history: HTMLElement
  options: HTMLElement
  panelActions: (onDone: () => void) => ReactNode
  active?: boolean
  sharedHistory?: 'owner' | 'consumer'
  onOpenSharedHistory?: () => void
  historyRequest?: number
  /** The shell owns the history trigger; standalone editor popups remain optional. */
  historyPanel?: HTMLElement | null
  historyAnchor?: RefObject<HTMLElement | null>
  historyOpen?: boolean
  historyPlacement?: 'below' | 'sidebar'
  onShowChat?: () => void
  onHistoryOpenChange?: (open: boolean) => void
  onPrepareHistory?: () => void
} | null>(null)
