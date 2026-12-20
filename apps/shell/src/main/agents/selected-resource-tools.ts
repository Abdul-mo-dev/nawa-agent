import type { AgentSkill, AgentTransport } from '@nawa/agent-core'
import type { PiTurn } from '../general-agent/pi'
import type { ResourceSelection } from '../../shared/resource-selection'
import type { SourcesApi } from '../../shared/source-api'
import type { DirectoryActionsApi } from '../../shared/directory-actions-api'
import {
  DirectoryActionClient,
  ApprovalController,
} from '../../application/directory-actions/controller'
import { createDirectorySkill, type DirectorySkillApi } from '../../application/ai/directory-skill'
import { directoryInspectionSkill } from '../../application/directory-actions/inspection-skill'
import { analyticsSkill } from '../../application/analytics/skill'
import { myAgentKnowledgeSkill } from '../../application/rag/myagent-skill'
import { ToolRegistry } from '../tools/registry'

export interface ResourceToolDependencies {
  createOwner(): { api: DirectoryActionsApi; close(): Promise<void> }
  fileApi: DirectorySkillApi
  sourceStatuses: SourcesApi['statuses']
}
export type HostTools = NonNullable<PiTurn['hostTools']>
export type ScopedHostTools = HostTools & { close(): Promise<void> }
const workspaceAnalyticsReads = new Set([
  'discover_datasets',
  'describe_dataset',
  'query_sql',
  'query_data',
  'analyze_data',
  'inspect_result',
])

/** One set of selection-aware tool implementations, adapted to Pi without an IPC loopback.
 * Only read/analysis calls are registered here. The workspace policy-review workflow remains
 * responsible for preparation/export and the staged mutation tools. Pi reviews every host call. */
export function createSelectedResourceTools(
  deps: ResourceToolDependencies,
  selection: ResourceSelection,
  signal: AbortSignal,
): ScopedHostTools {
  const owner = deps.createOwner()
  let closed = false
  let closePromise: Promise<void> | undefined
  const client = new DirectoryActionClient({
    api: owner.api,
    selection,
    approvals: new ApprovalController(),
    current: () => !closed && !signal.aborted,
    transport: (): AgentTransport => {
      throw new Error('Staged editing is not available through selected-resource tools.')
    },
    activity: () => {},
    committed: () => {
      throw new Error('Unexpected document mutation.')
    },
  })
  const directory = createDirectorySkill({
    selection,
    api: deps.fileApi,
    sourceStatuses: deps.sourceStatuses,
    readSelected: (path, offset, max) => client.readFile(path, offset, max),
  })
  const analysis = analyticsSkill(client)
  const reader = directory.tools.find((tool) => tool.name === 'read_file')!
  const attachments: AgentSkill = {
    ...directory,
    tools: [
      {
        ...reader,
        name: 'read_attachment',
        description:
          'Read an attachment by path in text slices. Only files explicitly selected for this request are readable.',
      },
    ],
    executeTool: (call, signal) => directory.executeTool({ ...call, name: 'read_file' }, signal),
  }
  const skills: AgentSkill[] = [
    directory,
    attachments,
    directoryInspectionSkill(client, selection),
    { ...analysis, tools: analysis.tools.filter((tool) => workspaceAnalyticsReads.has(tool.name)) },
    myAgentKnowledgeSkill(client),
  ]
  const registry = new ToolRegistry(
    skills.flatMap((skill) =>
      skill.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
        skill,
      })),
    ),
  )
  const close = (): Promise<void> => {
    if (!closePromise) {
      closed = true
      closePromise = Promise.resolve().then(async () => {
        client.cancel()
        await owner.close()
      })
    }
    return closePromise
  }
  return {
    definitions: registry.list().map(({ skill: _skill, ...tool }) => tool),
    async execute(request, callSignal) {
      callSignal.throwIfAborted()
      signal.throwIfAborted()
      if (closed) throw new Error('Resource tools are closed.')
      const tool = registry.get(request.name)
      const lifetime = AbortSignal.any([signal, callSignal])
      // A failed Pi worker aborts its host-call signal without stopping the outer
      // turn. Cancel the private owner immediately so pending native work can
      // settle before Pi drains host calls and releases the conversation lease.
      const abort = () => {
        void close().catch(() => undefined)
      }
      lifetime.addEventListener('abort', abort, { once: true })
      try {
        lifetime.throwIfAborted()
        const result = await tool.skill.executeTool(request, lifetime)
        if (result.isError) throw new Error(result.output)
        return result.output
      } finally {
        lifetime.removeEventListener('abort', abort)
        if (lifetime.aborted) await close()
      }
    },
    close,
  }
}

export function combineHostTools(tools: readonly (HostTools | undefined)[]): HostTools {
  const registry = new ToolRegistry(
    tools.flatMap((host) =>
      host ? host.definitions.map((definition) => ({ ...definition, host })) : [],
    ),
  )
  return {
    definitions: registry.list().map(({ host: _host, ...definition }) => definition),
    execute(request, signal) {
      return registry.get(request.name).host.execute(request, signal)
    },
  }
}
