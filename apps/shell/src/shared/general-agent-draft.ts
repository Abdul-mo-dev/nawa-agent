import type { AgentResources } from './general-agent-api'
import type { AgentPreferences } from './general-agent-context'

/** Composer choices only: no credentials, skill bodies, or tool permissions. */
export interface AgentDraftSettings {
  version: 1
  modelId: string
  options: AgentPreferences
  resources?: AgentResources
}

/** An attachment-only draft is still user work; inherited preferences alone are not. */
export function hasAgentDraftContent(value: { text: string; agent?: AgentDraftSettings }): boolean {
  return !!(
    value.text.trim() ||
    value.agent?.options.skillIds.length ||
    value.agent?.resources?.files.length ||
    value.agent?.resources?.directories.length
  )
}

const key = (value: AgentDraftSettings | undefined) =>
  value && [
    value.version,
    value.modelId,
    value.options.reasoning,
    value.options.projectInstructions,
    value.options.approvalMode,
    value.options.execution,
    value.options.computerModelId,
    value.options.skillIds,
    value.resources && [
      'opened' in value.resources,
      value.resources.opened,
      value.resources.files,
      value.resources.directories,
    ],
  ]
export const sameAgentDraft = (
  a: AgentDraftSettings | undefined,
  b: AgentDraftSettings | undefined,
) => JSON.stringify(key(a)) === JSON.stringify(key(b))
