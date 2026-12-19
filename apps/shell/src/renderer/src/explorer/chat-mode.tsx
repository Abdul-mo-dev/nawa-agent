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
