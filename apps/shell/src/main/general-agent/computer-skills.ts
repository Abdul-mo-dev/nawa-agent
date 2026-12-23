import { parseSkillFrontmatter, snapshotAttachedSkills } from '@nawa/agent-core'
import { engineTools, type Engine } from '../../shared/computer-use'
import type { AgentMcpServer } from './mcp-config'
import type { PiApproval } from './pi'
import routing from './skills/computer-use/SKILL.md?raw'
import cua from './skills/desktop-automation/SKILL.md?raw'
import playwright from './skills/browser-automation/SKILL.md?raw'
import hcu from './skills/visual-computer-use/SKILL.md?raw'
import windows from './skills/windows-control/SKILL.md?raw'
import terminator from './skills/workflow-automation/SKILL.md?raw'

const sources: Record<Engine | 'routing', string> = {
  routing,
  cua,
  playwright,
  hcu,
  windows,
  terminator,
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
    const { computer: policy, allowedTools } = item
    return (
      policy?.skill === true &&
      (!allowedTools || engineTools(policy).some((tool) => allowedTools.includes(tool)))
    )
  })
  if (!server?.computer) return
  const source = sources[target === undefined ? 'routing' : server.computer.engine]
  const skill = parseSkillFrontmatter(source)
  if (!skill) throw new Error('Invalid built-in computer skill.')
  return snapshotAttachedSkills([skill])[0]
}
