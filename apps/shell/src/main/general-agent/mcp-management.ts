import { computerRegistration, parseComputer } from './computer-use'
import { engines, computerPrerequisites } from '../../shared/computer-use'
import type { McpInventoryItem } from '../../shared/general-agent-api'
import { GeneralAgentMcpClient } from './mcp-client'
import {
  assertNewServer,
  changeMcpEntry,
  configError,
  loadMcpConfig,
  retiredComputer,
  readAgentMcpServers,
  record,
  registrationEntry,
  setAgentMcpAutoLaunch,
  type AgentMcpServer,
} from './mcp-config'
import { installPackage, legacyPackage, managedInfo, uninstallPackage } from './mcp-packages'
import { ManualMcpSessions } from './mcp-runtime'
import type { McpVault } from './mcp-secrets'
import { unlock } from './mcp-secrets'
import { signIn } from './mcp-oauth'

function tryComputer(input: unknown) {
  try {
    return parseComputer(input)
  } catch {
    return undefined
  }
}
type Entry = Record<string, unknown>
type Access = Record<string, string[] | null>

export class McpManagement {
  readonly runtime = new ManualMcpSessions()
  private readonly operations = new Map<string, AbortController>()
  private queue: Promise<unknown> = Promise.resolve()
  private reads: Promise<unknown> = Promise.resolve()
  private closed = false
  constructor(
    readonly directory: string,
    private vault: McpVault,
    private browse: (url: string) => Promise<void>,
  ) {
    this.runtime.beforeAcquire = () => this.refresh()
  }

  get active() {
    return this.runtime.active || this.operations.size > 0
  }
  async close() {
    this.closed = true
    for (const operation of this.operations.values()) operation.abort()
    await Promise.allSettled([this.queue, this.runtime.close()])
  }
  refresh() {
    const read = this.reads.then(async () => {
      const config = await loadMcpConfig(this.directory, this.vault)
      await this.runtime.reconcile(config.servers)
      return config
    })
    this.reads = read.catch(() => {})
    return read
  }

  async validateSpecialistAccess(access: Access) {
    const { entries } = await this.refresh()
    for (const [name, selection] of Object.entries(access)) {
      const entry = entries[name]
      if (!selection || !record(entry) || entry.disabled === true || !entry.computer) continue
      const policy = tryComputer(entry.computer)
      if (!policy) continue
      for (const tool of selection) {
        const missing = computerPrerequisites(policy.engine, tool, selection)
        if (missing.length)
          throw configError(
            name +
              ' / ' +
              tool +
              ' requires ' +
              missing.join(', ') +
              '. Select the prerequisites or remove the action.',
          )
      }
    }
  }
  async snapshot(access?: Access, vision = true) {
    const { servers } = await this.refresh()
    return this.runtime.snapshot(
      servers.flatMap((saved) => {
        const server =
          !vision && saved.computer?.engine === 'deskdive'
            ? { ...saved, visionUnavailable: true as const }
            : saved
        if (!access) return [server]
        if (!Object.hasOwn(access, server.name)) return []
        const allowedTools = access[server.name]
        return allowedTools === null
          ? [server]
          : allowedTools.length
            ? [{ ...server, allowedTools }]
            : []
      }),
    )
  }

  private async inventory() {
    const { entries, warnings, servers: active } = await this.refresh()
    const servers: McpInventoryItem[] = []
    for (const [name, raw] of Object.entries(entries)) {
      if (retiredComputer(raw) || !record(raw) || !/^[\w.-]{1,80}$/.test(name)) continue
      const catalog = this.runtime.catalog.get(name)
      const owners = this.runtime.owners(name)
      const endpoint = typeof raw.url === 'string' ? URL.parse(raw.url) : undefined
      const pkg = managedInfo(raw.managed)
      const legacy = legacyPackage(raw)
      servers.push({
        name,
        kind:
          raw.command !== undefined
            ? 'stdio'
            : (raw.type ?? raw.transport) === 'sse'
              ? 'sse'
              : 'http',
        disabled: raw.disabled === true,
        ...(raw.computer !== undefined && { computer: tryComputer(raw.computer) }),
        desktop: raw.desktop === true,
        autoLaunch: raw.autoLaunch !== false,
        scope: raw.scope === 'conversation' || raw.scope === 'shared' ? raw.scope : 'task',
        running: this.runtime.running(name) || owners.length > 0,
        owners,
        ...(endpoint && { endpoint: endpoint.origin + endpoint.pathname }),
        credentials: raw.encryptedCredentials
          ? 'encrypted'
          : raw.headers || raw.env
            ? 'plain'
            : 'none',
        ...(legacy && { legacyPackage: legacy.spec }),
        ...(pkg && { package: { source: pkg.source, name: pkg.name, version: pkg.version } }),
        tools: catalog?.tools ?? [],
        checked: catalog?.checked,
        catalogComplete: catalog?.complete,
        diagnostic:
          this.runtime.diagnostics.get(name) ??
          (raw.disabled !== true && !active.some((server) => server.name === name)
            ? 'Server unavailable. Review the configuration warnings.'
            : undefined),
      })
    }
    return { servers, warnings, platform: process.platform, arch: process.arch }
  }

