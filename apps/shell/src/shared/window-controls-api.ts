/** Custom titlebar controls used by the shell and Settings windows on Windows/Linux. */
export type WindowControlAction = 'minimize' | 'toggle-maximize' | 'close' | 'get-state'

export interface WindowControlsState {
  maximized: boolean
  fullscreen: boolean
}

export interface WindowControlsApi {
  minimize(): Promise<void>
  toggleMaximize(): Promise<void>
  close(): Promise<void>
  getState(): Promise<WindowControlsState>
  /** Subscribe to maximize/restore/full-screen changes; returns unsubscribe. */
  onStateChanged(handler: (state: WindowControlsState) => void): () => void
}

export const WINDOW_CONTROLS_CHANNEL = 'nawa:window-controls'
export const WINDOW_CONTROLS_STATE = 'nawa:window-controls:state'

export function normalizeWindowControlsState(value: unknown): WindowControlsState {
  const state = (value ?? {}) as Partial<WindowControlsState>
  return {
    maximized: state.maximized === true,
    fullscreen: state.fullscreen === true,
  }
}

declare global {
  interface Window {
    nawaWindowControls?: WindowControlsApi
  }
}
