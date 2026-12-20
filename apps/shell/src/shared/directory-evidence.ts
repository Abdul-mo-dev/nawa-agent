import type { MyAgentSource } from './myagent-tools-api'
import type { SourceRef } from './analytics-api'
import type { DirectoryCommit } from './directory-actions-api'

/** Versioned evidence, never permission to expand an individual-file selection. */
export interface DirectoryEvidence {
  sourceId?: string
  path: string
  hash: string
  myAgent?: MyAgentSource
  analytics?: SourceRef[]
}
export interface DirectoryValidation {
  evidence: DirectoryEvidence[]
  durationMs: number
  sourceCount: number
  httpRequests?: number
}
export interface DirectoryRead {
  path: string
  sourceHash: string
  start: number
  end: number
  total: number
  nextOffset: number | null
  untrustedDocumentText: string
}
export interface DirectoryCitation {
  id: string
  path: string
  sourceHash: string
  locator: string
  excerpt?: string
}
export interface HistoryRequest {
  results?: Array<{ name: string; text: string; failed: boolean; truncated: boolean }>
  id: string
  phase: 'user' | 'intermediate' | 'final' | 'receipt'
  outcome: 'running' | 'completed' | 'failed' | 'cancelled' | 'incomplete'
  evidence?: DirectoryEvidence[]
  catalog?: { path: string; content: string }
  /** Host-produced outcome. Retained even when later work is cancelled or fails. */
  action?: DirectoryCommit
}
