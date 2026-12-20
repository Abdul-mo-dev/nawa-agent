import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js'
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import type { AgentMcpServer } from './mcp-config'
import { McpResultStore } from './mcp-results'

const CONNECT_TIMEOUT = 15_000
const CALL_TIMEOUT = 120_000
const RESULT_CHARS = 6_000
const PAGE_CHARS = 3_200

type ServerPage = { id: string; tools: Tool[]; nextCursor?: string }
type Connection = {
  client: Client
  transport: StdioClientTransport | StreamableHTTPClientTransport
  ready: Promise<void>
  page?: ServerPage
}

type ModelImage = { type: 'image'; mimeType: string; data: string }
const IMAGE_BUDGET = 2 * 1024 * 1024

function supportedRaster(mimeType: string, data: string) {
  // Only the signature is decoded here. The SDK already validates base64 and the caller caps its size.
  const signature = Buffer.from(data.slice(0, 24), 'base64').toString('hex')
  switch (mimeType) {
    case 'image/png':
      return signature.startsWith('89504e470d0a1a0a')
    case 'image/jpeg':
      return signature.startsWith('ffd8ff')
    case 'image/webp':
      return signature.startsWith('52494646') && signature.slice(16, 24) === '57454250'
    case 'image/gif':
      return signature.startsWith('474946383761') || signature.startsWith('474946383961')
    default:
      return false
  }
}

async function modelResult(
  result: CallToolResult,
  includeImages: boolean,
  results: McpResultStore,
  signal?: AbortSignal,
  retainText?: (text: string) => void,
) {
  const images: ModelImage[] = []
  let remaining = IMAGE_BUDGET
  const binary = new Set<string>()
  const content = result.content.map((item) => {
    switch (item.type) {
      case 'text':
        return { type: item.type, text: item.text }
      case 'resource_link':
        return { type: item.type, uri: item.uri, name: item.name, mimeType: item.mimeType }
      case 'resource':
        if ('blob' in item.resource) binary.add(item.resource.blob)
        return {
          type: item.type,
          uri: item.resource.uri,
          mimeType: item.resource.mimeType,
          ...('text' in item.resource ? { text: item.resource.text } : { binaryOmitted: true }),
        }
      case 'image': {
        binary.add(item.data)
        if (!includeImages) return { type: item.type, mimeType: item.mimeType, binaryOmitted: true }
        const bytes =
          Math.floor((item.data.length * 3) / 4) -
          (item.data.endsWith('==') ? 2 : item.data.endsWith('=') ? 1 : 0)
        if (images.length >= 2 || bytes > remaining || !supportedRaster(item.mimeType, item.data))
          return {
            type: item.type,
            mimeType: item.mimeType,
            binaryOmitted: true,
            reason: 'Unsupported raster or image budget exceeded.',
          }
        remaining -= bytes
        images.push({ type: 'image', mimeType: item.mimeType, data: item.data })
        return { type: item.type, mimeType: item.mimeType, attached: true }
      }
      default:
        binary.add(item.data)
        return { type: item.type, mimeType: item.mimeType, binaryOmitted: true }
    }
  })
  const view = { isError: !!result.isError, content, structuredContent: result.structuredContent }
  const json = JSON.stringify(view, (_, value: unknown) => {
    if (typeof value !== 'string') return value
    if (binary.has(value)) return '[binary omitted]'
    return value.replace(/data:(?:image|audio)\/[\w.+-]+;base64,[\w+/=]+/gi, '[binary omitted]')
  })
  signal?.throwIfAborted()
  const reference = json.length > RESULT_CHARS ? await results.save(json, signal) : undefined
  if (reference?.stored) retainText?.(json)
  const text =
    json.length <= RESULT_CHARS
      ? (JSON.parse(json) as typeof view)
      : {
          isError: view.isError,
          truncated: true,
          totalCharacters: json.length,
          content: [{ type: 'text', text: json.slice(0, RESULT_CHARS) }],
          ...(reference?.stored
            ? {
                resultId: reference.resultId,
                continuation: {
                  readTool: 'mcp_read_result',
                  searchTool: 'mcp_search_result',
                  offset: RESULT_CHARS,
                  message:
                    'This preview is truncated. Read further JSON text or search the full result using this task-owned resultId. Offsets count UTF-16 characters. The result expires when the task finishes.',
                },
              }
            : {
                continuationUnavailable:
                  reference && !reference.stored ? reference.reason : 'storage-unavailable',
                message:
                  'This preview is truncated and the full result could not be retained. Request a smaller range or use the source tool’s search/pagination parameters. The original tool status above is unchanged.',
              }),
        }
  return { ...text, ...(images.length ? { images } : {}) }
}

