import { contextBridge, ipcRenderer } from 'electron'
import { CHAT_ARTIFACT_CHANNEL, type ChatArtifactsApi } from '../shared/chat-artifacts'

const api: ChatArtifactsApi = {
  preview: (scope, reference) =>
    ipcRenderer.invoke(CHAT_ARTIFACT_CHANNEL, 'preview', scope, reference),
  open: (scope, reference) => ipcRenderer.invoke(CHAT_ARTIFACT_CHANNEL, 'open', scope, reference),
  openExternal: (url) => ipcRenderer.invoke(CHAT_ARTIFACT_CHANNEL, 'external', url),
}
contextBridge.exposeInMainWorld('nawaChatArtifacts', api)
