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

export interface ChatArtifactCheck {
  kind: 'readable' | 'json' | 'docx' | 'xlsx' | 'pptx'
  status: 'passed' | 'failed' | 'not-checked'
  checkedAt: number
  /** SHA-256 of the exact bytes examined, never a model's description of them. */
  fingerprint?: string
  details?: string[]
}

/** Durable host observation attached to the successful tool receipt that produced it. */
export interface ChatArtifactReceipt {
  id: string
  reference: string
  name: string
  operation: 'created' | 'modified' | 'written' | 'recorded'
  tool: string
  toolEntryId: string
  /** Host-owned origin retained when history pagination omits the initiating user entry. */
  turnId?: string
  recordedAt: number
  /** The most recently checked file version. A later edit makes its checks stale. */
  fingerprint?: string
  /** Filesystem identity observed with the checked bytes, for inexpensive stale detection. */
  sourceStamp?: string
  checks: ChatArtifactCheck[]
}

export interface ChatArtifactResult extends ChatArtifactReceipt {
  availability: 'available' | 'changed' | 'missing' | 'unavailable'
  canOpen: boolean
}

export interface ChatArtifactsApi {
  list(scope: ChatArtifactScope): Promise<ChatArtifactResult[]>
  check(scope: ChatArtifactScope, resultId: string): Promise<ChatArtifactResult>
  preview(scope: ChatArtifactScope, reference: string): Promise<ChatArtifactPreview>
  open(scope: ChatArtifactScope, reference: string): Promise<void>
  reveal(scope: ChatArtifactScope, reference: string): Promise<void>
  openExternal(url: string): Promise<void>
}

declare global {
  interface Window {
    nawaChatArtifacts: ChatArtifactsApi
  }
}