function transportError(server: string, operation: string, error: unknown) {
  // SDK error messages may quote request URLs, remote error bodies or local command arguments.
  const prefix = `MCP ${operation} failed for ${server}`
  if (error instanceof StreamableHTTPError && typeof error.code === 'number') {
    const detail = error.code >= 300 && error.code < 400 ? ' (redirect declined)' : ''
    return new Error(`${prefix}: HTTP ${error.code}${detail}.`)
  }
  if (error instanceof McpError) {
    if (error.code === ErrorCode.RequestTimeout) return new Error(`${prefix}: request timed out.`)
    return new Error(`${prefix}: protocol error ${error.code}.`)
  }
  if (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name))
    return new Error(`${prefix}: request cancelled or timed out.`)
  const code = (error as NodeJS.ErrnoException | null)?.code
  if (code && ['ENOENT', 'EACCES', 'ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT'].includes(code))
    return new Error(`${prefix}: ${code}.`)
  return new Error(`${prefix}. Check its connection and configuration.`)
}

/** One per turn. Creating the client or listing configured names never starts a process or contacts a server. */
export class GeneralAgentMcpClient {
  private readonly connections = new Map<string, Connection>()
  private readonly stopped = new AbortController()
  private readonly results: McpResultStore
  private readonly servers: AgentMcpServer[]

  constructor(
    servers: readonly AgentMcpServer[],
    private readonly cwd: string,
    resultDirectory = join(tmpdir(), 'nawa-general-agent'),
  ) {
    this.servers = servers.map((server) => structuredClone(server))
    this.results = new McpResultStore(resultDirectory)
  }

  listServers() {
    return this.servers.map(({ name }) => ({ name }))
  }

  private signal(signal?: AbortSignal, timeout = CALL_TIMEOUT) {
    return AbortSignal.any([
      this.stopped.signal,
      AbortSignal.timeout(timeout),
      ...(signal ? [signal] : []),
    ])
  }

  private async connection(name: string, signal?: AbortSignal): Promise<Connection> {
    const connectSignal = this.signal(signal, CONNECT_TIMEOUT)
    connectSignal.throwIfAborted()
    let entry = this.connections.get(name)
    if (!entry) {
      const config = this.servers.find((server) => server.name === name)
      if (!config)
        throw new Error('Unknown MCP server. Use a name from the configured server list.')
      const client = new Client({ name: 'nawa-general-agent', version: '1' })
      const transport =
        'url' in config
          ? new StreamableHTTPClientTransport(new URL(config.url), {
              redirectPolicy: 'same-origin',
              requestInit: { headers: config.headers },
              // The protocol's session DELETE has no RequestOptions; bound cleanup independently.
              fetch: (input, init) =>
                init?.method === 'DELETE'
                  ? fetch(input, {
                      ...init,
                      signal: AbortSignal.any([
                        AbortSignal.timeout(1600),
                        ...(init.signal ? [init.signal] : []),
                      ]),
                    })
                  : fetch(input, init),
            })
          : new StdioClientTransport({
              command: config.command,
              args: config.args,
              env: config.env,
              cwd: this.cwd,
              stderr: 'ignore',
            })
      const disconnect = () => {
        void client.close().catch(() => {})
      }
      connectSignal.addEventListener('abort', disconnect, { once: true })
      const ready = client
        .connect(transport, { signal: connectSignal, timeout: CONNECT_TIMEOUT })
        .finally(() => connectSignal.removeEventListener('abort', disconnect))
      entry = { client, transport, ready }
      this.connections.set(name, entry)
      client.onclose = () => {
        if (this.connections.get(name)?.client === client) this.connections.delete(name)
      }
    }
    try {
      await entry.ready
    } catch (error) {
      if (this.connections.get(name) === entry) this.connections.delete(name)
      await entry.client.close().catch(() => {})
      throw transportError(name, 'connection', error)
    }
    connectSignal.throwIfAborted()
    return entry
  }

