import { createContext, useContext } from 'react'
import { useI18n } from '../locale'
import { generalAgentLabels } from '../general-agent/labels'

export type ChatMode = 'workspace' | 'agent'
const CHAT_MODE_KEY = 'nawa.shell.chat-mode.v1'

export function initialChatMode(): ChatMode {
  if (!window.nawaGeneralAgent) return 'workspace'
  try {
    const mode = localStorage.getItem(CHAT_MODE_KEY)
    if (mode === 'workspace' || mode === 'agent') return mode
    // Preserve the selected mode when upgrading from the separate Agent screen.
    if (localStorage.getItem('nawa.shell.destination.v1') === 'agent') return 'agent'
  } catch {
    /* Preferences are optional. */
  }
  return 'workspace'
}

export function rememberChatMode(mode: ChatMode) {
  try {
    localStorage.setItem(CHAT_MODE_KEY, mode)
  } catch {
    /* Preferences are optional. */
  }
}

export const ChatModeContext = createContext<{
  mode: ChatMode
  onChange(mode: ChatMode): void
} | null>(null)

/** Both runtimes put the same mode control inside their composer. */
export function ChatModeSelector() {
  const context = useContext(ChatModeContext)
  const { lang } = useI18n()
  const labels = generalAgentLabels(lang)
  if (!context || !window.nawaGeneralAgent) return null
  return (
    <select
      className="nawa-chat-mode"
      aria-label={labels.mode}
      value={context.mode}
      onChange={(event) => context.onChange(event.currentTarget.value as ChatMode)}
    >
      <option value="workspace">{labels.workspace}</option>
      <option value="agent">{labels.agent}</option>
    </select>
  )
}
