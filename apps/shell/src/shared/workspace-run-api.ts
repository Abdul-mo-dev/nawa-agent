import type { AiReasoningSelection } from '@nawa/ai-provider/browser'
import type { Lang } from '@nawa/i18n'
import type { DirectoryInteractionReply } from '@nawa/agent-core'
import type { ConversationRecord, HistoryScope } from './conversation-api'
import type {
  ApprovalView,
  PendingSend,
  PrepareSelection,
  RunView,
  WorkflowView,
} from './agent-run-contracts'

export const WORKSPACE_RUN_CHANNEL = 'nawa:workspace-run:v1'
export const WORKSPACE_RUN_CHANGED = 'nawa:workspace-run:changed'

export interface WorkspaceRunStart {
  id: string
  requestId: string
  revision: number
  draftRevision?: number
  scope: HistoryScope
  language: Lang
  reasoning?: AiReasoningSelection
  preparation?: PrepareSelection
  options?: PendingSend
}
export interface WorkspaceRunSnapshot {
  /** The submitted user message is durably checkpointed; only then may its draft be cleared. */
  submitted: boolean
  token: string
  requestId: string
  sequence: number
  record: ConversationRecord
  view: RunView
  approval: ApprovalView | null
  workflow: WorkflowView
  notice: string | null
  saving: boolean
  saveError: string | null
  terminal: boolean
}
export interface WorkspaceRunSummary {
  id: string
  token: string
  requestId: string
  phase: RunView['phase']
  status: 'running' | 'waiting' | 'saving' | 'save-failed'
  title: string
  updatedAt: number
}
export interface WorkspaceRunApi {
  start(input: WorkspaceRunStart): Promise<WorkspaceRunSnapshot>
  get(id: string, requestId?: string): Promise<WorkspaceRunSnapshot | null>
  list(): Promise<WorkspaceRunSummary[]>
  stop(id: string, token: string): Promise<void>
  approve(
    id: string,
    token: string,
    key: number,
    allow: boolean,
    confirmation?: string,
  ): Promise<void>
  respond(id: string, token: string, reply: DirectoryInteractionReply): Promise<void>
  retrySave(id: string, token: string): Promise<void>
  onChanged(callback: (id: string) => void): () => void
}
declare global {
  interface Window {
    nawaWorkspaceRuns?: WorkspaceRunApi
  }
}
