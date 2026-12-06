import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  GENERAL_AGENT_CHANGED,
  GENERAL_AGENT_CHANNEL,
  type GeneralAgentApi,
} from '../shared/general-agent-api'

const invoke = (action: string, ...args: unknown[]) =>
  ipcRenderer.invoke(GENERAL_AGENT_CHANNEL, action, ...args)

const api: GeneralAgentApi = {
  showMcpConfig: () => invoke('showMcpConfig'),
  checkMcpConfig: () => invoke('checkMcpConfig'),
  list: () => invoke('list'),
  query: (input) => invoke('query', input),
  listFolders: (input) => invoke('listFolders', input),
  rename: (id, title) => invoke('rename', id, title),
  archive: (id, archived) => invoke('archive', id, archived),
  delete: (id) => invoke('delete', id),
  restore: (id) => invoke('restore', id),
  purge: (id) => invoke('purge', id),
  export: (id) => invoke('export', id),
  create: () => invoke('create'),
  get: (id) => invoke('get', id),
  getHistory: (id, before) => invoke('getHistory', id, before),
  getToolDetails: (id, entryId) => invoke('getToolDetails', id, entryId),
  pickFolder: (id) => invoke('pickFolder', id),
  setWorkspaceFolder: (id, folder) => invoke('setWorkspaceFolder', id, folder),
  send: (id, prompt, modelId, resources, options) =>
    options !== undefined
      ? invoke('send', id, prompt, modelId, resources, options)
      : resources === undefined
        ? invoke('send', id, prompt, modelId)
        : invoke('send', id, prompt, modelId, resources),
  stop: (id) => invoke('stop', id),
  retrySave: (id) => invoke('retrySave', id),
  decide: (id, approvalId, allow) => invoke('decide', id, approvalId, allow),
  onChanged(callback) {
    const listener = (_event: IpcRendererEvent, id: string) => callback(id)
    ipcRenderer.on(GENERAL_AGENT_CHANGED, listener)
    return () => {
      ipcRenderer.removeListener(GENERAL_AGENT_CHANGED, listener)
    }
  },
}
contextBridge.exposeInMainWorld('nawaGeneralAgent', api)
