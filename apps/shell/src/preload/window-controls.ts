import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  WINDOW_CONTROLS_CHANNEL,
  WINDOW_CONTROLS_STATE,
  normalizeWindowControlsState,
  type WindowControlAction,
  type WindowControlsApi,
} from '../shared/window-controls-api'

const invoke = (action: WindowControlAction, value?: unknown) =>
  ipcRenderer.invoke(WINDOW_CONTROLS_CHANNEL, action, value)

const api: WindowControlsApi = {
  async minimize() {
    await invoke('minimize')
  },
  async toggleMaximize() {
    await invoke('toggle-maximize')
  },
  async close() {
    await invoke('close')
  },
  async getState() {
    return normalizeWindowControlsState(await invoke('get-state'))
  },
  onStateChanged(handler) {
    const listener = (_event: IpcRendererEvent, state: unknown) => {
      handler(normalizeWindowControlsState(state))
    }
    ipcRenderer.on(WINDOW_CONTROLS_STATE, listener)
    return () => ipcRenderer.removeListener(WINDOW_CONTROLS_STATE, listener)
  },
}

contextBridge.exposeInMainWorld('nawaWindowControls', api)
