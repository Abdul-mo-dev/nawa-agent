import type { AiReasoningSelection } from '@nawa/ai-provider'
import type { SkillRequirements, SkillRequirementAvailability } from '@nawa/agent-core'
import {
  decodeAgentApprovalMode,
  type AgentApprovalMode,
  type AgentReadScope,
} from './general-agent-policy'

/** User choices apply to one accepted task. Only IDs cross the renderer boundary. */
export interface AgentTaskOptions {
  reasoning?: AiReasoningSelection
  skillIds?: readonly string[]
  projectInstructions?: boolean
  approvalMode?: AgentApprovalMode
}

export interface AgentContextSource {
  id: string
  name: string
  sha256: string
  path?: string
  scope?: string
  requirements?: SkillRequirements
  availability?: SkillRequirementAvailability
}

/** Safe, durable display metadata. Instruction bodies and credentials stay out of this record. */
export interface AgentTaskContext {
  version: 1
  taskId: string
  capturedAt: number
  cwd: string
  model: { profileId: string; id: string; name: string }
  reasoning: { requested: AiReasoningSelection; effective: string; protocol: string }
  skills: AgentContextSource[]
  instructions: AgentContextSource[]
  connections: string[]
  projectInstructions: boolean
  approvalMode: AgentApprovalMode
}

/** Main-process snapshot delivered to the worker, never accepted from renderer input. */
export interface AgentRuntimeContext {
  snapshot: AgentTaskContext
  skills: Array<{
    id: string
    name: string
    description: string
    body: string
    requirements?: SkillRequirements
    availability?: SkillRequirementAvailability
  }>
  instructions: Array<{ path: string; scope: string; content: string }>
  readScope?: AgentReadScope
}

export function decodeAgentTaskOptions(value: unknown): Required<AgentTaskOptions> {
  if (value === undefined) value = {}
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid general agent task options.')
  const input = value as Record<string, unknown>
  if (
    Object.keys(input).some(
      (key) => !['reasoning', 'skillIds', 'projectInstructions', 'approvalMode'].includes(key),
    )
  )
    throw new Error('Unknown general agent task option.')
  const reasoning = input.reasoning ?? 'default'
  if (
    typeof reasoning !== 'string' ||
    !['default', 'off', 'low', 'medium', 'high'].includes(reasoning)
  )
    throw new Error('Invalid reasoning setting.')
  const ids = input.skillIds ?? []
  if (
    !Array.isArray(ids) ||
    ids.length > 4 ||
    new Set(ids).size !== ids.length ||
    ids.some(
      (id) =>
        typeof id !== 'string' ||
        !id.trim() ||
        id.length > 200 ||
        /[\\/]/.test(id) ||
        Array.from(id).some((char) => char.charCodeAt(0) < 32),
    )
  )
    throw new Error('Choose up to four distinct imported skills.')
  if (input.projectInstructions !== undefined && typeof input.projectInstructions !== 'boolean')
    throw new Error('Invalid project instruction setting.')
  return Object.freeze({
    reasoning: reasoning as AiReasoningSelection,
    skillIds: Object.freeze([...ids]) as readonly string[],
    projectInstructions: input.projectInstructions !== false,
    approvalMode: decodeAgentApprovalMode(input.approvalMode),
  })
}
