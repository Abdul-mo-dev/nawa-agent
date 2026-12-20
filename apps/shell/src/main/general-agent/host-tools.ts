import { searchOptionsFromSettings, webSearch } from '@nawa/ai-search'
import type { AiSettings } from '@nawa/ai-provider'
import { fetchPublicPage } from '@nawa/electron-utils/public-page'
import { GeneralAgentMcpClient } from './mcp-client'
import { readAgentMcpServers, type AgentMcpServer } from './mcp-config'
import type { PiTurn } from './pi'
import { ToolRegistry } from '../tools/registry'
import { generalMemoryDefinitions } from './conversation-memory'
import { taskDefinitions } from './task-tools'
import { lstat } from 'node:fs/promises'
import { authorizedArtifact } from '../chat-artifacts'
import { CONNECTION_AGENT_TOOL_NAMES } from '../connections/agent-tools'
import {
  artifactSourceStamp,
  checkArtifactFormat,
  readArtifactSnapshot,
  type ArtifactCheckOptions,
} from './output-checks'

function parameters(properties: Record<string, object>, required: string[] = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}

const server = { type: 'string', minLength: 1, maxLength: 128 }
const definitions = [
  {
    name: 'record_output',
    description:
      'Record and fingerprint an existing local output file in this task’s Results section. Use after a script or command produces a deliverable. Supply a path inside this task’s working folder. Recording checks readability; it does not create files or prove that the task succeeded. Native write, edit and create Office tools record their outputs automatically.',
    parameters: parameters({ path: { type: 'string', minLength: 1, maxLength: 4096 } }, ['path']),
  },
  {
    name: 'check_output',
    description:
      'Independently check a local output inside the task working folder. Returns the exact file fingerprint and JSON syntax, Word, Excel or PowerPoint layout audit findings when supported. Use the findings to correct output and check again. Requires normal approval. A passing check covers only the reported checks.',
    parameters: parameters({ path: { type: 'string', minLength: 1, maxLength: 4096 } }, ['path']),
  },
  {
    name: 'web_search',
    description: 'Search the public web by topic. Returns titles, source URLs and snippets.',
    parameters: parameters(
      {
        query: { type: 'string', minLength: 1, maxLength: 500 },
        maxResults: { type: 'integer', minimum: 1, maximum: 10 },
      },
      ['query'],
    ),
  },
  {
    name: 'web_fetch',
    description: 'Read text and links from a public HTTP(S) page. Use its final URL as the source.',
    parameters: parameters(
      {
        url: { type: 'string', minLength: 1, maxLength: 4096 },
        maxChars: { type: 'integer', minimum: 1, maximum: 12000 },
      },
      ['url'],
    ),
  },
  {
    name: 'mcp_list_tools',
    description:
      'Omit server to list configured servers. Supply server to discover tools. Pass the returned cursor for another page, or tool and schemaOffset for a specific input schema.',
    parameters: parameters({
      server,
      cursor: { type: 'string' },
      tool: { type: 'string' },
      schemaOffset: { type: 'integer', minimum: 0 },
    }),
  },
  {
    name: 'mcp_call_tool',
    description:
      'Invoke a discovered tool on a configured MCP server. Use its exact name and input schema. Large results return a truncated preview and a task-owned resultId; use mcp_read_result or mcp_search_result to inspect the remaining content.',
    parameters: parameters(
      {
        server,
        tool: { type: 'string', minLength: 1 },
        arguments: { type: 'object', additionalProperties: true },
      },
      ['server', 'tool', 'arguments'],
    ),
  },
  {
    name: 'mcp_read_result',
    description:
      'Read a bounded page of a previously returned large MCP result. Use its exact resultId and nextOffset; offsets count UTF-16 characters in the stored JSON text. Available only during this task. Does not contact the MCP server or rerun the source tool.',
    parameters: parameters(
      {
        resultId: { type: 'string', pattern: '^mcp-result:[a-f0-9-]{36}$' },
        offset: { type: 'integer', minimum: 0 },
        maxChars: { type: 'integer', minimum: 256, maximum: 6000 },
      },
      ['resultId'],
    ),
  },
  {
    name: 'mcp_search_result',
    description:
      'Search the full stored JSON text of a large MCP result for a literal phrase. Returns bounded matching snippets and offsets for mcp_read_result. Pass nextOffset to continue searching. Available only during this task; never reruns the source tool.',
    parameters: parameters(
      {
        resultId: { type: 'string', pattern: '^mcp-result:[a-f0-9-]{36}$' },
        query: { type: 'string', minLength: 1, maxLength: 256 },
        offset: { type: 'integer', minimum: 0 },
        maxMatches: { type: 'integer', minimum: 1, maximum: 12 },
        caseSensitive: { type: 'boolean' },
      },
      ['resultId', 'query'],
    ),
  },
]

/** Names only: checking a skill requirement never initializes a connection or executes a tool. */
export const GENERAL_AGENT_HOST_TOOL_NAMES: readonly string[] = Object.freeze([
  ...definitions.map(({ name }) => name),
  ...generalMemoryDefinitions.map(({ name }) => name),
  ...taskDefinitions.map(({ name }) => name),
  'delegate_task',
  ...CONNECTION_AGENT_TOOL_NAMES,
])

