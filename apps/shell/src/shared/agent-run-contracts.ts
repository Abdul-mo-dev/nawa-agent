import type { DirectoryWorkflowStatus } from '@nawa/agent-core'
import type { HistoryScope } from './conversation-api'
import type { DirectoryApproval } from './directory-actions-api'
import type { ResourceSelection } from './resource-selection'

/** Serializable application contracts shared by runtimes, transports and views. */
export interface PendingSend {
  question: string
  displayText?: string
  scope?: HistoryScope
  userId?: string
  answerOnly?: boolean
  previousAnswer?: string
}

export interface PrepareSelection {
  paths: string[]
  folder: string | null
}

export type RunOutcome = 'completed' | 'incomplete' | 'failed' | 'cancelled'
export type RunPhase =
  | 'preparing'
  | 'saving-request'
  | 'responding'
  | 'verifying'
  | 'saving-answer'
  | 'save-failed'
  | RunOutcome

export interface RunView {
  phase: RunPhase | 'idle'
  busy: boolean
  selection: ResourceSelection | null
  activityMessageId: string | null
  explanationOnly: boolean
}

export interface ApprovalView {
  key: number
  phase: 'prepare' | 'save'
  proposal: DirectoryApproval
}

export type WorkflowView = (DirectoryWorkflowStatus & { busy: boolean; error?: string }) | null
