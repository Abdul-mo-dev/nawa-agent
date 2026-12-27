import { parseComputer } from './computer-use'
import type { ComputerPolicy } from '../../shared/computer-use'
import { applyEdits, modify, parseTree, type ParseError, type Node as JsonNode } from 'jsonc-parser'
import { protect, unlock, type McpVault } from './mcp-secrets'
import type { McpScope } from '../../shared/general-agent-api'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, rename, unlink, writeFile } from 'node:fs/promises'
import { validateHeaderName, validateHeaderValue } from 'node:http'
import { join, resolve } from 'node:path'

export const DEFAULT_AGENT_MCP_CONNECT_TIMEOUT_MS = 60_000
export const DEFAULT_AGENT_MCP_CALL_TIMEOUT_MS = 120_000
const MIN_TIMEOUT_MS = 1_000
const MAX_CONNECT_TIMEOUT_MS = 300_000
const MAX_CALL_TIMEOUT_MS = 3_600_000

export type AgentMcpServer = {
  scope?: McpScope
  desktop?: boolean
  computer?: ComputerPolicy
  allowedTools?: string[]
  /** Task-only capability. Never read from a server configuration. */
  visionUnavailable?: true
  revision?: number
  catalogComplete?: boolean
  catalog?: { name: string; description?: string }[]
} & (
  | {
      name: string
      url: string
      headers?: Record<string, string>
      /** Omitted for the default Streamable HTTP transport. */
      transport?: 'sse'
      connectTimeoutMs?: number
      callTimeoutMs?: number
    }
  | {
      name: string
      command: string
      args?: string[]
      env?: Record<string, string>
      /** Absolute working directory for the spawned server. */
      cwd?: string
      autoLaunch?: boolean
      connectTimeoutMs?: number
      callTimeoutMs?: number
    }
)

const maxConfigBytes = 256 * 1024
const starter = {
  mcpServers: {
    deepwiki: { url: 'https://mcp.deepwiki.com/mcp', disabled: true },
  },
}

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function configError(reason: string): Error {
  return new Error(`General Agent MCP configuration: ${reason}`)
}

function stringMap(
  raw: unknown,
  field: 'env' | 'headers',
  name: string,
): Record<string, string> | undefined {
  if (raw === undefined) return undefined
  if (!record(raw)) throw configError(`${name} requires a string map for ${field}.`)
  const values: Record<string, string> = Object.create(null)
  for (const [key, value] of Object.entries(raw)) {
    if (!key || /[\0=]/.test(key) || typeof value !== 'string' || value.includes('\0'))
      throw configError(`${name} has an invalid ${field} entry.`)
    if (field === 'headers') {
      try {
        validateHeaderName(key)
        validateHeaderValue(key, value)
      } catch {
        throw configError(`${name} has an invalid HTTP header.`)
      }
    }
    values[key] = value
  }
  return values
}

function timeoutMs(raw: unknown, field: string, name: string, max: number): number | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < MIN_TIMEOUT_MS || raw > max)
    throw configError(
      `${name} requires ${field} between ${MIN_TIMEOUT_MS} and ${max} milliseconds.`,
    )
  return raw
}

function transportKind(raw: unknown, name: string): 'http' | 'sse' | 'stdio' | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== 'string') throw configError(`${name} requires a transport type string.`)
  switch (raw.trim().toLowerCase()) {
    case 'http':
    case 'streamable-http':
    case 'streamablehttp':
    case 'streamable_http':
      return 'http'
    case 'sse':
      return 'sse'
    case 'stdio':
      return 'stdio'
    default:
      throw configError(`${name} requires one of stdio, http, streamable-http or sse.`)
  }
}

function configuredServers(config: unknown): Record<string, unknown> {
  if (!record(config)) throw configError('mcp.json requires a server map.')
  const nested = record(config.mcp) ? config.mcp.servers : undefined
  const servers = config.mcpServers ?? config.servers ?? nested
  if (!record(servers)) throw configError('mcp.json requires an mcpServers or servers object.')
  return servers
}

function document(text: string) {
  const errors: ParseError[] = []
  const tree = parseTree(text.replace(/^\uFEFF/, ' '), errors, { allowTrailingComma: true })
  if (!tree || errors.length) throw configError('mcp.json must contain valid JSON.')
  function decode(node: JsonNode): unknown {
    if (node.type === 'object') {
      const obj: Record<string, unknown> = Object.create(null)
      for (const property of node.children ?? []) {
        const [key, value] = property.children!
        if (Object.hasOwn(obj, key.value)) throw configError('Duplicate JSON property in mcp.json.')
        obj[key.value] = decode(value)
      }
      return obj
    }
    if (node.type === 'array') return node.children?.map(decode) ?? []
    return node.value
  }
  const config = decode(tree)
  const servers = configuredServers(config)
  const path =
    record(config) && config.mcpServers === servers
      ? ['mcpServers']
      : record(config) && config.servers === servers
        ? ['servers']
        : ['mcp', 'servers']
  return { servers, path }
}