/** One client per turn keeps paged discovery and calls in the same MCP session. */
export function createGeneralAgentHostTools(
  directory: string,
  cwd: string,
  loadSettings: () => AiSettings,
  supportsImages = false,
  native?: PiTurn['hostTools'],
  options: {
    resultDirectory?: string
    servers?: readonly AgentMcpServer[]
    artifactChecks?: ArtifactCheckOptions
  } = {},
): NonNullable<PiTurn['hostTools']> & { close(): Promise<void> } {
  let client: GeneralAgentMcpClient | undefined
  let pendingClient: Promise<GeneralAgentMcpClient> | undefined
  let closed = false
  const configuredServers = options.servers?.map((server) => structuredClone(server))
  const resultDirectory = options.resultDirectory ?? directory
  const getClient = async (signal: AbortSignal) => {
    pendingClient ??= (async () => {
      const servers = configuredServers ?? (await readAgentMcpServers(directory))
      if (closed) throw new Error('General Agent tools expired when their task finished.')
      client = new GeneralAgentMcpClient(servers, cwd, resultDirectory)
      return client
    })().catch((error: unknown) => {
      pendingClient = undefined
      throw error
    })
    const active = await pendingClient
    signal.throwIfAborted()
    if (closed) throw new Error('General Agent tools expired when their task finished.')
    return active
  }
  const registry = new ToolRegistry([...definitions, ...(native?.definitions ?? [])])
  const nativeNames = new Set(native?.definitions.map((tool) => tool.name) ?? [])
  return {
    definitions: registry.list(),
    async execute({ id, name, input }, signal) {
      signal.throwIfAborted()
      if (closed) throw new Error('General Agent tools expired when their task finished.')
      registry.get(name)
      if (nativeNames.has(name)) return native!.execute({ id, name, input }, signal)
      switch (name) {
        case 'check_output': {
          const path = await authorizedArtifact({ base: cwd, roots: [cwd] }, input.path)
          const checkSignal = AbortSignal.any([signal, AbortSignal.timeout(45_000)])
          const snapshot = await readArtifactSnapshot(cwd, path, true, checkSignal)
          const format = await checkArtifactFormat(path, snapshot, {
            ...options.artifactChecks,
            signal: checkSignal,
          })
          await authorizedArtifact({ base: cwd, roots: [cwd] }, path)
          if (artifactSourceStamp(await lstat(path)) !== snapshot.sourceStamp)
            throw new Error('Output changed during the check. Check its current version again.')
          checkSignal.throwIfAborted()
          return JSON.stringify({
            path,
            fingerprint: snapshot.fingerprint,
            checks: [{ kind: 'readable', status: 'passed' }, ...(format ? [format] : [])],
          })
        }
        case 'record_output': {
          const path = await authorizedArtifact({ base: cwd, roots: [cwd] }, input.path)
          const info = await lstat(path)
          signal.throwIfAborted()
          if (!info.isFile() || info.nlink !== 1)
            throw new Error('Choose a regular local output file.')
          return JSON.stringify({ path, recorded: true })
        }
        case 'web_search': {
          const limit = Number(input.maxResults ?? 5)
          const response = await webSearch(
            String(input.query),
            limit,
            searchOptionsFromSettings(loadSettings()),
            signal,
          )
          signal.throwIfAborted()
          if (response.method === 'error') throw new Error(response.error || 'Web search failed.')
          return JSON.stringify({
            method: response.method,
            results: response.results
              .filter(({ url }) => url.length <= 4096)
              .slice(0, limit)
              .map(({ title, url, snippet }) => ({
                title: title.slice(0, 250),
                url,
                snippet: snippet.slice(0, 800),
              })),
          })
        }
        case 'web_fetch':
          return JSON.stringify(
            await fetchPublicPage(String(input.url), Number(input.maxChars ?? 6000), signal),
          )
        case 'mcp_list_tools':
        case 'mcp_call_tool': {
          const mcp = await getClient(signal)
          signal.throwIfAborted()
          if (name === 'mcp_list_tools') {
            if (input.server === undefined) {
              if (
                input.cursor !== undefined ||
                input.tool !== undefined ||
                input.schemaOffset !== undefined
              )
                throw new Error('Supply the server name to look up tools or use a cursor.')
              const servers = mcp.listServers()
              return JSON.stringify(
                servers.length
                  ? { servers }
                  : {
                      servers,
                      message:
                        'No MCP servers configured. Open Settings → Integrations → General Agent MCP servers.',
                    },
              )
            }
            return JSON.stringify(
              await mcp.listTools(
                String(input.server),
                input.cursor as string | undefined,
                signal,
                input.tool as string | undefined,
                input.schemaOffset as number | undefined,
              ),
            )
          }
          let savedText: string | undefined
          const { images, ...receipt } = await mcp.callTool(
            String(input.server),
            String(input.tool),
            input.arguments as Record<string, unknown>,
            signal,
            supportsImages,
            (json) => {
              savedText = json
            },
          )
          const text = JSON.stringify(receipt)
          if (receipt.isError) throw new Error(text)
          return { text, images, ...(savedText ? { savedText } : {}) }
        }
        case 'mcp_read_result':
          if (!client) throw new Error('No MCP results are available in this task.')
          return JSON.stringify(
            await client.readResult(
              {
                resultId: input.resultId,
                offset: input.offset,
                maxChars: input.maxChars,
              },
              signal,
            ),
          )
        case 'mcp_search_result':
          if (!client) throw new Error('No MCP results are available in this task.')
          return JSON.stringify(
            await client.searchResult(
              {
                resultId: input.resultId,
                query: input.query,
                offset: input.offset,
                maxMatches: input.maxMatches,
                caseSensitive: input.caseSensitive,
              },
              signal,
            ),
          )
        default:
          throw new Error('Unknown General Agent tool.')
      }
    },
    async close() {
      closed = true
      await pendingClient?.catch(() => undefined)
      await client?.close()
    },
  }
}
