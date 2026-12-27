import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  GENERAL_AGENT_CHANGED,
  GENERAL_AGENT_CHANNEL,
  type GeneralAgentApi,
} from '../shared/general-agent-api'

const invoke = (action: string, ...args: unknown[]) =>
  ipcRenderer.invoke(GENERAL_AGENT_CHANNEL, action, ...args)

const api: GeneralAgentApi = {
  startFileTest: (caps) => invoke('startFileTest', caps),
  approveFileTest: (id, call) => invoke('approveFileTest', id, call),
  closeFileTest: (id) => invoke('closeFileTest', id),
  specialists: () => invoke('specialists'),
  saveSpecialist: (draft, id) => invoke('saveSpecialist', draft, id),
  deleteSpecialist: (id) => invoke('deleteSpecialist', id),
  startSpecialist: (id) => invoke('startSpecialist', id),
  schedules: () => invoke('schedules'),
  saveSchedule: (input) => invoke('saveSchedule', input),
  setScheduleEnabled: (id, enabled) => invoke('setScheduleEnabled', id, enabled),
  deleteSchedule: (id) => invoke('deleteSchedule', id),
  runSchedule: (id) => invoke('runSchedule', id),
  pickComputerApp: () => invoke('pickComputerApp'),
  computerStatus: () => invoke('computerStatus'),
  mcpInventory: () => invoke('mcpInventory'),
  manageMcp: (input) => invoke('manageMcp', input),
  showMcpConfig: () => invoke('showMcpConfig'),
  checkMcpConfig: () => invoke('checkMcpConfig'),
  registerMcpServer: (input) => invoke('registerMcpServer', input),
  localMcpServers: () => invoke('localMcpServers'),
  launchMcpServer: (name) => invoke('launchMcpServer', name),
  stopMcpServer: (name) => invoke('stopMcpServer', name),
  setMcpAutoLaunch: (name, enabled) => invoke('setMcpAutoLaunch', name, enabled),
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
  decide: (id, approvalId, allow, repeat, reviewed) =>
    reviewed
      ? invoke('decide', id, approvalId, allow, false, reviewed)
      : repeat
        ? invoke('decide', id, approvalId, allow, repeat)
        : invoke('decide', id, approvalId, allow),
  tasks: () => invoke('tasks'),
  recovery: (id, turnId) => invoke('recovery', id, turnId),
  stopCommand: (id, jobId) => invoke('stopCommand', id, jobId),
  onChanged(callback) {
    const listener = (_event: IpcRendererEvent, id: string) => callback(id)
    ipcRenderer.on(GENERAL_AGENT_CHANGED, listener)
    return () => {
      ipcRenderer.removeListener(GENERAL_AGENT_CHANGED, listener)
    }
  },
}
contextBridge.exposeInMainWorld('nawaGeneralAgent', api)
