import { randomUUID } from 'node:crypto'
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
const definitions = (regions: boolean, servers?: readonly AgentMcpServer[]) => [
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
    name: 'web_search_detail',
    description:
      'Read the original search snippet by resultId without another network request. Follow nextOffset for longer text.',
    parameters: parameters(
      {
        resultId: { type: 'string', minLength: 1, maxLength: 64 },
        offset: { type: 'integer', minimum: 0 },
      },
      ['resultId'],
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
      'Use server "*" to list configured servers. For a live catalog use the exact server name and leave tool and cursor empty. Follow nextCursor until complete. Request tool by exact name for its schema and follow nextSchemaOffset. Use kind search with a query for cached matches only. Resources and prompts are metadata only.',
    parameters: parameters({
      server: servers ? { type: 'string', enum: ['*', ...servers.map((s) => s.name)] } : server,
      cursor: { type: 'string' },
      tool: { type: 'string' },
      schemaOffset: { type: 'integer', minimum: 0 },
      query: { type: 'string', maxLength: 120 },
      kind: { type: 'string', enum: ['tools', 'search', 'resources', 'prompts'] },
    }),
  },
  {
    name: 'mcp_call_tool',
    description:
      'Invoke a discovered MCP tool by exact name and schema. Use mcp_read_result or mcp_search_result for truncated results.' +
      (regions
        ? ' For screenshots imageRegion selects source pixels. Map coordinates back using sourceRegion.'
        : ''),
    parameters: parameters(
      {
        server,
        tool: { type: 'string', minLength: 1 },
        arguments: { type: 'object', additionalProperties: true },
        ...(servers?.some((s) => s.computer) && {
          requireConfirmation: {
            type: 'boolean',
            description:
              'Set true to request separate human review for a sensitive desktop action. This flag is handled by Nawa.',
          },
        }),
        ...(regions && {
          imageRegion: {
            type: 'object',
            properties: {
              x: { type: 'integer', minimum: 0 },
              y: { type: 'integer', minimum: 0 },
              width: { type: 'integer', minimum: 1 },
              height: { type: 'integer', minimum: 1 },
            },
            required: ['x', 'y', 'width', 'height'],
            additionalProperties: false,
          },
        }),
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
  ...definitions(false).map(({ name }) => name),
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
    trackMcp?: (client: GeneralAgentMcpClient) => void
    borrowMcp?: ConstructorParameters<typeof GeneralAgentMcpClient>[3]
  } = {},
): NonNullable<PiTurn['hostTools']> & { close(): Promise<void>; resetComputerEvidence(): void } {
  let client: GeneralAgentMcpClient | undefined
  let pendingClient: Promise<GeneralAgentMcpClient> | undefined
  // Each tool instance belongs to one task. Only this instance resolves its
  // random references. Retrieving a snippet never makes another network call.
  const searchResults = new Map<string, { title: string; url: string; snippet: string }>()
  let closed = false
  const configuredServers = options.servers?.map((server) => structuredClone(server))
  const resultDirectory = options.resultDirectory ?? directory
  const getClient = async (signal: AbortSignal) => {
    pendingClient ??= (async () => {
      const servers = configuredServers ?? (await readAgentMcpServers(directory))
      if (closed) throw new Error('General Agent tools expired when their task finished.')
      client = new GeneralAgentMcpClient(servers, cwd, resultDirectory, options.borrowMcp)
      options.trackMcp?.(client)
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
  const regions =
    supportsImages &&
    (configuredServers?.some((server) => server.desktop || server.computer) ?? true)
  const registry = new ToolRegistry([
    ...definitions(regions, configuredServers),
    ...(native?.definitions ?? []),
  ])
  const nativeNames = new Set(native?.definitions.map((tool) => tool.name) ?? [])
  return {
    definitions: registry.list(),
    resetComputerEvidence() {
      client?.resetComputerEvidence()
    },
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
          const results = response.results
            .filter(({ url }) => url.length <= 4096)
            .slice(0, limit)
            .map(({ title, url, snippet }) => ({ title: title.slice(0, 250), url, snippet }))
          const full = JSON.stringify({ method: response.method, results })
          if (full.length <= 1800) return full
          const previews = results.map((page) => {
            const snippet = page.snippet
              .replace(/\[([^\]\n]{1,160})\]\(https?:\/\/[^)\n]+\)/g, '$1')
              .replace(/\s+/g, ' ')
              .trim()
            if (snippet === page.snippet && snippet.length <= 360) return page
            const resultId = randomUUID()
            searchResults.set(resultId, page)
            return {
              ...page,
              resultId,
              truncated: true,
              snippet: snippet.length > 360 ? snippet.slice(0, 360) + '…' : snippet,
            }
          })
          if (!previews.some((page) => 'resultId' in page)) return full
          const savedText = JSON.stringify({
            method: response.method,
            results: previews.map((preview, index) => ({
              ...results[index],
              ...('resultId' in preview ? { resultId: preview.resultId } : {}),
            })),
          })
          return {
            savedText,
            text: JSON.stringify({
              method: response.method,
              results: previews,
              more: 'Use web_search_detail with resultId for the original snippet.',
            }),
          }
        }
        case 'web_search_detail': {
          const page = searchResults.get(String(input.resultId))
          if (!page) throw new Error('Search result is unavailable in this task.')
          const offset = Number(input.offset ?? 0)
          if (!Number.isSafeInteger(offset) || offset < 0 || offset > page.snippet.length)
            throw new Error('Invalid snippet offset.')
          const snippet = page.snippet.slice(offset, offset + 1600)
          const nextOffset = offset + snippet.length
          return JSON.stringify({
            ...page,
            snippet,
            offset,
            ...(nextOffset < page.snippet.length ? { nextOffset } : {}),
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
            // Some providers fill every optional field, even on first-page discovery.
            const cursor = input.cursor === '' ? undefined : (input.cursor as string | undefined)
            const tool = input.tool === '' ? undefined : (input.tool as string | undefined)
            const target = input.server === '*' ? undefined : (input.server as string | undefined)
            const query = typeof input.query === 'string' ? input.query.trim() : ''
            if (input.kind === 'search' || (input.server === undefined && query)) {
              if (!query || tool || input.schemaOffset)
                throw new Error('Supply a search query without a tool or schema offset.')
              const start = cursor?.match(/^search:(\d+)$/)
              if (cursor && !start) throw new Error('Invalid MCP search cursor.')
              const offset = Number(start?.[1] ?? 0)
              const matches = mcp.searchTools(query, target)
              if (!Number.isSafeInteger(offset) || offset > matches.length)
                throw new Error('Invalid MCP search offset.')
              const more = offset + 12 < matches.length
              return JSON.stringify({
                source: 'cache',
                matches: matches.slice(offset, offset + 12),
                total: matches.length,
                complete: !more,
                ...(more && { nextCursor: 'search:' + (offset + 12) }),
                hint: 'Cached matches only. Check the live catalog before concluding a tool is unavailable.',
              })
            }
            if (!target) {
              if (cursor !== undefined || tool !== undefined || (input.schemaOffset ?? 0) !== 0)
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
            if (input.kind === 'resources' || input.kind === 'prompts')
              return JSON.stringify(
                await mcp.discover(String(input.server), input.kind, cursor, signal),
              )
            return JSON.stringify(
              await mcp.listTools(
                String(input.server),
                cursor,
                signal,
                tool,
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
            input.imageRegion as import('./computer-image').Region | undefined,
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
      searchResults.clear()
      await pendingClient?.catch(() => undefined)
      await client?.close()
    },
  }
}
