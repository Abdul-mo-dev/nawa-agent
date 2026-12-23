import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { GeneralAgentMcpClient } from './mcp-client'
import type { AgentMcpServer } from './mcp-config'

type LocalServer = Extract<AgentMcpServer, { command: string }>
type RunningServer = {
  server: LocalServer
  client: GeneralAgentMcpClient
  ready: Promise<void>
  running: boolean
  manual: boolean
  conversation?: string
  owner?: GeneralAgentMcpClient
}

// Skills belong to the next model turn. Toggling one cannot change the running process or its grants.
function connectionSettings<T extends { computer?: AgentMcpServer['computer'] }>(
  server: T | undefined,
) {
  if (!server?.computer) return server
  const { skill: _skill, ...computer } = server.computer
  return { ...server, computer }
}

function sameServer(a: LocalServer, b: LocalServer) {
  const { autoLaunch: _a, allowedTools: _ta, revision: _ra, catalog: _ca, ...left } = a
  const { autoLaunch: _b, allowedTools: _tb, revision: _rb, catalog: _cb, ...right } = b
  return isDeepStrictEqual(
    structuredClone(connectionSettings(left)),
    structuredClone(connectionSettings(right)),
  )
}

/** Settings owns manually launched sessions. Tasks borrow the connection and retain their own result stores. */
export class ManualMcpSessions {
  private readonly sessions = new Map<string, RunningServer>()
  onComputerChange?: () => void
  beforeAcquire?: () => Promise<unknown>
  private closed = false
  private readonly tasks = new Map<GeneralAgentMcpClient, { chat: string; servers: Set<string> }>()
  private readonly epochs = new Map<string, number>()
  private readonly current = new Map<string, AgentMcpServer>()
  private readonly leases = new Map<string, GeneralAgentMcpClient>()
  private readonly desktop = new Map<string, GeneralAgentMcpClient>()
  readonly catalog = new Map<
    string,
    { tools: { name: string; description?: string }[]; checked: number }
  >()
  readonly diagnostics = new Map<string, string>()

  snapshot(servers: AgentMcpServer[]) {
    return servers.map((server) => ({
      ...server,
      revision: this.epochs.get(server.name) ?? 0,
      catalog: this.catalog
        .get(server.name)
        ?.tools.filter((tool) => !server.allowedTools || server.allowedTools.includes(tool.name)),
    }))
  }

  async reconcile(servers: AgentMcpServer[]) {
    const next = new Map(servers.map((server) => [server.name, server]))
    const changed: string[] = []
    for (const [name, server] of this.current) {
      if (!isDeepStrictEqual(connectionSettings(server), connectionSettings(next.get(name))))
        changed.push(name)
    }
    this.current.clear()
    for (const server of servers) this.current.set(server.name, server)
    await Promise.all(
      changed.map(async (name) => {
        this.catalog.delete(name)
        this.diagnostics.delete(name)
        await this.stop(name)
      }),
    )
  }

  owners(name: string) {
    const owners = new Set(
      [...this.tasks]
        .filter(([client]) => client.shareConnection(name))
        .map(([, task]) => task.chat),
    )
    const conversation = this.sessions.get(name)?.conversation
    if (conversation && this.running(name)) owners.add(conversation)
    return [...owners]
  }

  track(
    client: GeneralAgentMcpClient,
    chat: string,
    directory: string,
    servers: readonly AgentMcpServer[],
  ) {
    const task = { chat, servers: new Set(servers.map((server) => server.name)) }
    this.tasks.set(client, task)
    client.onCatalog = (server, tools, reset) => {
      if (server.allowedTools || server.revision !== (this.epochs.get(server.name) ?? 0)) return
      if (!this.tasks.has(client)) return
      const previous = reset ? [] : (this.catalog.get(server.name)?.tools ?? [])
      this.catalog.set(server.name, {
        checked: Date.now(),
        tools: [
          ...previous,
          ...tools.map((tool) => ({
            name: tool.name,
            description: tool.description?.slice(0, 300),
          })),
        ].slice(0, 512),
      })
    }
    client.onComputerConnected = () => this.onComputerChange?.()
    client.onAcquire = async (server, signal) => {
      const name = server.name
      await this.beforeAcquire?.()
      signal.throwIfAborted()
      if (this.closed || (server.revision ?? 0) !== (this.epochs.get(name) ?? 0))
        throw new Error('Server was stopped or changed. Start a new task.')
      const session = this.sessions.get(name)
      if (session?.conversation && session.conversation !== chat)
        throw new Error(
          'This session belongs to another conversation. Stop it in Settings before switching.',
        )
      if (this.leases.has(name) && this.leases.get(name) !== client)
        throw new Error('This session is in use by another task.')
      if ('command' in server && server.autoLaunch === false && !this.running(name))
        throw new Error('Launch this server in Settings first.')
      if (server.desktop && !server.computer?.background) {
        if ([...this.desktop.values()].some((owner) => owner !== client))
          throw new Error('Another task controls the desktop. Wait for it to finish.')
        this.desktop.set(name, client)
      }
      if (
        !('command' in server) ||
        (!session && server.scope !== 'conversation' && server.scope !== 'shared')
      )
        return
      this.leases.set(name, client)
      try {
        if (!this.running(name)) await this.launch(server, directory, signal, false)
        const entry = this.sessions.get(name)
        if (!entry || !sameServer(entry.server, server) || this.leases.get(name) !== client)
          throw new Error('Server configuration changed. Start a new task.')
        entry.owner = client
        if (server.scope === 'conversation') entry.conversation = chat
        return entry.client.shareConnection(name)
      } catch (error) {
        if (this.leases.get(name) === client) this.leases.delete(name)
        if (this.desktop.get(name) === client) this.desktop.delete(name)
        throw error
      }
    }
    client.onRelease = async () => {
      this.tasks.delete(client)
      this.onComputerChange?.()
      for (const [name, owner] of this.desktop) if (owner === client) this.desktop.delete(name)
      for (const [name, owner] of this.leases) {
        if (owner !== client) continue
        this.leases.delete(name)
        const session = this.sessions.get(name)
        if (session?.owner !== client) continue
        session.owner = undefined
        if (!session.server.scope || session.server.scope === 'task') await this.closeSession(name)
      }
    }
  }

