import { contextBridge, ipcRenderer } from 'electron'
import {
  WORKSPACE_RUN_CHANNEL,
  WORKSPACE_RUN_CHANGED,
  type WorkspaceRunApi,
} from '../shared/workspace-run-api'
const invoke = (action: string, ...args: unknown[]) =>
  ipcRenderer.invoke(WORKSPACE_RUN_CHANNEL, action, ...args)
const api: WorkspaceRunApi = {
  start: (input) => invoke('start', input),
  get: (id, requestId) => invoke('get', id, requestId),
  list: () => invoke('list'),
  stop: (id, token) => invoke('stop', id, token),
  approve: (id, token, key, allow, confirmation) =>
    invoke('approve', id, token, key, allow, confirmation),
  respond: (id, token, reply) => invoke('respond', id, token, reply),
  retrySave: (id, token) => invoke('retrySave', id, token),
  onChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, id: string) => callback(id)
    ipcRenderer.on(WORKSPACE_RUN_CHANGED, listener)
    return () => ipcRenderer.removeListener(WORKSPACE_RUN_CHANGED, listener)
  },
}
contextBridge.exposeInMainWorld('nawaWorkspaceRuns', api)
