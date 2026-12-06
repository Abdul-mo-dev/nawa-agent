import { searchOptionsFromSettings, webSearch } from '@nawa/ai-search'
import type { AiSettings } from '@nawa/ai-provider'
import { fetchPublicPage } from '@nawa/electron-utils/public-page'
import { GeneralAgentMcpClient } from './mcp-client'
import { readAgentMcpServers } from './mcp-config'
import type { PiTurn } from './pi'
import { ToolRegistry } from '../tools/registry'

function parameters(properties: Record<string, object>, required: string[] = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}

const server = { type: 'string', minLength: 1, maxLength: 128 }
const definitions = [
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
      'Invoke a discovered tool on a configured MCP server. Use its exact name and input schema.',
    parameters: parameters(
      {
        server,
        tool: { type: 'string', minLength: 1 },
        arguments: { type: 'object', additionalProperties: true },
      },
      ['server', 'tool', 'arguments'],
    ),
  },
]

/** One client per turn keeps paged discovery and calls in the same MCP session. */
export function createGeneralAgentHostTools(
  directory: string,
  cwd: string,
  loadSettings: () => AiSettings,
  supportsImages = false,
  native?: PiTurn['hostTools'],
): NonNullable<PiTurn['hostTools']> & { close(): Promise<void> } {
  let client: GeneralAgentMcpClient | undefined
  const registry = new ToolRegistry([...definitions, ...(native?.definitions ?? [])])
  const nativeNames = new Set(native?.definitions.map((tool) => tool.name) ?? [])
  return {
    definitions: registry.list(),
    async execute({ id, name, input }, signal) {
      signal.throwIfAborted()
      registry.get(name)
      if (nativeNames.has(name)) return native!.execute({ id, name, input }, signal)
      switch (name) {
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
          if (!client) client = new GeneralAgentMcpClient(await readAgentMcpServers(directory), cwd)
          signal.throwIfAborted()
          if (name === 'mcp_list_tools') {
            if (input.server === undefined) {
              if (
                input.cursor !== undefined ||
                input.tool !== undefined ||
                input.schemaOffset !== undefined
              )
                throw new Error('Supply the server name to look up tools or use a cursor.')
              const servers = client.listServers()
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
              await client.listTools(
                String(input.server),
                input.cursor as string | undefined,
                signal,
                input.tool as string | undefined,
                input.schemaOffset as number | undefined,
              ),
            )
          }
          const { images, ...receipt } = await client.callTool(
            String(input.server),
            String(input.tool),
            input.arguments as Record<string, unknown>,
            signal,
            supportsImages,
          )
          const text = JSON.stringify(receipt)
          if (receipt.isError) throw new Error(text)
          return { text, images }
        }
        default:
          throw new Error('Unknown General Agent tool.')
      }
    },
    async close() {
      await client?.close()
    },
  }
}