  private async statuses() {
    const { servers } = await this.inventory()
    return servers
      .filter((item) => !item.disabled && item.kind === 'stdio')
      .map(({ name, running, autoLaunch }) => ({ name, running, autoLaunch }))
  }

  async handle(action: string, input: unknown, enabled?: unknown) {
    if (action === 'checkMcpConfig')
      return (await readAgentMcpServers(this.directory, this.vault)).map((server) => server.name)
    if (action === 'localMcpServers') return this.statuses()
    if (action === 'mcpInventory') return this.inventory()
    const fields = record(input) ? input : {}
    if (
      action === 'manageMcp' &&
      !(
        typeof fields.action === 'string' &&
        [
          'stopAll',
          'setupComputer',
          'configureComputer',
          'setComputerSkill',
          'stopComputer',
          'test',
          'stop',
          'remove',
          'protect',
          'update',
          'repair',
          'signIn',
          'enable',
          'edit',
        ].includes(fields.action)
      )
    )
      throw configError('Invalid management action.')
    const op = action === 'manageMcp' ? fields.action : action
    if (op === 'stopComputer') {
      await this.runtime.stopComputer()
      return
    }
    if (op === 'stopAll') {
      for (const controller of this.operations.values()) controller.abort()
      await this.runtime.stopEverywhere()
      return
    }
    const name = typeof input === 'string' ? input : fields.name
    if (typeof name !== 'string' || !/^[\w.-]{1,80}$/.test(name))
      throw configError('Invalid MCP server name.')
    if (
      op === 'stopMcpServer' ||
      op === 'stop' ||
      op === 'remove' ||
      (op === 'enable' && fields.enabled === false)
    ) {
      this.operations.get(name)?.abort()
      await this.runtime.stop(name)
      if (op === 'stopMcpServer') return this.statuses()
      if (op === 'stop') return
    }
    if (this.operations.has(name) && op !== 'enable' && op !== 'remove')
      throw configError('This server is already launching.')
    const controller = new AbortController()
    this.operations.set(name, controller)
    const job = this.queue
      .then(async () => {
        if (this.closed || controller.signal.aborted) throw configError('Launch cancelled.')
        const { servers } = await this.refresh()
        const server = servers.find((item) => item.name === name)
        this.runtime.diagnostics.delete(name)
        if (op === 'setMcpAutoLaunch') {
          await setAgentMcpAutoLaunch(this.directory, name, enabled, this.vault)
          return this.statuses()
        }
        if (op === 'launchMcpServer' || op === 'test') {
          if (!server) throw configError('Server is disabled or invalid.')
          if (op === 'launchMcpServer') {
            await this.runtime.launch(server, this.directory, controller.signal)
            return this.statuses()
          }
          await this.test(server, controller.signal)
          return
        }
        return this.change(
          name,
          op,
          op === 'setupComputer' ? computerRegistration(fields) : fields,
          controller.signal,
        )
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error && /^(General Agent MCP configuration:|MCP )/.test(error.message)
            ? error.message.slice(0, 500)
            : 'Could not complete the MCP operation. Check the configuration and permissions.'
        this.runtime.diagnostics.set(name, message)
        throw new Error(message, { cause: error })
      })
      .finally(() => {
        if (this.operations.get(name) === controller) this.operations.delete(name)
      })
    this.queue = job.catch(() => {})
    return job
  }

  private async test(server: AgentMcpServer, signal: AbortSignal, publish = true) {
    const client = new GeneralAgentMcpClient(
      [{ ...server, autoLaunch: true }],
      this.directory,
      this.directory,
      this.runtime.borrow,
    )
    try {
      const catalog = await client.inventory(server.name, signal)
      if (server.computer && !catalog.tools.length)
        throw configError('No compatible computer-use tools found.')
      if (publish) this.runtime.catalog.set(server.name, catalog)
      return catalog
    } finally {
      await client.close()
    }
  }

