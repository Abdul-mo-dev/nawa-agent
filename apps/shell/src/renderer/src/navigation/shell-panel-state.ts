/** A section is always adjacent to the chat; it never selects a different main layout. */
export type ShellPanel = 'home' | 'files' | 'settings' | null
export type ShellPanelName = Exclude<ShellPanel, null>

export const SHELL_SECTION_PANEL_ID = 'shell-section-panel'
export const SHELL_PANEL_KEY = 'nawa.shell.panel.v1'

const panels: readonly ShellPanelName[] = ['home', 'files', 'settings']

export function initialShellPanel(): ShellPanel {
  try {
    const saved = localStorage.getItem(SHELL_PANEL_KEY)
    if (saved !== null)
      return panels.includes(saved as ShellPanelName) ? (saved as ShellPanelName) : null
    // Retired Search and History sections reopen on chat; Files keeps its location.
    const legacy = localStorage.getItem('nawa.shell.destination.v1')
    return legacy === 'files' ? legacy : null
  } catch {
    return null
  }
}

export function rememberShellPanel(panel: ShellPanel) {
  try {
    // Keep an explicit closed value, so a legacy preference cannot reopen a panel.
    localStorage.setItem(SHELL_PANEL_KEY, panel ?? '')
  } catch {
    /* The layout remains usable when browser storage is unavailable. */
  }
}

export function toggleShellPanel(current: ShellPanel, requested: ShellPanelName): ShellPanel {
  return current === requested ? null : requested
}
