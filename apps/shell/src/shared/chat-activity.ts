import type { DirectoryActivity, DirectoryActivityStep } from './directory-activity'
import type { AgentTaskContext } from './general-agent-context'
import type { AgentPolicyApproval } from './general-agent-policy'

/** Display records can omit timestamps that older conversations did not store. */
export interface ActivityStep extends Omit<DirectoryActivityStep, 'startedAt'> {
  startedAt?: number
  decision?: 'denied' | 'approved' | 'cancelled'
  revision?: number
  policyApproval?: AgentPolicyApproval
}

export type ChatActivity = Omit<DirectoryActivity, 'steps' | 'selectedFiles' | 'startedAt'> & {
  startedAt?: number
  steps: ActivityStep[]
  taskContext?: AgentTaskContext
} & (
    | { selectedFiles: number; scope?: never }
    | { scope: { kind: 'workingFolder'; cwd?: string }; selectedFiles?: never }
  )
