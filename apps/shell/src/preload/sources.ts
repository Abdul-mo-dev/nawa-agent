import { contextBridge, ipcRenderer } from 'electron'
import { SOURCE_CHANNEL, type SourcesApi } from '../shared/source-api'
const api: SourcesApi = {
  locate: (path) => ipcRenderer.invoke(SOURCE_CHANNEL, 'locate', [path]),
  receipts: (path) => ipcRenderer.invoke(SOURCE_CHANNEL, 'receipts', [path]),
  forgetReceipts: (path, confirmed) =>
    ipcRenderer.invoke(SOURCE_CHANNEL, 'forget-receipts', [path], confirmed),
  statuses: (paths, verify = true) => ipcRenderer.invoke(SOURCE_CHANNEL, 'statuses', paths, verify),
  checkEvidence: (sources) => ipcRenderer.invoke(SOURCE_CHANNEL, 'evidence', sources),
}
contextBridge.exposeInMainWorld('nawaSources', api)
