import { parseSkillFrontmatter, snapshotAttachedSkills } from '@nawa/agent-core'
import { permitsTool } from './computer-use'
import { engineTools, type Engine } from '../../shared/computer-use'
import type { AgentMcpServer } from './mcp-config'
import type { PiApproval } from './pi'
import deskdive from './skills/deskdive/SKILL.md?raw'
import routing from './skills/computer-use/SKILL.md?raw'
import cua from './skills/desktop-automation/SKILL.md?raw'
import playwright from './skills/browser-automation/SKILL.md?raw'

const sources: Record<Engine | 'routing', string> = {
  routing,
  deskdive,
  cua,
  playwright,
}

// Only an approved request and the task's trusted configuration select instructions.
// Server responses, imported files and similarly named custom MCPs cannot supply a skill.
export function computerSkillForRequest(
  servers: readonly AgentMcpServer[] | undefined,
  request: PiApproval,
) {
  if (!servers || !['mcp_list_tools', 'mcp_call_tool'].includes(request.name)) return
  const target =
    request.name === 'mcp_list_tools' && request.input.server === '*'
      ? undefined
      : request.input.server
  if (target === undefined && request.name !== 'mcp_list_tools') return
  const server = servers.find((item) => {
    if (target !== undefined && item.name !== target) return false
    const { computer: policy } = item
    return policy?.skill === true && engineTools(policy).some((tool) => permitsTool(item, tool))
  })
  if (!server?.computer) return
  const source = sources[target === undefined ? 'routing' : server.computer.engine]
  const skill = parseSkillFrontmatter(source)
  if (!skill) throw new Error('Invalid built-in computer skill.')
  if (server.allowedTools || server.visionUnavailable) {
    const names = engineTools(server.computer).filter((name) => permitsTool(server, name))
    const body =
      (server.visionUnavailable ? 'DeskDive input requires a vision model. ' : '') +
      'Use only permitted tools from live discovery. Observe the active target before each action, verify the result and stop if focus or permissions change. If observation is unavailable, stop. ' +
      (target === undefined ? '' : 'Allowed operations for this engine: ' + names.join(', '))
    return snapshotAttachedSkills([{ name: skill.name, body }])[0]
  }
  return snapshotAttachedSkills([skill])[0]
}
