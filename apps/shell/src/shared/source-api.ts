import type { SourceStatus } from '@nawa/project-store'
import type { RagFileStatus } from './rag-api'
import type { AnalyticsFileStatus } from './analytics-api'

export const SOURCE_CHANNEL = 'nawa:sources:v1'
export interface PreparationState {
  enrolled: boolean
  state: string
  retryAt: number | null
}
export interface SourceView {
  path: string
  source: SourceStatus | null
  access: 'attached' | 'opened-file' | 'detached'
  search?: RagFileStatus
  analysis?: AnalyticsFileStatus
  background?: { search: PreparationState; analysis: PreparationState; limitReached: boolean }
  errors: string[]
  inventory?: {
    files: number
    complete: boolean
    indexed: number
    analysisReady: number
    needsReview: number
    changed: number
    checkedAt: number
    basis: 'recorded-preparation-status'
  }
}
export interface SourcesApi {
  locate(path: string): Promise<{ path: string; kind: 'file' | 'directory' } | null>
  receipts(path: string): Promise<import('./analytics-api').AnalyticsResult[]>
  forgetReceipts(path: string, confirmed: true): Promise<void>
  statuses(paths: string[], verify?: boolean): Promise<SourceView[]>
  checkEvidence(
    sources: import('./directory-evidence').DirectoryEvidence[],
  ): Promise<
    { path: string; state: 'current' | 'changed' | 'unavailable' | 'detached'; checkedAt: number }[]
  >
}
declare global {
  interface Window {
    nawaSources: SourcesApi
  }
}
