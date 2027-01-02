import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  WINDOW_CONTROLS_CHANNEL,
  WINDOW_CONTROLS_STATE,
  type WindowControlAction,
  type WindowControlsState,
} from '../shared/window-controls-api'

/** Windows/Linux use renderer-drawn controls so they can follow the UI reading direction. */
export function usesCustomWindowControls(): boolean {
  return process.platform !== 'darwin'
}

const owned = new Set<BrowserWindow>()
let registered = false

function stateFor(win: BrowserWindow): WindowControlsState {
  return {
    maximized: win.isMaximized(),
    fullscreen: win.isFullScreen(),
  }
}

/**
 * Let a shell-owned window answer the custom titlebar control bridge.
 * Returns a cleanup function; the window's `closed` event also tears down listeners.
 */
export function attachWindowControls(win: BrowserWindow): () => void {
  if (!usesCustomWindowControls()) return () => {}
  owned.add(win)
  const publish = () => {
    if (!win.isDestroyed()) win.webContents.send(WINDOW_CONTROLS_STATE, stateFor(win))
  }
  win.on('maximize', publish)
  win.on('unmaximize', publish)
  win.on('enter-full-screen', publish)
  win.on('leave-full-screen', publish)
  const detach = () => {
    owned.delete(win)
    win.off('maximize', publish)
    win.off('unmaximize', publish)
    win.off('enter-full-screen', publish)
    win.off('leave-full-screen', publish)
  }
  win.once('closed', detach)
  return detach
}

export function registerWindowControlsIpc(): void {
  if (registered) return
  registered = true
  ipcMain.handle(WINDOW_CONTROLS_CHANNEL, (event: IpcMainInvokeEvent, action: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (
      !win ||
      win.isDestroyed() ||
      !owned.has(win) ||
      !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame
    ) {
      throw new Error('Window controls are unavailable for this window.')
    }
    switch (action as WindowControlAction) {
      case 'minimize':
        win.minimize()
        return
      case 'toggle-maximize':
        if (win.isMaximized()) win.unmaximize()
        else win.maximize()
        return
      case 'close':
        win.close()
        return
      case 'get-state':
        return stateFor(win)
      default:
        throw new Error('Unknown window control action.')
    }
  })
}
