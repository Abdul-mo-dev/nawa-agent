import { contextBridge, ipcRenderer } from 'electron'
import { CHAT_ARTIFACT_CHANNEL, type ChatArtifactsApi } from '../shared/chat-artifacts'

const api: ChatArtifactsApi = {
  list: (scope) => ipcRenderer.invoke(CHAT_ARTIFACT_CHANNEL, 'list', scope),
  check: (scope, resultId) => ipcRenderer.invoke(CHAT_ARTIFACT_CHANNEL, 'check', scope, resultId),
  preview: (scope, reference) =>
    ipcRenderer.invoke(CHAT_ARTIFACT_CHANNEL, 'preview', scope, reference),
  open: (scope, reference) => ipcRenderer.invoke(CHAT_ARTIFACT_CHANNEL, 'open', scope, reference),
  reveal: (scope, reference) =>
    ipcRenderer.invoke(CHAT_ARTIFACT_CHANNEL, 'reveal', scope, reference),
  openExternal: (url) => ipcRenderer.invoke(CHAT_ARTIFACT_CHANNEL, 'external', url),
}
contextBridge.exposeInMainWorld('nawaChatArtifacts', api)
