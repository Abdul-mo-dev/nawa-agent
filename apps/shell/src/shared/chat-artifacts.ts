export const CHAT_ARTIFACT_CHANNEL = 'nawa:chat-artifacts:v1'

/** Workspace uses the assistant's message ID. Pi uses the user entry that started the turn. */
export interface ChatArtifactScope {
  mode: 'workspace' | 'agent'
  chatId: string
  messageId: string
}

export type ChatArtifactPreview = { name: string; canOpen: boolean } & (
  | { kind: 'image'; dataUrl: string }
  | { kind: 'html' | 'svg' | 'mermaid' | 'text'; source: string }
  | { kind: 'file' }
)

export interface ChatArtifactsApi {
  preview(scope: ChatArtifactScope, reference: string): Promise<ChatArtifactPreview>
  open(scope: ChatArtifactScope, reference: string): Promise<void>
  openExternal(url: string): Promise<void>
}

declare global {
  interface Window {
    nawaChatArtifacts: ChatArtifactsApi
  }
}
