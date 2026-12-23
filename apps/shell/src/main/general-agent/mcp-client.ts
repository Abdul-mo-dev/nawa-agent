import type { Region } from './computer-image'
import {
  checkHcuRuntime,
  computerEnvironment,
  inspectComputerCall,
  permitsTool,
} from './computer-use'
import { redactor, sanitizeResult } from './mcp-secrets'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { SseError, SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  CompatibilityCallToolResultSchema,
  ErrorCode,
  McpError,
  ToolListChangedNotificationSchema,
} from '@modelcontextprotocol/sdk/types.js'
import type { CompatibilityCallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import {
  DEFAULT_AGENT_MCP_CALL_TIMEOUT_MS,
  DEFAULT_AGENT_MCP_CONNECT_TIMEOUT_MS,
  type AgentMcpServer,
} from './mcp-config'
import { McpResultStore } from './mcp-results'

const RESULT_CHARS = 6_000
const PAGE_CHARS = 3_200

type ServerPage = { id: string; tools: Tool[]; nextCursor?: string; version: number }
type ConnectionTransport = StdioClientTransport | StreamableHTTPClientTransport | SSEClientTransport
export type Connection = {
  client: Client
  transport: ConnectionTransport
  ready: Promise<void>
  callTimeout: number
  lifecycle: { closed: boolean; catalogVersion: number }
  borrowed?: boolean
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
  result: CompatibilityCallToolResult,
  includeImages: boolean,
  results: McpResultStore,
  clean: (text: string) => string,
  signal?: AbortSignal,
  retainText?: (text: string) => void,
  desktop = false,
  region?: Region,
) {
  const images: ModelImage[] = []
  let remaining = IMAGE_BUDGET
  const binary = new Set<string>()
  const rawContent = 'content' in result && Array.isArray(result.content) ? result.content : []
  const adjusted = new Map<
    string,
    Awaited<ReturnType<typeof import('./computer-image').computerImage>>
  >()
  if (includeImages && desktop) {
    let count = 0
    for (const item of rawContent) {
      if (
        item.type !== 'image' ||
        ++count > 2 ||
        (!region && item.data.length <= (IMAGE_BUDGET * 4) / 3) ||
        !supportedRaster(item.mimeType, item.data)
      )
        continue
      signal?.throwIfAborted()
      try {
        const { computerImage } = await import('./computer-image')
        adjusted.set(item.data, await computerImage(item.data, region, IMAGE_BUDGET))
      } catch {
        adjusted.set(item.data, undefined)
      }
    }
  }
  const content = rawContent.map((item) => {
    switch (item.type) {
      case 'text':
        return { type: item.type, text: item.text }
      case 'resource_link':
        return {
          type: item.type,
          uri: item.uri,
          name: item.name,
          ...(item.title ? { title: item.title } : {}),
          ...(item.description ? { description: item.description } : {}),
          mimeType: item.mimeType,
        }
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
        const preview = adjusted.get(item.data)
        if (preview && images.length < 2 && preview.bytes <= remaining) {
          images.push({ type: 'image', mimeType: 'image/jpeg', data: preview.data })
          remaining -= preview.bytes
          return {
            type: item.type,
            mimeType: 'image/jpeg',
            attached: true,
            sourceRegion: preview.transform,
          }
        }
        if (region)
          return {
            type: item.type,
            mimeType: item.mimeType,
            binaryOmitted: true,
            reason: 'Invalid or unsupported screenshot region.',
          }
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
  const isError = 'isError' in result && result.isError === true
  const view: {
    isError: boolean
    content: typeof content
    structuredContent?: unknown
    toolResult?: unknown
  } = { isError, content }
  if ('structuredContent' in result && result.structuredContent !== undefined)
    view.structuredContent = result.structuredContent
  // Older MCP servers can return a compatibility toolResult instead of content blocks.
  if ('toolResult' in result && result.toolResult !== undefined) view.toolResult = result.toolResult
  const json = JSON.stringify(
    sanitizeResult(view, (text) => (binary.has(text) ? '[binary omitted]' : clean(text))),
    (_, value: unknown) => {
      if (typeof value !== 'string') return value
      if (binary.has(value)) return '[binary omitted]'
      return value.replace(/data:(?:image|audio)\/[\w.+-]+;base64,[\w+/=]+/gi, '[binary omitted]')
    },
  )
  signal?.throwIfAborted()
  const reference = json.length > RESULT_CHARS ? await results.save(json, signal) : undefined
  if (reference?.stored && !desktop) retainText?.(json)
  const text =
    json.length <= RESULT_CHARS
      ? (JSON.parse(json) as typeof view)
      : {
          isError,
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
  const httpFailure = (status: number) => {
    const detail = status >= 300 && status < 400 ? ' (redirect declined)' : ''
    return new Error(`${prefix}: HTTP ${status}${detail}.`)
  }
  if (error instanceof StreamableHTTPError && typeof error.code === 'number')
    return httpFailure(error.code)
  if (error instanceof SseError && typeof error.code === 'number' && error.code > 0)
    return httpFailure(error.code)
  if (error instanceof Error) {
    const status = /^Error POSTing to endpoint \(HTTP (\d{3})\)/.exec(error.message)
    if (status) return httpFailure(Number(status[1]))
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
  private readonly revoked = new Set<string>()
  private readonly actions = new Map<string, number>()
  private readonly inUse = new Set<string>()
  private readonly discoveryPages = new Map<string, { id: string; cursor: string }>()
  private readonly observations = new Set<string>()
  private readonly opening = new Map<string, Promise<Connection>>()
  private readonly redactors = new Map<string, (text: string) => string>()
  onAcquire?: (server: AgentMcpServer, signal: AbortSignal) => Promise<Connection | undefined>
  onComputerConnected?: () => void
  onRelease?: () => Promise<void>
  onCatalog?: (server: AgentMcpServer, tools: Tool[], reset: boolean) => void
  private requireServer(name: string) {
    this.stopped.signal.throwIfAborted()
    const server = this.servers.find((item) => item.name === name)
    if (!server) throw new Error('Unknown MCP server. Use a name from the configured server list.')
    if (this.revoked.has(name))
      throw new Error('MCP access stopped. Start a new task to use this server.')
    return server
  }
  private async failed(
    name: string,
    operation: string,
    entry: Connection,
    error: unknown,
  ): Promise<never> {
    if (
      error instanceof StreamableHTTPError &&
      error.code === 404 &&
      entry.transport instanceof StreamableHTTPClientTransport &&
      entry.transport.sessionId
    ) {
      if (this.connections.get(name) === entry) this.connections.delete(name)
      await entry.client.close().catch(() => {})
      throw new Error(
        'MCP session expired. Discover tools again. Verify any previous action before retrying.',
      )
    }
    throw transportError(name, operation, error)
  }
  async revoke(name: string) {
    this.revoked.add(name)
    const current = this.connections.get(name)
    this.connections.delete(name)
    if (current && !current.borrowed) await this.disconnect(current)
  }
  private async disconnect(entry: Connection) {
    entry.lifecycle.closed = true
    const { transport, client } = entry
    if (transport instanceof StreamableHTTPClientTransport && transport.sessionId)
      await transport.terminateSession().catch(() => {})
    await client.close().catch(() => {})
  }

  constructor(
    servers: readonly AgentMcpServer[],
    private readonly cwd: string,
    resultDirectory = join(tmpdir(), 'nawa-general-agent'),
    private readonly borrow?: (server: AgentMcpServer) => Connection | undefined,
  ) {
    this.servers = servers.map((server) => structuredClone(server))
    this.results = new McpResultStore(resultDirectory)
    for (const server of servers) this.redactors.set(server.name, redactor(server))
  }

  searchTools(query: string) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return this.servers
      .filter((server) => !this.revoked.has(server.name))
      .flatMap((server) =>
        (server.catalog ?? [])
          .filter((tool) =>
            words.some((word) =>
              (tool.name + ' ' + tool.description + ' ' + server.name).toLowerCase().includes(word),
            ),
          )
          .map((tool) => ({ server: server.name, ...tool })),
      )
      .slice(0, 12)
  }

  listServers() {
    return this.servers
      .filter((server) => !this.revoked.has(server.name))
      .map((server) => ({
        ...(server.catalog?.length && {
          tools: server.catalog.slice(0, 6).map((tool) => tool.name),
        }),
        name: server.name,
        ...(server.desktop && { category: 'desktop', requiresObservation: true }),
        ...(server.computer && {
          category: server.desktop ? 'desktop' : 'browser',
          engine: server.computer.engine,
          guidance: {
            cua: 'Use list_windows and get_window_state first. Use current element tokens in selected apps. For run_steps use explicit {tool,args} items.',
            playwright:
              'Use browser_snapshot for current targets. This isolated browser has a separate sign-in.',
            hcu: 'Dedicated desktop only. Use AX apps, observe or find before act. Use GUI screenshot or zoom for visual checks.',
            windows: 'Check the visible desktop using Snapshot or Screenshot first.',
            terminator:
              'Check get_window_tree first. For execute_sequence supply only steps with tool_name and arguments.',
          }[server.computer.engine],
          backgroundOnly: server.computer.background,
          remaining: server.computer.limit - (this.actions.get(server.name) ?? 0),
          ...(server.computer.apps.length && { applications: server.computer.apps }),
        }),
        ...('command' in server && server.autoLaunch === false && !this.borrow?.(server)
          ? { launchRequired: 'Start this server in Settings before using its tools.' }
          : {}),
      }))
  }

  /** Expose an initialized session to task clients while keeping their result stores separate. */
  shareConnection(name: string): Connection | undefined {
    const entry = this.connections.get(name)
    if (entry && !entry.lifecycle.closed) return entry
  }

  private signal(signal?: AbortSignal, timeout = DEFAULT_AGENT_MCP_CALL_TIMEOUT_MS) {
    return AbortSignal.any([
      this.stopped.signal,
      AbortSignal.timeout(timeout),
      ...(signal ? [signal] : []),
    ])
  }

  private async connection(name: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const pending = this.opening.get(name)
    if (pending) {
      const connection = await pending
      signal?.throwIfAborted()
      this.requireServer(name)
      return connection
    }
    const opening = this.connect(name, signal)
    this.opening.set(name, opening)
    try {
      return await opening
    } finally {
      this.opening.delete(name)
    }
  }

  private async connect(name: string, signal?: AbortSignal): Promise<Connection> {
    const config = this.requireServer(name)
    const connectTimeout = config.connectTimeoutMs ?? DEFAULT_AGENT_MCP_CONNECT_TIMEOUT_MS
    const callTimeout = config.callTimeoutMs ?? DEFAULT_AGENT_MCP_CALL_TIMEOUT_MS
    const connectSignal = this.signal(signal, connectTimeout)
    connectSignal.throwIfAborted()
    let entry = this.connections.get(name)
    if (entry?.lifecycle.closed) {
      this.connections.delete(name)
      entry = undefined
    }
    if (!entry) {
      const shared = this.onAcquire
        ? await this.onAcquire(config, connectSignal)
        : this.borrow?.(config)
      this.requireServer(name)
      connectSignal.throwIfAborted()
      if (shared) {
        entry = { ...shared, page: undefined, borrowed: true }
        this.connections.set(name, entry)
      }
    }
    if (!entry) {
      if ('command' in config && config.autoLaunch === false)
        throw new Error(`MCP server ${name} must be launched from Settings first.`)
      const client = new Client({ name: 'nawa-general-agent', version: '1' })
      const lifecycle = { closed: false, catalogVersion: 0 }
      // Some servers announce a changed catalog even without advertising the capability.
      client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
        lifecycle.catalogVersion++
      })
      if (
        process.platform === 'win32' &&
        config.computer?.engine === 'hcu' &&
        'command' in config &&
        config.args?.[0] === 'mcp'
      )
        await checkHcuRuntime(config.command)
      const environment = config.computer ? await computerEnvironment(config.computer) : undefined
      if (connectSignal.aborted || this.revoked.has(name)) {
        await environment?.cleanup?.()
        connectSignal.throwIfAborted()
        this.requireServer(name)
      }
      const transport: ConnectionTransport =
        'url' in config
          ? config.transport === 'sse'
            ? new SSEClientTransport(new URL(config.url), {
                redirectPolicy: 'same-origin',
                requestInit: { headers: config.headers },
              })
            : new StreamableHTTPClientTransport(new URL(config.url), {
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
              env: environment ? { ...config.env, ...environment.env } : config.env,
              cwd: config.cwd ?? this.cwd,
              stderr: 'ignore',
            })
      const disconnect = () => {
        void client.close().catch(() => {})
      }
      let abortListener: (() => void) | undefined
      const aborted = new Promise<never>((_, reject) => {
        abortListener = () => {
          disconnect()
          reject(connectSignal.reason ?? new DOMException('Aborted', 'AbortError'))
        }
        if (connectSignal.aborted) abortListener()
        else connectSignal.addEventListener('abort', abortListener, { once: true })
      })
      const ready = Promise.race([
        // A failed spawn may never emit onclose.
        client.connect(transport, { signal: connectSignal, timeout: connectTimeout }),
        aborted,
      ])
        .catch(async (error: unknown) => {
          await environment?.cleanup?.()
          throw error
        })
        .finally(() => {
          if (abortListener) connectSignal.removeEventListener('abort', abortListener)
        })
      entry = { client, transport, ready, callTimeout, lifecycle }
      this.connections.set(name, entry)
      client.onclose = () => {
        void environment?.cleanup?.()
        lifecycle.closed = true
        if (this.connections.get(name)?.client === client) this.connections.delete(name)
      }
    }
    try {
      await entry.ready
    } catch (error) {
      if (this.connections.get(name) === entry) this.connections.delete(name)
      if (!entry.borrowed) await entry.client.close().catch(() => {})
      throw transportError(name, 'connection', error)
    }
    connectSignal.throwIfAborted()
    this.requireServer(name)
    if (config.desktop || config.computer) this.onComputerConnected?.()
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
    const server = this.requireServer(name)
    if (tool && !permitsTool(server, tool)) throw new Error('Tool is disabled for this agent.')
    const entry = await this.connection(name, signal)
    let page = entry.page?.version === entry.lifecycle.catalogVersion ? entry.page : undefined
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
      if (cursor !== undefined && (!page?.nextCursor || cursor !== 'server:' + page.id))
        throw new Error('Invalid MCP tool cursor.')
      const version = entry.lifecycle.catalogVersion
      const result = await entry.client
        .listTools(cursor ? { cursor: page!.nextCursor } : {}, {
          signal: this.signal(signal, entry.callTimeout),
          timeout: entry.callTimeout,
        })
        .catch((error: unknown) => this.failed(name, 'tool discovery', entry, error))
      const clean = this.redactors.get(name)!
      const tools = result.tools
        .filter((tool) => permitsTool(server, tool.name))
        .map((tool) => ({
          ...tool,
          name: clean(tool.name),
          title: tool.title && clean(tool.title),
          description: tool.description && clean(tool.description),
          inputSchema: JSON.parse(
            JSON.stringify(tool.inputSchema, (_, value) =>
              typeof value === 'string' ? clean(value) : value,
            ),
          ),
        }))
      server.catalog = [
        ...(cursor ? (server.catalog ?? []) : []),
        ...tools.map((tool) => ({ name: tool.name, description: tool.description?.slice(0, 300) })),
      ].slice(0, 512)
      this.onCatalog?.(server, tools, !cursor)
      page = { id: randomUUID(), tools, nextCursor: result.nextCursor, version }
      entry.page = page
    }
    let chars = 0
    const tools = []
    for (; offset < page.tools.length; offset++) {
      const current = page.tools[offset]
      if (tool && current.name !== tool) continue
      const summary = {
        name: current.name,
        ...(current.title ? { title: current.title.slice(0, 200) } : {}),
        description: current.description?.slice(0, 512),
      }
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
          ? `server:${page.id}`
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
    region?: Region,
  ) {
    const config = this.requireServer(server)
    if (
      region &&
      (!includeImages ||
        !(config.desktop || config.computer) ||
        ![region.x, region.y, region.width, region.height].every(Number.isSafeInteger) ||
        region.x < 0 ||
        region.y < 0 ||
        region.width < 1 ||
        region.height < 1)
    )
      throw new Error(
        'A screenshot region requires a vision model, a computer-use server and a valid rectangle.',
      )
    const { observation, cost } = inspectComputerCall(config, name, args ?? {})
    const controlled = !!(config.desktop || config.computer)
    if (controlled) {
      if (this.inUse.has(server))
        throw new Error('Wait for the previous computer action to finish.')
      if (config.desktop && this.observations.has(server) && !observation)
        throw new Error(
          'Observe the desktop after the last action before continuing. Request a snapshot or read the current window state.',
        )
      const count = (this.actions.get(server) ?? 0) + cost
      if (count > (config.computer?.limit ?? 50))
        throw new Error(
          'Computer action limit reached. Review the current state and start a new task.',
        )
      this.actions.set(server, count)
      this.inUse.add(server)
    }
    try {
      const entry = await this.connection(server, signal)
      this.requireServer(server)
      if (config.desktop && !observation) this.observations.add(server)
      const result = await entry.client
        .callTool({ name, arguments: args }, CompatibilityCallToolResultSchema, {
          signal: this.signal(signal, entry.callTimeout),
          timeout: entry.callTimeout,
        })
        .catch((error: unknown) => this.failed(server, 'tool call', entry, error))
      this.requireServer(server)
      const output = await modelResult(
        result,
        includeImages,
        this.results,
        this.redactors.get(server)!,
        this.signal(signal, entry.callTimeout),
        retainText,
        controlled,
        region,
      )
      this.requireServer(server)
      if (config.desktop && !output.isError && (observation || output.images?.length))
        this.observations.delete(server)
      return output
    } finally {
      this.inUse.delete(server)
    }
  }

  async discover(
    name: string,
    kind: 'resources' | 'prompts',
    cursor?: string,
    signal?: AbortSignal,
  ) {
    const config = this.requireServer(name)
    if (config.allowedTools || config.computer)
      throw new Error('Only explicitly permitted tools are available for this agent.')
    const entry = await this.connection(name, signal)
    const pageKey = name + '/' + kind
    const page = this.discoveryPages.get(pageKey)
    if (cursor !== undefined && cursor !== page?.id)
      throw new Error('Invalid MCP discovery cursor.')
    const params = cursor ? { cursor: page!.cursor } : {}
    const options = { signal: this.signal(signal, entry.callTimeout), timeout: entry.callTimeout }
    const caps = entry.client.getServerCapabilities()
    if (!caps?.[kind]) return { items: [] }
    try {
      const { items, cursor: remoteCursor } =
        kind === 'resources'
          ? await entry.client
              .listResources(params, options)
              .then((result) => ({ items: result.resources, cursor: result.nextCursor }))
          : await entry.client
              .listPrompts(params, options)
              .then((result) => ({ items: result.prompts, cursor: result.nextCursor }))
      const nextCursor = remoteCursor ? randomUUID() : undefined
      if (nextCursor && remoteCursor)
        this.discoveryPages.set(pageKey, { id: nextCursor, cursor: remoteCursor })
      else this.discoveryPages.delete(pageKey)
      const summaries = items.slice(0, 64).map((item) => ({
        name: item.name.slice(0, 160),
        description: item.description?.slice(0, 320),
        ...('uri' in item && { uri: String(item.uri).slice(0, 512) }),
      }))
      return sanitizeResult(
        { items: summaries, nextCursor, ...(items.length > 64 && { truncated: true }) },
        this.redactors.get(name)!,
      )
    } catch (error) {
      return this.failed(name, 'discovery', entry, error)
    }
  }

  readResult(input: Parameters<McpResultStore['read']>[0], signal?: AbortSignal) {
    return this.results.read(input, this.signal(signal))
  }

  searchResult(input: Parameters<McpResultStore['search']>[0], signal?: AbortSignal) {
    return this.results.search(input, this.signal(signal))
  }

  async close(): Promise<void> {
    const open = [...this.connections.values()].filter((entry) => !entry.borrowed)
    this.stopped.abort()
    this.connections.clear()
    await Promise.all([this.results.close(), ...open.map((entry) => this.disconnect(entry))])
    await this.onRelease?.()
  }
}
