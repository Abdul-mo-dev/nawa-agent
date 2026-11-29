import type { DirectoryActivity, DirectoryActivityStep } from './directory-activity'

/** Display records can omit timestamps that older conversations did not store. */
export interface ActivityStep extends Omit<DirectoryActivityStep, 'startedAt'> {
  startedAt?: number
  decision?: 'denied' | 'approved' | 'cancelled'
  revision?: number
}

export type ChatActivity = Omit<DirectoryActivity, 'steps' | 'selectedFiles' | 'startedAt'> & {
  startedAt?: number
  steps: ActivityStep[]
} & (
    | { selectedFiles: number; scope?: never }
    | { scope: { kind: 'workingFolder'; cwd?: string }; selectedFiles?: never }
  )
