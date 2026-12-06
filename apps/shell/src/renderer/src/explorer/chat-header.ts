import { createContext, type ReactNode } from 'react'

/** Chat retains ownership of its actions while the panel supplies their placement. */
export const ChatHeaderTarget = createContext<{
  newChat: HTMLElement
  history: HTMLElement
  options: HTMLElement
  panelActions: (onDone: () => void) => ReactNode
  active?: boolean
  sharedHistory?: 'owner' | 'consumer'
  onOpenSharedHistory?: () => void
  historyRequest?: number
  historyPlacement?: 'below' | 'sidebar'
  onShowChat?: () => void
  onHistoryOpenChange?: (open: boolean) => void
  onPrepareHistory?: () => void
} | null>(null)