  computerStatus() {
    return [...this.current.values()]
      .filter(
        (server) => (server.desktop || server.computer) && this.owners(server.name).length > 0,
      )
      .map((server) => server.name)
  }

  async stopComputer() {
    const names = [...this.current.values()]
      .filter((server) => server.desktop || server.computer)
      .map((server) => server.name)
    await Promise.all(names.map((name) => this.stop(name)))
  }

  async stopEverywhere() {
    const names = new Set([...this.sessions.keys(), ...this.current.keys()])
    for (const task of this.tasks.values()) for (const name of task.servers) names.add(name)
    await Promise.all([...names].map((name) => this.stop(name)))
  }

  get active() {
    return this.sessions.size > 0 || this.tasks.size > 0
  }

  running(name: string) {
    const entry = this.sessions.get(name)
    return !!(entry?.running && entry.client.shareConnection(name))
  }

  borrow = (server: AgentMcpServer) => {
    if (!('command' in server)) return undefined
    const entry = this.sessions.get(server.name)
    if (entry?.running && sameServer(entry.server, server))
      return entry.client.shareConnection(server.name)
  }

  async launch(server: AgentMcpServer, directory: string, signal?: AbortSignal, manual = true) {
    const epoch = this.epochs.get(server.name) ?? 0
    if (manual && this.owners(server.name).length)
      throw new Error(
        'General Agent MCP configuration: Stop the active session before relaunching.',
      )
    signal?.throwIfAborted()
    if (this.closed) throw new Error('Nawa is stopping the general agent.')
    if (!('command' in server))
      throw new Error('General Agent MCP configuration: Choose a local server.')
    const previous = this.sessions.get(server.name)
    if (
      previous &&
      sameServer(previous.server, server) &&
      (!previous.running || this.running(server.name))
    )
      return previous.ready
    await this.closeSession(server.name)
    const cwd = join(directory, 'mcp-runtime', 'server-' + server.name)
    await mkdir(cwd, { recursive: true, mode: 0o700 })
    signal?.throwIfAborted()
    if (this.closed) throw new Error('Nawa is stopping the general agent.')
    if (epoch !== (this.epochs.get(server.name) ?? 0)) throw new Error('Launch cancelled.')
    const concurrent = this.sessions.get(server.name)
    if (concurrent) return concurrent.ready
    const client = new GeneralAgentMcpClient([{ ...server, autoLaunch: true }], cwd)
    const entry: RunningServer = {
      server,
      client,
      manual,
      running: false,
      ready: Promise.resolve(),
    }
    this.sessions.set(server.name, entry)
    entry.ready = (async () => {
      try {
        let page = await client.listTools(server.name, undefined, signal)
        if (server.computer) {
          for (let i = 1; !page.tools.length && page.nextCursor && i < 32; i++)
            page = await client.listTools(server.name, page.nextCursor, signal)
          if (!page.tools.length) throw new Error('No compatible computer-use tools found.')
        }
        if (!server.allowedTools)
          this.catalog.set(server.name, {
            tools: page.tools.map(({ name, description }) => ({ name, description })),
            checked: Date.now(),
          })
        if (this.sessions.get(server.name) !== entry) throw new Error('Launch cancelled.')
        entry.running = true
      } catch (error) {
        if (this.sessions.get(server.name) === entry) this.sessions.delete(server.name)
        await client.close()
        if (signal?.aborted)
          throw new Error('General Agent MCP configuration: Launch cancelled.', { cause: error })
        throw new Error(
          `General Agent MCP configuration: Could not launch ${server.name}. Check that the package runner or command is installed and the server arguments and credentials are correct. ${error instanceof Error ? error.message : ''}`,
          { cause: error },
        )
      }
    })()
    return entry.ready
  }

  async stop(name: string) {
    this.epochs.set(name, (this.epochs.get(name) ?? 0) + 1)
    this.leases.delete(name)
    this.desktop.delete(name)
    const pending = [this.closeSession(name)]
    for (const [client, task] of this.tasks) {
      if (task.servers.has(name)) pending.push(client.revoke(name))
    }
    await Promise.all(pending)
    this.onComputerChange?.()
  }

  private async closeSession(name: string) {
    const entry = this.sessions.get(name)
    if (!entry) return
    this.sessions.delete(name)
    await entry.client.close()
  }

  async close() {
    this.closed = true
    await this.stopEverywhere()
  }
}
