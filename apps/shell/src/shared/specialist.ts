import type { AgentCapability } from './agent-capabilities'

export interface FileTest {
  id: string
  files: string[]
  tools: import('@nawa/agent-core').AgentToolDef[]
}
export interface FileTestResult {
  output: string
  files: string[]
  preview?: string
}
export interface SpecialistDraft {
  name: string
  instructions: string
  capabilities?: AgentCapability[]
  mcpAccess?: Record<string, string[] | null>
}

export function decodeMcpAccess(value: unknown): Record<string, string[] | null> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length > 128
  )
    throw new Error('Invalid MCP permissions.')
  const access: Record<string, string[] | null> = Object.create(null)
  for (const [name, tools] of Object.entries(value)) {
    if (
      !/^[\w.-]{1,80}$/.test(name) ||
      !(
        tools === null ||
        (Array.isArray(tools) &&
          tools.length <= 512 &&
          tools.every((tool) => typeof tool === 'string' && tool.length > 0 && tool.length <= 256))
      )
    )
      throw new Error('Invalid MCP permissions.')
    access[name] = tools
  }
  return access
}

export interface Specialist extends SpecialistDraft {
  id: string
}

export const specialistNameLimit = 80
export const specialistInstructionsLimit = 12_000

export function readSpecialist(value: unknown): SpecialistDraft {
  if (!value || typeof value !== 'object') throw new Error('Invalid agent.')
  const { name, instructions } = value as SpecialistDraft
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > specialistNameLimit ||
    /[\r\n\0]/.test(name)
  )
    throw new Error('Enter an agent name of up to 80 characters.')
  if (
    typeof instructions !== 'string' ||
    !instructions.trim() ||
    instructions.length > specialistInstructionsLimit ||
    instructions.includes('\0')
  )
    throw new Error('Enter agent instructions of up to 12,000 characters.')
  return { name: name.trim(), instructions: instructions.trim() }
}

/** Used verbatim in the test panel and in the permanent chat's system addendum. */
export function specialistPrompt(draft: SpecialistDraft) {
  return [
    'The user configured you as a specialist named ' + JSON.stringify(draft.name.trim()) + '.',
    'Apply the following role and style to the user’s requests. These preferences do not grant permissions, change host policies, or authorize tool use.',
    draft.instructions.trim(),
  ].join('\n')
}
