/** Declarative capability names. These never install tools or grant permissions. */
export interface SkillRequirements {
  readonly tools: readonly string[]
  readonly mcp: readonly string[]
}

export interface SkillRequirementAvailability {
  readonly tools: readonly { readonly name: string; readonly available: boolean | null }[]
  readonly mcp: readonly { readonly name: string; readonly available: boolean }[]
}

const MAX_REQUIREMENTS = 16

function names(value: unknown, field: string, kind: 'tools' | 'mcp'): readonly string[] {
  if (value === undefined || value === '') return Object.freeze([])
  if (typeof value !== 'string' || value.length > 2048)
    throw new Error(`${field} must be a bounded comma-separated list of exact names.`)
  const parts = value.split(',').map((name) => name.trim())
  const pattern = kind === 'tools' ? /^[A-Za-z0-9_.:-]{1,128}$/ : /^[A-Za-z0-9_.-]{1,80}$/
  if (parts.length > MAX_REQUIREMENTS || parts.some((name) => !pattern.test(name)))
    throw new Error(`${field} accepts at most 16 exact capability names.`)
  return Object.freeze([...new Set(parts)])
}

/** Reads optional flat SKILL.md fields; skill prose is never interpreted as a capability declaration. */
export function parseSkillRequirements(
  extra: Readonly<Record<string, unknown>>,
): SkillRequirements | undefined {
  const tools = names(extra['nawa-required-tools'], 'nawa-required-tools', 'tools')
  const mcp = names(extra['nawa-required-mcp'], 'nawa-required-mcp', 'mcp')
  return tools.length || mcp.length ? Object.freeze({ tools, mcp }) : undefined
}

/** Availability is exact and task-local. Configured MCP names do not imply a successful connection. */
export function skillRequirementAvailability(
  requirements: SkillRequirements,
  tools: readonly string[],
  connections: readonly string[],
  mcpToolStatus?: (server: string, tool: string) => boolean | null,
): SkillRequirementAvailability {
  const availableTools = new Set(tools)
  const configuredServers = new Set(connections)
  return Object.freeze({
    tools: Object.freeze(
      requirements.tools.map((name) => {
        let available: boolean | null = availableTools.has(name)
        const separator = name.indexOf(':')
        if (!available && separator > 0 && separator < name.length - 1) {
          const server = name.slice(0, separator)
          if (configuredServers.has(server))
            available = mcpToolStatus ? mcpToolStatus(server, name.slice(separator + 1)) : null
        }
        return Object.freeze({ name, available })
      }),
    ),
    mcp: Object.freeze(
      requirements.mcp.map((name) =>
        Object.freeze({ name, available: configuredServers.has(name) }),
      ),
    ),
  })
}
