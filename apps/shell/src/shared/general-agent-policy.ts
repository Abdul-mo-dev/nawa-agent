/** A read grant belongs to one accepted task; it is not a global tool permission. */
export type AgentApprovalMode = 'ask' | 'scoped-read'

export interface AgentReadScope {
  readonly root: string
  readonly device: string
  readonly inode: string
}

export interface AgentPolicyApproval {
  mode: 'scoped-read'
  root: string
  targets: string[]
  reason: string
}

export const SCOPED_READ_TOOLS = ['read_in_scope', 'list_in_scope'] as const

export function decodeAgentApprovalMode(value: unknown): AgentApprovalMode {
  if (value === undefined || value === 'ask') return 'ask'
  if (value === 'scoped-read') return value
  throw new Error('Unknown general agent approval policy.')
}
