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
  create: () => invoke('create'),
  get: (id) => invoke('get', id),
  getHistory: (id, before) => invoke('getHistory', id, before),
  getToolDetails: (id, entryId) => invoke('getToolDetails', id, entryId),
  pickFolder: (id) => invoke('pickFolder', id),
  send: (id, prompt, modelId) => invoke('send', id, prompt, modelId),
  stop: (id) => invoke('stop', id),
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