// Keep retired presets on disk so unrelated settings edits are lossless. Never start them as generic servers.
export function retiredComputer(entry: unknown) {
  return (
    record(entry) &&
    record(entry.computer) &&
    typeof entry.computer.engine === 'string' &&
    ['windows', 'terminator', 'hcu'].includes(entry.computer.engine)
  )
}

function parseConfig(config: unknown, directory: string): AgentMcpServer[] {
  const configured = configuredServers(config)

  const servers: AgentMcpServer[] = []
  for (const [name, entry] of Object.entries(configured)) {
    if (!/^[\w.-]{1,80}$/.test(name))
      throw configError('Server names must use 1–80 letters, numbers, dots, dashes or underscores.')
    if (!record(entry)) throw configError(`${name} requires a server object.`)
    if (entry.disabled !== undefined && typeof entry.disabled !== 'boolean')
      throw configError(`${name} requires a boolean for disabled.`)
    if (entry.disabled) continue
    if ((entry.url !== undefined) === (entry.command !== undefined))
      throw configError(`${name} requires exactly one of url or command.`)
    if (
      entry.scope !== undefined &&
      (typeof entry.scope !== 'string' || !['task', 'conversation', 'shared'].includes(entry.scope))
    )
      throw configError('Invalid session scope.')
    if (entry.desktop !== undefined && typeof entry.desktop !== 'boolean')
      throw configError('Invalid desktop automation setting.')
    const computer = entry.computer === undefined ? undefined : parseComputer(entry.computer)
    if (
      computer &&
      (entry.command === undefined ||
        entry.scope !== 'task' ||
        entry.desktop !== (computer.engine !== 'playwright'))
    )
      throw configError(
        'Computer-use engines require task isolation and their configured desktop mode.',
      )
    const policy = {
      ...(computer && { computer }),
      ...(entry.scope !== undefined && { scope: entry.scope as McpScope }),
      ...(entry.desktop === true && { desktop: true }),
    }
    const connectTimeoutMs = timeoutMs(
      entry.connectTimeoutMs,
      'connectTimeoutMs',
      name,
      MAX_CONNECT_TIMEOUT_MS,
    )
    const callTimeoutMs = timeoutMs(entry.callTimeoutMs, 'callTimeoutMs', name, MAX_CALL_TIMEOUT_MS)
    const rawKind = entry.type !== undefined ? entry.type : entry.transport
    if (entry.url !== undefined) {
      if (typeof entry.url !== 'string') throw configError(`${name} requires an HTTP(S) URL.`)
      const endpoint = URL.parse(entry.url)
      if (
        !endpoint ||
        !['http:', 'https:'].includes(endpoint.protocol) ||
        endpoint.username ||
        endpoint.password ||
        endpoint.hash
      )
        throw configError(`${name} requires an HTTP(S) URL without user info or a fragment.`)
      const kind = transportKind(rawKind, name) ?? 'http'
      if (kind === 'stdio')
        throw configError(`${name} requires an HTTP(S) URL transport, not stdio.`)
      const headers = stringMap(entry.headers, 'headers', name)
      servers.push({
        ...policy,
        name,
        url: endpoint.href,
        ...(headers && { headers }),
        ...(kind === 'sse' ? { transport: 'sse' as const } : {}),
        ...(connectTimeoutMs !== undefined && { connectTimeoutMs }),
        ...(callTimeoutMs !== undefined && { callTimeoutMs }),
      })
    } else {
      if (
        typeof entry.command !== 'string' ||
        !entry.command.trim() ||
        entry.command.includes('\0')
      )
        throw configError(`${name} requires a nonempty command.`)
      const kind = transportKind(rawKind, name)
      if (kind !== undefined && kind !== 'stdio') throw configError(`${name} requires stdio.`)
      const args = entry.args
      if (
        args !== undefined &&
        (!Array.isArray(args) ||
          !args.every((value: unknown) => typeof value === 'string' && !value.includes('\0')))
      )
        throw configError(`${name} requires an array of strings for args.`)
      const env = stringMap(entry.env, 'env', name)
      if (entry.autoLaunch !== undefined && typeof entry.autoLaunch !== 'boolean')
        throw configError(`${name} requires a boolean for autoLaunch.`)
      let cwd: string | undefined
      if (entry.cwd !== undefined) {
        if (
          typeof entry.cwd !== 'string' ||
          !entry.cwd.trim() ||
          entry.cwd.includes('\0') ||
          entry.cwd.length > 32_768
        )
          throw configError(`${name} requires a nonempty working directory for cwd.`)
        cwd = resolve(directory, entry.cwd)
      } else if (/^(npx|uvx)(\.cmd|\.exe)?$/i.test(entry.command)) cwd = directory
      servers.push({
        ...policy,
        name,
        command: entry.command,
        ...(args && { args }),
        ...(env && { env }),
        ...(cwd && { cwd }),
        ...(entry.autoLaunch === false && { autoLaunch: false }),
        ...(connectTimeoutMs !== undefined && { connectTimeoutMs }),
        ...(callTimeoutMs !== undefined && { callTimeoutMs }),
      })
    }
  }
  return servers
}

