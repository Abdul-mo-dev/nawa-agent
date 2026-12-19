import type { BrowserWindow } from 'electron'

import { resetSheetsShuttingDown } from '../../../sheets/src/main/sheets-main'
import type { TabManager } from './tab-manager'

/**
 * Unsaved-changes guard for the shell window: closing the whole window walks
 * dirty tabs through the same save/don't-save/cancel prompt as tab close.
 * Any cancel aborts the close. Docs needs an asynchronous renderer check.
 *
 * Installed separately from index.ts (same helpers as the detached-window
 * guard) so the handler itself stays unit-testable: it takes the window and
 * the tab manager as arguments and therefore needs no Electron to run.
 */
export function installShellCloseGuard(win: BrowserWindow, manager: TabManager): void {
  let closeConfirmed = false
  // a second close event while the save prompts are still open (double ⌘Q, an
  // OS retry) must not re-enter the whole prompt chain
  let closePromptInFlight = false

  win.on('close', (event) => {
    if (event.defaultPrevented) return
    if (closeConfirmed) return
    if (closePromptInFlight) {
      event.preventDefault()
      return
    }
    const candidates = manager.windowCloseCandidates()
    // Nothing to protect, so let this close event through untouched. Cancelling
    // it and re-issuing win.close() would also cancel an in-flight app.quit();
    // on macOS, where window-all-closed does not quit, ⌘Q with a clean
    // document would then close the only window and leave the app running
    // with none.
    if (!candidates.length) return
    event.preventDefault()
    closePromptInFlight = true
    void (async () => {
      try {
        for (const id of candidates) {
          if (!(await manager.confirmTabClose(id))) {
            resetSheetsShuttingDown()
            return
          }
        }
        closeConfirmed = true
        if (!win.isDestroyed()) win.close()
      } catch (err) {
        // a throw aborts the close like a denial: the window stays open, so the
        // quit that may have latched sheets as shutting down is vetoed too
        console.error('[shell] window close prompt failed:', err)
        resetSheetsShuttingDown()
      } finally {
        closePromptInFlight = false
      }
    })()
  })
}
