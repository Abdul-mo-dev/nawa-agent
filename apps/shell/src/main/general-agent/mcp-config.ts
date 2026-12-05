import { constants } from 'node:fs'
import { lstat, mkdir, open, writeFile } from 'node:fs/promises'
import { validateHeaderName, validateHeaderValue } from 'node:http'
import { join } from 'node:path'

export type AgentMcpServer =
  | { name: string; url: string; headers?: Record<string, string> }
  | { name: string; command: string; args?: string[]; env?: Record<string, string> }

const maxConfigBytes = 256 * 1024
const starter = {
  mcpServers: {
    deepwiki: { url: 'https://mcp.deepwiki.com/mcp', disabled: true },
  },
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function configError(reason: string): Error {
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

function parseConfig(text: string): AgentMcpServer[] {
  let config: unknown
  try {
    config = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    // Syntax errors from JSON.parse can quote the source, including a credential.
    throw configError('mcp.json must contain valid JSON.')
  }
  if (!record(config) || !record(config.mcpServers))
    throw configError('mcp.json requires an mcpServers object.')

  const servers: AgentMcpServer[] = []
  for (const [name, entry] of Object.entries(config.mcpServers)) {
    if (!/^[\w.-]{1,80}$/.test(name))
      throw configError('Server names must use 1–80 letters, numbers, dots, dashes or underscores.')
    if (!record(entry)) throw configError(`${name} requires a server object.`)
    if (entry.disabled !== undefined && typeof entry.disabled !== 'boolean')
      throw configError(`${name} requires a boolean for disabled.`)
    if (entry.disabled) continue
    if ((entry.url !== undefined) === (entry.command !== undefined))
      throw configError(`${name} requires exactly one of url or command.`)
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
      if (entry.type !== undefined && !['http', 'streamable-http'].includes(String(entry.type)))
        throw configError(`${name} requires a Streamable HTTP endpoint.`)
      const headers = stringMap(entry.headers, 'headers', name)
      servers.push({ name, url: endpoint.href, ...(headers && { headers }) })
    } else {
      if (
        typeof entry.command !== 'string' ||
        !entry.command.trim() ||
        entry.command.includes('\0')
      )
        throw configError(`${name} requires a nonempty command.`)
      if (entry.type !== undefined && entry.type !== 'stdio')
        throw configError(`${name} requires stdio.`)
      const args = entry.args
      if (
        args !== undefined &&
        (!Array.isArray(args) ||
          !args.every((value: unknown) => typeof value === 'string' && !value.includes('\0')))
      )
        throw configError(`${name} requires an array of strings for args.`)
      const env = stringMap(entry.env, 'env', name)
      servers.push({ name, command: entry.command, ...(args && { args }), ...(env && { env }) })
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

export async function readAgentMcpServers(directory: string): Promise<AgentMcpServer[]> {
  const file = join(directory, 'mcp.json')
  let handle
  try {
    handle = await open(
      file,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    )
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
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
    return parseConfig(data.toString('utf8', 0, bytes))
  } finally {
    await handle.close()
  }
}