  async listTools(
    name: string,
    cursor?: string,
    signal?: AbortSignal,
    tool?: string,
    schemaOffset = 0,
  ) {
    if (!Number.isSafeInteger(schemaOffset) || schemaOffset < 0 || (schemaOffset > 0 && !tool)) {
      throw new Error('A schema offset must be a nonnegative integer for an exact tool name.')
    }
    const entry = await this.connection(name, signal)
    let page = entry.page
    let offset = 0
    if (cursor?.startsWith('page:')) {
      const [, id, index] = cursor.split(':')
      offset = Number(index)
      if (
        !page ||
        page.id !== id ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset >= page.tools.length
      ) {
        throw new Error('MCP catalog page expired. List tools again without a cursor.')
      }
    } else if (!page || cursor || !tool || !page.tools.some((item) => item.name === tool)) {
      if (cursor !== undefined && !cursor.startsWith('server:'))
        throw new Error('Invalid MCP tool cursor.')
      const result = await entry.client
        .listTools(cursor ? { cursor: cursor.slice(7) } : {}, {
          signal: this.signal(signal),
          timeout: CALL_TIMEOUT,
        })
        .catch((error: unknown) => {
          throw transportError(name, 'tool discovery', error)
        })
      page = { id: randomUUID(), tools: result.tools, nextCursor: result.nextCursor }
      entry.page = page
    }
    let chars = 0
    const tools = []
    for (; offset < page.tools.length; offset++) {
      const current = page.tools[offset]
      if (tool && current.name !== tool) continue
      const summary = { name: current.name, description: current.description?.slice(0, 512) }
      const schema = JSON.stringify(current.inputSchema)
      const size = JSON.stringify(summary).length + schema.length
      let item
      if (size <= PAGE_CHARS) {
        item = { ...summary, inputSchema: current.inputSchema }
      } else if (tool) {
        if (schemaOffset >= schema.length)
          throw new Error('Schema offset exceeds the tool schema length.')
        const end = Math.min(schemaOffset + PAGE_CHARS - 640, schema.length)
        item = {
          ...summary,
          schemaOffset,
          schemaJson: schema.slice(schemaOffset, end),
          ...(end < schema.length ? { nextSchemaOffset: end } : {}),
        }
      } else {
        item = {
          ...summary,
          schemaCharacters: schema.length,
          hint: 'Pass this exact tool name to read its schema.',
        }
      }
      const length = JSON.stringify(item).length
      if (tools.length && chars + length > PAGE_CHARS) break
      tools.push(item)
      chars += length
      if (tool) return { tools }
    }
    const nextCursor =
      offset < page.tools.length
        ? `page:${page.id}:${offset}`
        : page.nextCursor
          ? `server:${page.nextCursor}`
          : undefined
    return { tools, ...(nextCursor ? { nextCursor } : {}) }
  }

  async callTool(
    server: string,
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
    includeImages = false,
    retainText?: (text: string) => void,
  ) {
    const entry = await this.connection(server, signal)
    // The SDK's default CallToolResultSchema has content blocks; its type also includes a legacy optional schema.
    const result = await entry.client
      .callTool({ name, arguments: args }, undefined, {
        signal: this.signal(signal),
        timeout: CALL_TIMEOUT,
      })
      .catch((error: unknown) => {
        throw transportError(server, 'tool call', error)
      })
    return modelResult(
      result as CallToolResult,
      includeImages,
      this.results,
      this.signal(signal),
      retainText,
    )
  }

  readResult(input: Parameters<McpResultStore['read']>[0], signal?: AbortSignal) {
    return this.results.read(input, this.signal(signal))
  }

  searchResult(input: Parameters<McpResultStore['search']>[0], signal?: AbortSignal) {
    return this.results.search(input, this.signal(signal))
  }

  async close(): Promise<void> {
    const open = [...this.connections.values()]
    this.stopped.abort()
    this.connections.clear()
    await Promise.all([
      this.results.close(),
      ...open.map(async ({ client, transport }) => {
        if (transport instanceof StreamableHTTPClientTransport && transport.sessionId)
          await transport.terminateSession().catch(() => {})
        await client.close().catch(() => {})
      }),
    ])
  }
}