/** This path is always rooted in Nawa userData, never the task's working directory. */
export async function prepareAgentMcpConfig(directory: string): Promise<string> {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const file = join(directory, 'mcp.json')
  try {
    await writeFile(file, JSON.stringify(starter, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    if (!(await lstat(file)).isFile()) throw configError('mcp.json must be a regular file.')
  }
  return file
}

async function readConfigText(directory: string): Promise<string | undefined> {
  const file = join(directory, 'mcp.json')
  let handle
  try {
    if (!(await lstat(file)).isFile()) throw configError('mcp.json must be a regular file.')
    handle = await open(
      file,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    )
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw configError('mcp.json could not be opened.')
  }
  try {
    const metadata = await handle.stat()
    if (!metadata.isFile() || metadata.size > maxConfigBytes)
      throw configError('mcp.json must be a regular file of at most 256 KiB.')
    // Bound the read even if another program replaces or grows this file mid-read.
    const data = Buffer.alloc(maxConfigBytes + 1)
    let bytes = 0
    while (bytes < data.length) {
      const next = await handle.read(data, bytes, data.length - bytes)
      if (!next.bytesRead) break
      bytes += next.bytesRead
    }
    if (bytes > maxConfigBytes) throw configError('mcp.json exceeds 256 KiB.')
    return data.toString('utf8', 0, bytes)
  } finally {
    await handle.close()
  }
}

export async function loadMcpConfig(directory: string, vault?: McpVault, strict = false) {
  const servers: AgentMcpServer[] = []
  const warnings: string[] = []
  let entries: Record<string, unknown> = Object.create(null)
  try {
    const text = await readConfigText(directory)
    if (text !== undefined) entries = document(text).servers
    for (const [name, raw] of Object.entries(entries)) {
      try {
        if (retiredComputer(raw) || (record(raw) && raw.disabled === true)) continue
        const entry = record(raw) ? unlock(name, raw, vault) : raw
        const [server] = parseConfig({ servers: { [name]: entry } }, directory)
        if (servers.length >= 128) throw configError('At most 128 enabled servers are supported.')
        servers.push(server)
      } catch (error) {
        if (strict) throw error
        warnings.push(
          error instanceof Error && error.message.startsWith('General Agent MCP configuration:')
            ? error.message
            : 'Invalid MCP server configuration.',
        )
        if (servers.length >= 128) break
      }
    }
  } catch (error) {
    if (strict) throw error
    warnings.push('Cannot read mcp.json. Check the file in Settings.')
  }
  return { servers, warnings, entries }
}

export async function readAgentMcpServers(directory: string, vault?: McpVault) {
  return (await loadMcpConfig(directory, vault, true)).servers
}

export function registrationEntry(input: Record<string, unknown>): Record<string, unknown> {
  if (input.transport === 'http' || input.transport === 'sse') {
    return {
      url: input.url,
      ...(input.desktop !== undefined && { desktop: input.desktop }),
      type: input.transport,
      ...(input.headers !== undefined && { headers: input.headers }),
    }
  }
  if (
    input.transport !== 'stdio' ||
    typeof input.source !== 'string' ||
    !['npm', 'uvx', 'command'].includes(input.source)
  )
    throw configError('Choose a supported MCP server type.')
  if (!Array.isArray(input.args) || !input.args.every((arg) => typeof arg === 'string'))
    throw configError('Enter one argument per line.')
  if (typeof input.autoLaunch !== 'boolean')
    throw configError('Choose whether General Agent can launch the server.')
  return {
    ...(input.scope !== undefined && { scope: input.scope }),
    ...(input.desktop !== undefined && { desktop: input.desktop }),
    command: input.command,
    args: input.args,
    type: 'stdio',
    autoLaunch: input.autoLaunch,
    ...(input.env !== undefined && { env: input.env }),
    ...(input.source !== 'command' && { connectTimeoutMs: MAX_CONNECT_TIMEOUT_MS }),
  }
}

export interface ConfigChange {
  vault?: McpVault
  beforeSave?: (server: AgentMcpServer) => Promise<void>
  signal?: AbortSignal
}

export async function changeMcpEntry(
  directory: string,
  name: string,
  update: (
    entry: Record<string, unknown> | undefined,
  ) => Record<string, unknown> | undefined | Promise<Record<string, unknown> | undefined>,
  options: ConfigChange = {},
) {
  if (typeof name !== 'string' || !/^[\w.-]{1,80}$/.test(name))
    throw configError('Enter a valid server name.')
  const original = await readConfigText(directory)
  const source = original ?? '{\n  "mcpServers": {}\n}\n'
  const { servers, path } = document(source)
  const previous = servers[name]
  if (previous !== undefined && !record(previous)) throw configError('Invalid server entry.')
  const next = await update(previous)
  let ready: AgentMcpServer | undefined
  if (next && next.disabled !== true) {
    const unlocked = unlock(name, next, options.vault)
    ready = parseConfig({ servers: { [name]: unlocked } }, directory)[0]
    if (
      Object.entries(servers).filter(
        ([key, item]) => key !== name && record(item) && !item.disabled && !retiredComputer(item),
      ).length >= 128
    )
      throw configError('At most 128 enabled servers are supported.')
  }
  const stored = next && protect(name, next, options.vault)
  let data = source
  function patch(keys: string[], value: unknown) {
    data = applyEdits(data, modify(data, [...path, name, ...keys], value, {}))
  }
  if (stored && previous) {
    for (const key of new Set([...Object.keys(previous), ...Object.keys(stored)])) {
      if (previous[key] !== stored[key]) patch([key], stored[key])
    }
  } else patch([], stored)
  if (Buffer.byteLength(data) > maxConfigBytes) throw configError('mcp.json exceeds 256 KiB.')
  const names = Object.entries(document(data).servers)
    .filter(([, entry]) => record(entry) && !entry.disabled && !retiredComputer(entry))
    .map(([key]) => key)
  const temporary = join(directory, '.mcp-' + randomUUID() + '.tmp')
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    await writeFile(temporary, data, { flag: 'wx', mode: 0o600 })
    if (ready) await options.beforeSave?.(ready)
    if ((await readConfigText(directory)) !== original)
      throw configError('The configuration changed while saving. Try again.')
    if (options.signal?.aborted) throw configError('Launch cancelled.')
    await rename(temporary, join(directory, 'mcp.json'))
  } finally {
    await unlink(temporary).catch(() => {})
  }
  return names
}

export function assertNewServer(name: string, previous?: Record<string, unknown>) {
  if (
    previous &&
    !(
      name === 'deepwiki' &&
      Object.keys(previous).length === 2 &&
      previous.url === starter.mcpServers.deepwiki.url &&
      previous.disabled === true
    )
  )
    throw configError('A server with this name already exists. Choose another name.')
}

export async function registerAgentMcpServer(
  directory: string,
  input: unknown,
  launch?: (server: AgentMcpServer) => Promise<void>,
  vault?: McpVault,
) {
  if (!record(input) || typeof input.name !== 'string')
    throw configError('Enter a valid server name.')
  if (input.transport === 'stdio' && input.source !== 'command')
    throw configError('Use the managed installer for registry packages.')
  const name = input.name
  return changeMcpEntry(
    directory,
    name,
    (previous) => {
      assertNewServer(name, previous)
      return registrationEntry(input)
    },
    { vault, beforeSave: launch },
  )
}

export async function setAgentMcpAutoLaunch(
  directory: string,
  name: unknown,
  enabled: unknown,
  vault?: McpVault,
) {
  if (typeof name !== 'string' || typeof enabled !== 'boolean')
    throw configError('Invalid launch setting.')
  await changeMcpEntry(
    directory,
    name,
    (entry) => {
      if (!entry || typeof entry.command !== 'string') throw configError('Local server not found.')
      return { ...entry, autoLaunch: enabled }
    },
    { vault },
  )
}
