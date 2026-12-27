import { createHash, randomUUID } from 'node:crypto'
import { skillRequirementAvailability, type SkillRequirements } from '@nawa/agent-core'
import { lstat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { resourcePathKey, type ResourceSelection } from '../../shared/resource-selection'
import {
  decodeAgentTaskOptions,
  type AgentRuntimeContext,
  type AgentTaskOptions,
} from '../../shared/general-agent-context'
import type { AgentReadScope } from '../../shared/general-agent-policy'
import { captureReadScope, createScopedReadTools } from './approval-policy'
import type { PiModel } from './pi'
import { samePath } from '../directory-actions/file-safety'

const MAX_INSTRUCTIONS = 24
const MAX_INSTRUCTION_CHARS = 24_000
const MAX_CONTEXT_CHARS = 96_000
const digest = (text: string) => createHash('sha256').update(text).digest('hex')

function freezeTree<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeTree(child)
    Object.freeze(value)
  }
  return value
}

type SkillSnapshot = {
  id: string
  name: string
  description: string
  body: string
  requirements?: SkillRequirements
}
export interface ContextDependencies {
  skills(ids: readonly string[]): Promise<SkillSnapshot[]>
  connections(): Promise<string[]>
}

function within(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/** Root instructions plus the ancestor scopes of explicitly selected resources.
 * Never walks above the chosen project or recursively crawls unrelated directories. */
async function projectInstructions(
  scope: AgentReadScope,
  selection: ResourceSelection | undefined,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const directories = new Map([[resourcePathKey(scope.root), scope.root]])
  const add = (path: string, file: boolean) => {
    let current = file ? dirname(resolve(path)) : resolve(path)
    if (!within(scope.root, current)) return
    let depth = 0
    while (within(scope.root, current)) {
      if (++depth > 64) throw new Error('The selected project path is too deeply nested.')
      if (!directories.has(resourcePathKey(current)))
        directories.set(resourcePathKey(current), current)
      if (samePath(current, scope.root)) break
      current = dirname(current)
    }
  }
  selection?.files.forEach((path) => add(path, true))
  selection?.directories.forEach((path) => add(path, false))
  if (directories.size > 256) throw new Error('Select fewer project directories for one task.')
  const reader = createScopedReadTools(scope)
  const instructions: AgentRuntimeContext['instructions'] = []
  try {
    const ordered = [...directories.values()].sort(
      (a, b) => a.length - b.length || a.localeCompare(b),
    )
    for (const directory of ordered) {
      signal.throwIfAborted()
      // AGENTS.md is canonical. CLAUDE.md is a compatible fallback for existing projects.
      for (const filename of ['AGENTS.md', 'CLAUDE.md']) {
        const path = join(directory, filename)
        const found = await lstat(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return null
          throw error
        })
        if (!found) continue
        if (instructions.length >= MAX_INSTRUCTIONS)
          throw new Error('Too many project instruction files. Select fewer resource scopes.')
        const raw = await reader.execute(
          {
            id: randomUUID(),
            name: 'read_in_scope',
            input: { path, limit: MAX_INSTRUCTION_CHARS },
          },
          signal,
        )
        const result = JSON.parse(raw) as { text: string; totalCharacters: number }
        if (result.totalCharacters > MAX_INSTRUCTION_CHARS)
          throw new Error(`${filename} exceeds the 24,000-character instruction limit: ${path}`)
        instructions.push(Object.freeze({ path, scope: directory, content: result.text }))
        break
      }
    }
    return instructions
  } finally {
    await reader.close()
  }
}

/** Called by trusted desktop IPC before accepting a task. All bodies are resolved in main. */
export async function prepareGeneralAgentContext(
  input: {
    cwd: string
    model: PiModel
    profileId: string
    specialistPrompt?: string
    capabilities?: AgentRuntimeContext['capabilities']
    nativeTools?: string[]
    resources?: ResourceSelection
    options?: AgentTaskOptions
    /** Exact registered names captured by main; no capabilities are inferred from a skill's prose. */
    availableTools?: readonly string[]
    connectionTools?: readonly string[]
    mcpToolStatus?: (server: string, name: string) => boolean | null
    signal?: AbortSignal
  },
  dependencies: ContextDependencies,
): Promise<AgentRuntimeContext> {
  const options = decodeAgentTaskOptions(input.options)
  const signal = input.signal ?? new AbortController().signal
  signal.throwIfAborted()
  const scope =
    options.projectInstructions || options.approvalMode === 'scoped-read'
      ? await captureReadScope(input.cwd)
      : undefined
  signal.throwIfAborted()
  const [skills, instructions, connections] = await Promise.all([
    dependencies.skills(options.skillIds),
    options.projectInstructions && scope
      ? projectInstructions(scope, input.resources, signal)
      : Promise.resolve([]),
    dependencies.connections(),
  ])
  signal.throwIfAborted()
  if (
    skills.length !== options.skillIds.length ||
    skills.some((skill, index) => skill.id !== options.skillIds[index])
  )
    throw new Error('The selected skills changed while preparing this task. Select them again.')
  const size =
    (input.specialistPrompt?.length ?? 0) +
    skills.reduce((total, skill) => total + skill.body.length, 0) +
    instructions.reduce((total, instruction) => total + instruction.content.length, 0)
  if (size > MAX_CONTEXT_CHARS)
    throw new Error(
      'Selected skills and project instructions exceed 96,000 characters. Select fewer skills or resource scopes.',
    )
  if (
    !Array.isArray(connections) ||
    connections.length > 128 ||
    connections.some((name) => typeof name !== 'string' || name.length > 200)
  )
    throw new Error('Invalid configured connection names.')
  const capturedSkills = skills.map((skill) =>
    Object.freeze({
      ...skill,
      ...(skill.requirements
        ? {
            availability: skillRequirementAvailability(
              skill.requirements,
              input.availableTools ?? [],
              connections,
              input.mcpToolStatus,
            ),
          }
        : {}),
    }),
  )
  return freezeTree({
    ...(input.connectionTools ? { connectionTools: input.connectionTools } : {}),
    ...(input.specialistPrompt ? { specialistPrompt: input.specialistPrompt } : {}),
    ...(input.capabilities
      ? { capabilities: input.capabilities, nativeTools: input.nativeTools ?? [] }
      : {}),
    snapshot: Object.freeze({
      version: 1 as const,
      ...(options.computerModelId && { computerModelId: options.computerModelId }),
      taskId: randomUUID(),
      capturedAt: Date.now(),
      cwd: scope?.root ?? input.cwd,
      model: {
        profileId: input.profileId,
        id: input.model.id,
        name: input.model.name ?? input.model.id,
      },
      reasoning: {
        requested: options.reasoning,
        effective: input.model.reasoning?.level ?? 'default',
        protocol: input.model.reasoning?.protocol ?? 'none',
      },
      skills: capturedSkills.map(({ id, name, body, requirements, availability }) => ({
        id,
        name,
        sha256: digest(body),
        ...(requirements ? { requirements, availability } : {}),
      })),
      instructions: instructions.map(({ path, scope: instructionScope, content }) => ({
        id: path,
        name: path.replaceAll('\\', '/').split('/').pop()!,
        path,
        scope: instructionScope,
        sha256: digest(content),
      })),
      connections: [...new Set(connections)],
      projectInstructions: options.projectInstructions,
      approvalMode: options.approvalMode,
      ...(options.execution ? { execution: options.execution } : {}),
    }),
    skills: capturedSkills,
    instructions,
    ...(options.approvalMode === 'scoped-read' && scope ? { readScope: scope } : {}),
  })
}
