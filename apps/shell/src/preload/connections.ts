import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  CONNECTIONS_CHANNEL,
  CONNECTIONS_CHANGED,
  type ConnectionsApi,
} from '../shared/connections-api'

const api: ConnectionsApi = {
  get: () => ipcRenderer.invoke(CONNECTIONS_CHANNEL, 'get'),
  configure: (input) => ipcRenderer.invoke(CONNECTIONS_CHANNEL, 'configure', input),
  connect: (input) => ipcRenderer.invoke(CONNECTIONS_CHANNEL, 'connect', input),
  cancel: () => ipcRenderer.invoke(CONNECTIONS_CHANNEL, 'cancel'),
  disconnect: (id) => ipcRenderer.invoke(CONNECTIONS_CHANNEL, 'disconnect', id),
  onChanged(callback) {
    const listener = (_event: IpcRendererEvent) => callback()
    ipcRenderer.on(CONNECTIONS_CHANGED, listener)
    return () => ipcRenderer.removeListener(CONNECTIONS_CHANGED, listener)
  },
}
contextBridge.exposeInMainWorld('nawaConnections', api)
