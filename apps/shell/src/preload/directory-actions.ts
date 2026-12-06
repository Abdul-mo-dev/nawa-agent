import { FILE_SEARCH_CHANNEL, type FileSearchApi } from '../shared/file-search-api'
import { contextBridge, ipcRenderer } from 'electron'
import { DIRECTORY_ACTION_CHANNEL } from '../shared/directory-actions-api'
import { createDirectoryActionsClient } from '../shared/directory-actions-client'
export function installDirectoryActionsApi(): void {
  const invoke = (action: string, ...args: unknown[]) => ipcRenderer.invoke(DIRECTORY_ACTION_CHANNEL, action, ...args)
  const api = createDirectoryActionsClient(invoke)
  contextBridge.exposeInMainWorld('nawaDirectory', api)
  const search = (action: string, ...args: unknown[]) => ipcRenderer.invoke(FILE_SEARCH_CHANNEL, action, ...args)
  const fileSearch: FileSearchApi = {
    indexFolder: folder => search('index', folder), search: (folder, query, rerank) => search('search', folder, query, rerank),
    progress: () => search('progress'), cancel: () => search('cancel'), clear: () => search('clear'),
    settings: () => search('settings'), saveSettings: (endpoint, key) => search('saveSettings', endpoint, key),
  }
  contextBridge.exposeInMainWorld('nawaFileSearch', fileSearch)
}
