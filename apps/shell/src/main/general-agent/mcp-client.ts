import { engines, deskDiveTools } from '../../shared/computer-use'
import { ComputerEvidence } from './computer-evidence'
import type { Region } from './computer-image'
import {
  describeCuaTool,
  describeDeskDiveTool,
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

type ServerPage = {
  id: string
  tools: Tool[]
  version: number
  nextCursor?: string
  continued: boolean
  seen: Set<string>
}
const MAX_CATALOG_TOOLS = 512
const MAX_UPSTREAM_PAGES = 32
const MAX_CATALOG_CHARS = 4 * 1024 * 1024
export type McpCatalog = {
  tools: { name: string; description?: string }[]
  checked: number
  complete: boolean
}
type ConnectionTransport = StdioClientTransport | StreamableHTTPClientTransport | SSEClientTransport
export type Connection = {
  client: Client
  transport: ConnectionTransport
  ready: Promise<void>
  callTimeout: number
  lifecycle: { closed: boolean; catalogVersion: number; deskDiveActive?: boolean }
  borrowed?: boolean
  borrowedVersion?: number
  page?: ServerPage
}

function isHandoff(metadata: unknown) {
  const status = metadata as
    { state?: string; supervision?: { review?: { local_resume_required?: boolean } } } | undefined
  return (
    status?.state === 'reviewing' ||
    status?.state === 'paused' ||
    status?.supervision?.review?.local_resume_required === true
  )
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
  validateImage = false,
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
        (!validateImage && !region && item.data.length <= (IMAGE_BUDGET * 4) / 3) ||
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
        if (region || validateImage)
          return {
            type: item.type,
            mimeType: item.mimeType,
            binaryOmitted: true,
            reason: 'Invalid or unsupported screenshot or region.',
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
  private readonly discoveryPages = new Map<
    string,
    {
      id: string
      cursor?: string
      items: { name: string; description?: string; uri?: string }[]
      connection: Connection
    }
  >()
  private readonly evidence = new ComputerEvidence()
  private evidenceServer?: string
  private readonly observations = new Set<string>()
  private readonly opening = new Map<string, Promise<Connection>>()
  private readonly redactors = new Map<string, (text: string) => string>()
  availability?: (server: AgentMcpServer) => {
    availability: 'busy' | 'another-conversation' | 'launch-required' | 'connected' | 'on-demand'
    reason?: string
    launchRequired?: string
  }
  onAcquire?: (server: AgentMcpServer, signal: AbortSignal) => Promise<Connection | undefined>
  onComputerConnected?: () => void
  onRelease?: () => Promise<void>
  onCatalog?: (server: AgentMcpServer, catalog?: McpCatalog) => void
  onControl?: (server: AgentMcpServer) => void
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
    if (this.evidenceServer === name) this.evidence.clear()
    this.revoked.add(name)
    const current = this.connections.get(name)
    this.connections.delete(name)
    if (current && !current.borrowed) await this.disconnect(current)
  }
  private async disconnect(entry: Connection) {
    if (entry.lifecycle.deskDiveActive && !entry.lifecycle.closed) {
      // The task signal may already be aborted. Release inputs before closing stdio,
      // even if the server is attached to a longer-lived local daemon.
      entry.lifecycle.deskDiveActive = false
      await entry.client
        .callTool({ name: 'session_stop', arguments: {} }, CompatibilityCallToolResultSchema, {
          timeout: 1200,
          signal: AbortSignal.timeout(1200),
        })
        .catch(() => {})
    }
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

  resetComputerEvidence() {
    this.evidence.clear()
  }

  invalidateCatalog(name: string) {
    const server = this.servers.find((s) => s.name === name)
    if (!server) return
    delete server.catalog
    delete server.catalogComplete
    const entry = this.connections.get(name)
    if (entry) delete entry.page
  }
  private cached(server: AgentMcpServer) {
    const entry = this.connections.get(server.name)
    if (
      entry &&
      (entry.page?.version ?? entry.borrowedVersion ?? entry.lifecycle.catalogVersion) !==
        entry.lifecycle.catalogVersion
    )
      return undefined
    return server.catalog?.filter((tool) => permitsTool(server, tool.name))
  }

  searchTools(query: string, name?: string) {
    if (name) this.requireServer(name)
    const term = query.trim().toLowerCase()
    const words = term.split(/\s+/).filter(Boolean)
    const matches = this.servers
      .filter((server) => !this.revoked.has(server.name) && (!name || name === server.name))
      .flatMap((server) =>
        (this.cached(server) ?? []).map((tool) => ({ server: server.name, ...tool })),
      )
    const score = (t: (typeof matches)[number]) => {
      const label = t.name.toLowerCase()
      if (label === term) return 4
      if (label.includes(term)) return 3
      if (words.some((w) => label.includes(w))) return 2
      const text = (t.server + ' ' + (t.description ?? '')).toLowerCase()
      return words.some((w) => text.includes(w)) ? 1 : 0
    }
    return matches
      .map((tool) => ({ tool, score: score(tool) }))
      .filter((x) => x.score)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.tool)
  }

  private catalogSummary(server: AgentMcpServer) {
    const cached = this.cached(server)
    if (!cached) return { status: 'unchecked', complete: false }
    const names = cached.slice(0, 32).map((t) => t.name)
    return {
      status: server.catalogComplete ? (cached.length ? 'checked' : 'empty') : 'partial',
      tools: names,
      loaded: cached.length,
      complete: server.catalogComplete === true && cached.length === names.length,
      ...(server.catalogComplete && { total: cached.length }),
      source: 'cache',
    }
  }

  listServers() {
    return this.servers
      .filter((server) => !this.revoked.has(server.name))
      .map((server) => ({
        ...this.catalogSummary(server),
        name: server.name,
        ...(server.desktop && { category: 'desktop', requiresObservation: true }),
        ...(server.computer && {
          category: server.desktop ? 'desktop' : 'browser',
          engine: server.computer.engine,
          mode: engines[server.computer.engine].mode,
          guidance: server.visionUnavailable
            ? 'DeskDive visual input requires a vision model. Switch models before requesting desktop control.'
            : server.allowedTools
              ? 'Use only listed tools. Observe the target before acting and verify each action. Stop if observation is unavailable.'
              : {
                  deskdive:
                    'Foreground only with explicit approval. This controls the visible mouse and keyboard. Check session_status, then desktop_observe before desktop_act. Use one action, e.g. {action:{text:"test"}}. Observe again after input. Physical takeover and confirmations require the user. Use session_stop to halt.',
                  cua: 'Preferred for approved running Windows apps. Background only. Stop if unavailable. Use list_windows and get_window_state first. Read get_window_state before every input. Match pid and window_id or use a fresh element_token. For run_steps use explicit {tool,args} items.',
                  playwright:
                    'Use browser_snapshot for current targets. This isolated browser has a separate sign-in.',
                }[server.computer.engine],
          backgroundOnly: server.computer.background,
          remaining: server.computer.limit - (this.actions.get(server.name) ?? 0),
          ...(server.computer.apps.length && { applications: server.computer.apps }),
        }),
        ...(this.availability
          ? this.availability(server)
          : 'command' in server && server.autoLaunch === false && !this.borrow?.(server)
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
        entry = {
          ...shared,
          page: undefined,
          borrowed: true,
          borrowedVersion: shared.lifecycle.catalogVersion,
        }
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
        delete config.catalog
        delete config.catalogComplete
        this.onCatalog?.(config)
      })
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

  // One approved discovery collects upstream pages. Presenting the result to a
  // model is a separate operation and must never shrink the Settings inventory.
  private async collect(
    server: AgentMcpServer,
    entry: Connection,
    signal?: AbortSignal,
    previous?: ServerPage,
  ) {
    const version = entry.lifecycle.catalogVersion
    const clean = this.redactors.get(server.name)!
    const seen = new Set(previous?.seen)
    const tools: Tool[] = []
    const names = new Set(previous ? server.catalog?.map((t) => t.name) : [])
    let size = 0
    let cursor = previous?.nextCursor
    const lifetime = this.signal(signal, entry.callTimeout)
    for (let i = 0; i < MAX_UPSTREAM_PAGES; i++) {
      lifetime.throwIfAborted()
      if (cursor) {
        if (seen.has(cursor) || seen.size >= 1024)
          throw new Error(
            'MCP catalog pagination stopped. The server repeated a cursor or exceeded the page limit.',
          )
        seen.add(cursor)
      }
      const page = await entry.client
        .listTools(cursor ? { cursor } : {}, { signal: lifetime, timeout: entry.callTimeout })
        .catch((error: unknown) => this.failed(server.name, 'tool discovery', entry, error))
      this.requireServer(server.name)
      lifetime.throwIfAborted()
      if (version !== entry.lifecycle.catalogVersion)
        throw new Error('MCP catalog changed. List tools again.')
      for (const item of page.tools) {
        if (!permitsTool(server, item.name)) continue
        const name = clean(item.name)
        if (names.has(name)) continue
        names.add(name)
        const schema = JSON.stringify(item.inputSchema, (_, value) =>
          typeof value === 'string' ? clean(value) : value,
        )
        size += schema.length + name.length + Math.min(512, item.description?.length ?? 0) + 200
        if (size > MAX_CATALOG_CHARS)
          throw new Error(
            'MCP tool catalog exceeds the discovery size limit. Narrow the server tool selection.',
          )
        const tool: Tool = {
          name,
          title: item.title && clean(item.title).slice(0, 200),
          description: item.description && clean(item.description).slice(0, 512),
          inputSchema: JSON.parse(schema),
        }
        if (server.computer?.engine === 'cua') describeCuaTool(tool, server.allowedTools)
        if (server.computer?.engine === 'deskdive') describeDeskDiveTool(tool)
        tools.push(tool)
      }
      cursor = page.nextCursor
      if (!cursor || tools.length >= MAX_CATALOG_TOOLS) break
    }
    const batch = {
      id: randomUUID(),
      tools,
      version,
      continued: !!previous,
      seen,
      nextCursor: cursor,
    }
    entry.page = batch
    const existing = previous ? (server.catalog ?? []) : []
    const summaries = tools.map((t) => ({
      name: t.name,
      description: t.description?.slice(0, 300),
    }))
    server.catalog = [...existing, ...summaries].slice(0, MAX_CATALOG_TOOLS)
    server.catalogComplete = !cursor && existing.length + tools.length <= MAX_CATALOG_TOOLS
    this.onCatalog?.(server, {
      tools: server.catalog,
      checked: Date.now(),
      complete: server.catalogComplete,
    })
    return batch
  }

  private async deskDiveStatus(entry: Connection, signal?: AbortSignal) {
    const result = await entry.client.callTool(
      { name: 'session_status', arguments: {} },
      CompatibilityCallToolResultSchema,
      { timeout: 5000, signal: this.signal(signal, 5000) },
    )
    if (result.isError) throw new Error('MCP DeskDive status check failed.')
    return result.structuredContent as
      | {
          state?: string
          host_capabilities?: {
            operations?: { observe?: boolean; act?: boolean; workflow_v1?: boolean }
            intervention?: boolean
          }
          supervision?: {
            confirmation_available?: boolean
            review?: { review_policy?: string; local_resume_required?: boolean }
          }
        }
      | undefined
  }

  // Only a coarse supervision state leaves main. Never open a connection for a UI poll.
  async deskDiveSupervision(name: string) {
    const entry = this.shareConnection(name)
    if (!entry || !permitsTool(this.requireServer(name), 'session_status')) return
    const status = await this.deskDiveStatus(entry, AbortSignal.timeout(600))
    if (status?.state === 'reviewing') {
      if (this.evidenceServer === name) this.evidence.clear()
      return 'reviewing' as const
    }
    if (status?.state === 'paused' || status?.supervision?.review?.local_resume_required) {
      if (this.evidenceServer === name) this.evidence.clear()
      return 'paused' as const
    }
  }

  private async checkDeskDive(entry: Connection, signal?: AbortSignal, workflow = false) {
    const status = await this.deskDiveStatus(entry, signal)
    const capabilities = status?.host_capabilities
    if (
      capabilities?.operations?.observe !== true ||
      capabilities.operations.act !== true ||
      capabilities.intervention !== true ||
      status?.supervision?.confirmation_available !== true
    )
      throw new Error(
        'MCP DeskDive requires a visible desktop, input monitoring, screen access and a working confirmation overlay.',
      )
    if (status.supervision.review?.review_policy !== 'standard')
      throw new Error(
        'MCP DeskDive needs Standard review. Restart the local owner with that policy.',
      )
    if (workflow && capabilities.operations.workflow_v1 !== true)
      throw new Error('MCP DeskDive workflows are unavailable on this desktop.')
    if (
      status.supervision.review.local_resume_required ||
      !['ready', 'running'].includes(status.state ?? '')
    )
      throw new Error(
        'MCP DeskDive is paused or awaiting local review. Wait for the user and observe again.',
      )
  }

  async inventory(name: string, signal?: AbortSignal): Promise<McpCatalog> {
    const server = this.requireServer(name)
    const entry = await this.connection(name, signal)
    const page = await this.collect(server, entry, signal)
    if (server.computer?.engine === 'deskdive') {
      if (
        deskDiveTools.some(
          (tool) => permitsTool(server, tool) && !page.tools.some((t) => t.name === tool),
        )
      )
        throw new Error(
          'MCP incomplete DeskDive tool catalog. Repair or update the managed engine.',
        )
      if (permitsTool(server, 'session_status')) await this.checkDeskDive(entry, signal)
    }
    return {
      tools: server.catalog ?? [],
      complete: server.catalogComplete === true,
      checked: Date.now(),
    }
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
      )
        throw new Error('MCP catalog page expired. List tools again without a cursor.')
    } else if (cursor) {
      if (!page?.nextCursor || cursor !== 'server:' + page.id)
        throw new Error('Invalid MCP tool cursor.')
      page = await this.collect(server, entry, signal, page)
    } else if (!page || !tool || (!page.tools.some((t) => t.name === tool) && page.continued)) {
      page = await this.collect(server, entry, signal)
    }
    const remote = page.nextCursor ? 'server:' + page.id : undefined
    if (tool) {
      const match = page.tools.find((t) => t.name === tool)
      if (!match) return { tools: [], complete: !remote, ...(remote && { nextCursor: remote }) }
      const { inputSchema, ...summary } = match
      const schema = JSON.stringify(inputSchema)
      if (schemaOffset >= schema.length)
        throw new Error('Schema offset exceeds the tool schema length.')
      if (!schemaOffset && schema.length + JSON.stringify(summary).length <= PAGE_CHARS)
        return { tools: [match], complete: true }
      const end = Math.min(schemaOffset + PAGE_CHARS - 640, schema.length)
      return {
        tools: [
          {
            ...summary,
            schemaOffset,
            schemaJson: schema.slice(schemaOffset, end),
            ...(end < schema.length && { nextSchemaOffset: end }),
          },
        ],
        complete: end === schema.length,
      }
    }
    // Keep inline schemas for small servers. Otherwise publish short summaries
    // first, so a large schema cannot conceal later operations.
    const inline = JSON.stringify(page.tools).length <= PAGE_CHARS
    const summaries = page.tools.map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description?.slice(0, 96),
    }))
    const namesOnly = page.tools.length <= 24 && JSON.stringify(summaries).length > PAGE_CHARS
    const tools = []
    let chars = 0
    for (; offset < page.tools.length; offset++) {
      const t = page.tools[offset]
      const item = inline ? t : namesOnly ? { name: t.name } : summaries[offset]
      const length = JSON.stringify(item).length + 1
      if (tools.length && chars + length > PAGE_CHARS) break
      tools.push(item)
      chars += length
    }
    const nextCursor = offset < page.tools.length ? 'page:' + page.id + ':' + offset : remote
    return {
      tools,
      complete: !nextCursor,
      source: 'live',
      ...(server.catalogComplete && { total: server.catalog?.length }),
      ...(!inline && {
        hint: 'Request an exact tool name for its input schema. Follow nextSchemaOffset until complete.',
      }),
      ...(nextCursor && {
        nextCursor,
        reason: offset < page.tools.length ? 'response-size' : 'upstream-batch',
        more: 'Continue with this cursor before reporting missing tools.',
      }),
    }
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
    const deskDive = config.computer?.engine === 'deskdive'
    const cua = config.computer?.engine === 'cua'
    const genericDesktop = config.desktop && !config.computer
    const controlled = !!(config.desktop || config.computer)
    if (controlled) {
      if (this.inUse.size) throw new Error('Wait for the previous computer action to finish.')
      if (genericDesktop && this.observations.has(server) && !observation)
        throw new Error(
          'Observe the desktop after the last action before continuing. Request a snapshot or read the current window state.',
        )
      const count = (this.actions.get(server) ?? 0) + cost
      if (count > (config.computer?.limit ?? 50))
        throw new Error(
          'Computer action limit reached. Review the current state and start a new task.',
        )
      if (this.evidenceServer !== server) {
        this.evidence.clear()
        this.evidenceServer = server
      }
      this.inUse.add(server)
    }
    try {
      const entry = await this.connection(server, signal)
      this.requireServer(server)
      if (cua) this.evidence.checkCua(entry, name, args)
      if (deskDive && name === 'desktop_act') {
        this.evidence.takeDeskDive(entry, !!args.workflow)
        if (!permitsTool(config, 'session_status'))
          throw new Error('DeskDive needs session_status permission before acting.')
        const beforeStatus = this.evidence.generation
        await this.checkDeskDive(entry, signal, !!args.workflow)
        if (beforeStatus !== this.evidence.generation)
          throw new Error('DeskDive handoff requires a fresh desktop_observe.')
        this.requireServer(server)
      }
      this.onControl?.(config)
      if (deskDive) {
        if (name === 'desktop_act' || name === 'desktop_observe' || name === 'overlay_annotate')
          entry.lifecycle.deskDiveActive = true
        if (name === 'desktop_observe' || name === 'session_stop' || name === 'session_resume')
          this.evidence.clear()
      }
      const generation = this.evidence.generation
      if (controlled) this.actions.set(server, (this.actions.get(server) ?? 0) + cost)
      if (genericDesktop && !observation) this.observations.add(server)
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
        cua || deskDive,
      )
      this.requireServer(server)
      const hasImage = !!output.images?.length
      if (cua || deskDive) {
        const raw = 'content' in result && Array.isArray(result.content) ? result.content : []
        const text = raw.find((item) => item.type === 'text')?.text ?? ''
        if (cua) this.evidence.recordCua(entry, name, args, text, hasImage, output.isError)
        if (deskDive) {
          let metadata: unknown =
            'structuredContent' in result ? result.structuredContent : undefined
          if (!metadata && text.startsWith('{')) {
            try {
              metadata = JSON.parse(text)
            } catch {
              /* No coverage metadata. */
            }
          }
          if (output.isError || isHandoff(metadata)) this.evidence.clear()
          else if (name === 'session_stop') entry.lifecycle.deskDiveActive = false
          else if (
            hasImage &&
            (observation || (name === 'desktop_act' && args.return_observation === true))
          )
            this.evidence.recordDeskDive(entry, generation, name, args, region, metadata)
        }
      }
      if (genericDesktop && !output.isError && (observation || hasImage))
        this.observations.delete(server)
      return output
    } catch (error) {
      if (cua || deskDive) this.evidence.clear()
      throw error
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
    const page = cursor ? this.discoveryPages.get(pageKey) : undefined
    if (cursor !== undefined && (cursor !== page?.id || page?.connection !== entry))
      throw new Error('Invalid MCP discovery cursor.')
    const params = page?.cursor ? { cursor: page.cursor } : {}
    const options = { signal: this.signal(signal, entry.callTimeout), timeout: entry.callTimeout }
    const caps = entry.client.getServerCapabilities()
    if (!caps?.[kind]) return { items: [] }
    try {
      options.signal.throwIfAborted()
      let items = page?.items ?? []
      let remoteCursor = page?.cursor
      if (!items.length) {
        const response =
          kind === 'resources'
            ? await entry.client
                .listResources(params, options)
                .then((r) => ({ items: r.resources, cursor: r.nextCursor }))
            : await entry.client
                .listPrompts(params, options)
                .then((r) => ({ items: r.prompts, cursor: r.nextCursor }))
        this.requireServer(name)
        remoteCursor = response.cursor
        items = response.items.map((item) => ({
          name: item.name.slice(0, 160),
          description: item.description?.slice(0, 320),
          ...('uri' in item && { uri: String(item.uri).slice(0, 512) }),
        }))
      }
      const nextCursor = items.length > 64 || remoteCursor ? randomUUID() : undefined
      if (nextCursor)
        this.discoveryPages.set(pageKey, {
          id: nextCursor,
          items: items.slice(64),
          cursor: remoteCursor,
          connection: entry,
        })
      else this.discoveryPages.delete(pageKey)
      return sanitizeResult(
        { items: items.slice(0, 64), nextCursor, ...(items.length > 64 && { truncated: true }) },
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
    this.discoveryPages.clear()
    this.connections.clear()
    await Promise.all([this.results.close(), ...open.map((entry) => this.disconnect(entry))])
    await this.onRelease?.()
  }
}
