import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  SETTINGS_WINDOW_CHANNEL,
  SETTINGS_WINDOW_TARGET,
  SETTINGS_WINDOW_CLOSE,
  type SettingsWindowApi,
  type SettingsTarget,
  type SettingsCloseRequest,
} from '../shared/settings-window-api'

const api: SettingsWindowApi = {
  open: (target) => ipcRenderer.invoke(SETTINGS_WINDOW_CHANNEL, 'open', target),
  getState: () => ipcRenderer.invoke(SETTINGS_WINDOW_CHANNEL, 'get'),
  updateState: (state) => ipcRenderer.invoke(SETTINGS_WINDOW_CHANNEL, 'state', state),
  close: (requestId) => ipcRenderer.invoke(SETTINGS_WINDOW_CHANNEL, 'close', requestId),
  cancelClose: (requestId) =>
    ipcRenderer.invoke(SETTINGS_WINDOW_CHANNEL, 'cancel-close', requestId),
  onTarget(handler) {
    const listener = (_event: IpcRendererEvent, target: SettingsTarget) => handler(target)
    ipcRenderer.on(SETTINGS_WINDOW_TARGET, listener)
    return () => ipcRenderer.removeListener(SETTINGS_WINDOW_TARGET, listener)
  },
  onCloseRequested(handler) {
    const listener = (_event: IpcRendererEvent, request: SettingsCloseRequest) => handler(request)
    ipcRenderer.on(SETTINGS_WINDOW_CLOSE, listener)
    return () => ipcRenderer.removeListener(SETTINGS_WINDOW_CLOSE, listener)
  },
}
contextBridge.exposeInMainWorld('nawaSettingsWindow', api)
