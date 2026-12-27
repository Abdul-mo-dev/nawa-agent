import type { DirectoryActivity, DirectoryActivityStep } from './directory-activity'
import type { AgentTaskContext } from './general-agent-context'
import type { AgentPolicyApproval } from './general-agent-policy'
import type {
  AgentActionDescriptor,
  AgentModelRetry,
  AgentTaskOutcome,
} from './general-agent-outcome'

/** Display records can omit timestamps that older conversations did not store. */
export interface ActivityStep extends Omit<DirectoryActivityStep, 'startedAt'> {
  computerGrant?: 'granted' | 'reused'
  commandGrant?: 'granted' | 'reused'
  startedAt?: number
  decision?: 'denied' | 'approved' | 'cancelled'
  revision?: number
  policyApproval?: AgentPolicyApproval
  action?: AgentActionDescriptor
  retry?: AgentModelRetry
  /** An unsuccessful model attempt retains its own status and receipt after a known recovery. */
  recoveredBy?: string
}

export type ChatActivity = Omit<DirectoryActivity, 'steps' | 'selectedFiles' | 'startedAt'> & {
  startedAt?: number
  steps: ActivityStep[]
  taskContext?: AgentTaskContext
  taskOutcome?: AgentTaskOutcome
  /** False when a legacy turn has no recorded lifecycle; its internal fallback is not evidence. */
  lifecycleKnown?: boolean
} & (
    | { selectedFiles: number; scope?: never }
    | { scope: { kind: 'workingFolder'; cwd?: string }; selectedFiles?: never }
  )
