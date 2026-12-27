import type { AiReasoningSelection } from '@nawa/ai-provider'
import type { SkillRequirements, SkillRequirementAvailability } from '@nawa/agent-core'
import {
  decodeAgentApprovalMode,
  type AgentApprovalMode,
  type AgentReadScope,
} from './general-agent-policy'

/** User choices apply to one accepted task. Only IDs cross the renderer boundary. */
export interface AgentTaskOptions {
  computerModelId?: string
  execution?: ExecutionOptions
  reasoning?: AiReasoningSelection
  skillIds?: readonly string[]
  projectInstructions?: boolean
  approvalMode?: AgentApprovalMode
}

export interface ExecutionOptions {
  requests?: number
  minutes?: number
  tokens?: number
  verify?: string
  repair?: boolean
}
export type AgentPreferences = Required<Omit<AgentTaskOptions, 'execution' | 'computerModelId'>> &
  Pick<AgentTaskOptions, 'execution' | 'computerModelId'>

export function decodeExecution(value: unknown): ExecutionOptions | undefined {
  if (value === undefined) return
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (k) => !['requests', 'minutes', 'tokens', 'verify', 'repair'].includes(k),
    )
  )
    throw new Error('Invalid task execution options.')
  const input = value as ExecutionOptions
  for (const [key, max] of [
    ['requests', 300],
    ['minutes', 1440],
    ['tokens', 1000000],
  ] as const) {
    const n = input[key]
    if (n !== undefined && (!Number.isSafeInteger(n) || n < 1 || n > max))
      throw new Error('Invalid task budget.')
  }
  if (
    (input.verify !== undefined &&
      (typeof input.verify !== 'string' ||
        input.verify.length > 4096 ||
        input.verify.includes('\0'))) ||
    (input.repair !== undefined && typeof input.repair !== 'boolean')
  )
    throw new Error('Invalid verification options.')
  return Object.freeze({ ...input })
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
  computerModelId?: string
  execution?: ExecutionOptions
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
  capabilities?: readonly import('./agent-capabilities').AgentCapability[]
  nativeTools?: readonly string[]
  connectionTools?: readonly string[]
  specialistPrompt?: string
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

export function decodeAgentTaskOptions(value: unknown): AgentPreferences {
  if (value === undefined) value = {}
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid general agent task options.')
  const input = value as Record<string, unknown>
  if (
    Object.keys(input).some(
      (key) =>
        ![
          'reasoning',
          'skillIds',
          'projectInstructions',
          'approvalMode',
          'execution',
          'computerModelId',
        ].includes(key),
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
  const computerModelId = input.computerModelId
  if (
    computerModelId !== undefined &&
    (typeof computerModelId !== 'string' ||
      !computerModelId.trim() ||
      computerModelId.includes('\0') ||
      computerModelId.length > 120)
  )
    throw new Error('Invalid computer model profile.')
  const execution = decodeExecution(input.execution)
  return Object.freeze({
    ...(computerModelId ? { computerModelId } : {}),
    ...(execution ? { execution } : {}),
    reasoning: reasoning as AiReasoningSelection,
    skillIds: Object.freeze([...ids]) as readonly string[],
    projectInstructions: input.projectInstructions !== false,
    approvalMode: decodeAgentApprovalMode(input.approvalMode),
  })
}