  private async change(name: string, op: unknown, fields: Entry, signal: AbortSignal) {
    let oldPackage: unknown
    let installed: unknown
    let tested: ReturnType<typeof this.runtime.catalog.get>
    let launched = false
    let saved = false
    try {
      const names = await changeMcpEntry(
        this.directory,
        name,
        async (previous) => {
          let entry: Entry
          let spec = fields.package
          let source = fields.source
          let bin = fields.command
          if (op === 'registerMcpServer' || op === 'setupComputer') {
            assertNewServer(name, previous)
            entry =
              op === 'setupComputer'
                ? {
                    type: 'stdio',
                    scope: 'task',
                    desktop: fields.desktop,
                    computer: fields.computer,
                    args: fields.args,
                    command: fields.command,
                    autoLaunch: fields.autoLaunch,
                  }
                : registrationEntry(fields)
            if (fields.oauth === true && entry.url)
              entry.headers = await signIn(entry.url, signal, this.browse)
            if (source === 'command' || fields.transport !== 'stdio') return entry
            entry.args = fields.args
          } else {
            if (!previous) throw configError('Server not found.')
            if (op === 'remove') {
              oldPackage = previous.managed
              return undefined
            }
            if (op === 'enable' && typeof fields.enabled === 'boolean')
              return { ...previous, disabled: !fields.enabled }
            if (op === 'protect') return previous
            if (op === 'signIn' && previous.url) {
              const headers = await signIn(previous.url, signal, this.browse)
              return { ...previous, encryptedCredentials: undefined, headers }
            }
            if (op === 'setComputerSkill') {
              if (typeof fields.enabled !== 'boolean')
                throw configError('Invalid computer skill setting.')
              const computer = parseComputer(previous.computer)
              return { ...previous, computer: { ...computer, skill: fields.enabled } }
            }
            if (op === 'configureComputer') {
              const current = parseComputer(previous.computer)
              const computer = parseComputer(fields.computer)
              if (computer.engine !== current.engine)
                throw configError('Choose the installed engine.')
              return { ...previous, computer: { ...computer, skill: current.skill } }
            }
            if (op === 'edit') {
              if (previous.computer)
                throw configError('Use the computer-use controls to change this engine.')
              entry = { ...previous }
              if (fields.credentials !== undefined) {
                delete entry.encryptedCredentials
                delete entry.headers
                delete entry.env
                if (fields.credentials !== null)
                  entry[entry.url ? 'headers' : 'env'] = fields.credentials
              } else if (
                (fields.url !== undefined ||
                  fields.command !== undefined ||
                  fields.args !== undefined) &&
                (entry.headers || entry.env || entry.encryptedCredentials)
              )
                throw configError('Replace or clear credentials when changing the target.')
              if (entry.url) {
                if (fields.url !== undefined) entry.url = fields.url
                if (fields.transport !== undefined) entry.type = fields.transport
              } else if (!entry.managed) {
                if (fields.command !== undefined) entry.command = fields.command
                if (fields.args !== undefined) entry.args = fields.args
              }
              if (fields.scope !== undefined) entry.scope = fields.scope
              if (fields.desktop !== undefined) entry.desktop = fields.desktop
              return entry
            }
            const pkg = managedInfo(previous.managed)
            const legacy = op === 'repair' ? legacyPackage(previous) : undefined
            if ((!pkg && !legacy) || (op !== 'update' && op !== 'repair') || previous.disabled)
              throw configError('Invalid package operation.')
            oldPackage = pkg
            entry = unlock(name, previous, this.vault)
            if (legacy) {
              source = legacy.source
              spec = legacy.spec
              bin = legacy.bin
              entry.args = legacy.args
            } else if (pkg && previous.computer) {
              const computer = parseComputer(previous.computer)
              const preset = computerRegistration({
                name,
                computer,
                autoLaunch: previous.autoLaunch !== false,
              })
              if (!('package' in preset) || !preset.package || preset.source !== pkg.source)
                throw configError('Invalid computer-use package.')
              if (op === 'repair' && pkg.version !== engines[computer.engine].version)
                throw configError('Update this engine to the supported version.')
              source = preset.source
              spec = preset.package
              bin = 'command' in preset ? preset.command : undefined
              entry.args = preset.args
            } else if (pkg) {
              if (pkg.source === 'native') throw configError('Invalid native package.')
              source = pkg.source
              spec =
                pkg.name + (op === 'repair' ? (source === 'npm' ? '@' : '==') + pkg.version : '')
              bin = pkg.bin
              entry.args = Array.isArray(entry.args)
                ? entry.args.slice(source === 'npm' ? 1 : 0)
                : []
            }
          }
          const engine = entry.computer ? parseComputer(entry.computer).engine : undefined
          const pkg = await installPackage(this.directory, name, source, spec, bin, signal, engine)
          installed = pkg.managed
          return {
            ...entry,
            managed: pkg.managed,
            cwd: pkg.cwd,
            command: pkg.command,
            args: [
              ...pkg.prefix,
              ...(entry.args as string[]),
              ...(pkg.browser ? ['--executable-path', pkg.browser] : []),
            ],
          }
        },
        {
          vault: this.vault,
          signal,
          beforeSave: async (server) => {
            if ((op === 'registerMcpServer' || op === 'setupComputer') && 'command' in server) {
              await this.runtime.launch(server, this.directory, signal)
              launched = true
            } else if (installed) tested = await this.test(server, signal, false)
          },
        },
      )
      saved = true
      await this.refresh()
      if (tested) this.runtime.catalog.set(name, tested)
      if (oldPackage) await uninstallPackage(this.directory, name, oldPackage)
      if (op === 'registerMcpServer') return names
    } finally {
      if (!saved) {
        if (launched) await this.runtime.stop(name)
        if (installed) await uninstallPackage(this.directory, name, installed)
      }
    }
  }
}
