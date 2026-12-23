import type { AgentMcpServer } from './mcp-config'

export interface McpVault {
  encryptString(value: string): Buffer
  decryptString(value: Buffer): string
  isEncryptionAvailable(): boolean
  getSelectedStorageBackend?(): string
}

function requireVault(vault?: McpVault) {
  if (
    !vault?.isEncryptionAvailable() ||
    ['basic_text', 'unknown'].includes(vault.getSelectedStorageBackend?.() ?? '')
  )
    throw new Error(
      'General Agent MCP configuration: Secure storage unavailable. Unlock your system keychain first.',
    )
  return vault
}

function binding(name: string, entry: Record<string, unknown>) {
  return JSON.stringify([name, entry.url, entry.command, entry.args, entry.cwd, entry.managed])
}

export function protect(name: string, entry: Record<string, unknown>, vault?: McpVault) {
  const { headers, env, ...publicFields } = entry
  if (headers === undefined && env === undefined) return entry
  const secret = JSON.stringify({ target: binding(name, entry), headers, env })
  const encryptedCredentials = requireVault(vault).encryptString(secret).toString('base64')
  return { ...publicFields, encryptedCredentials }
}

export function unlock(
  name: string,
  entry: Record<string, unknown>,
  vault?: McpVault,
): Record<string, unknown> {
  if (entry.encryptedCredentials === undefined) return entry
  try {
    if (
      typeof entry.encryptedCredentials !== 'string' ||
      entry.headers !== undefined ||
      entry.env !== undefined
    )
      throw new Error()
    const data = JSON.parse(
      requireVault(vault).decryptString(Buffer.from(entry.encryptedCredentials, 'base64')),
    )
    if (data.target !== binding(name, entry)) throw new Error()
    const copy = { ...entry }
    delete copy.encryptedCredentials
    return {
      ...copy,
      ...(data.headers && { headers: data.headers }),
      ...(data.env && { env: data.env }),
    }
  } catch {
    throw new Error(
      'General Agent MCP configuration: Cannot unlock credentials for this server. Restore the original configuration or replace its credentials.',
    )
  }
}

const sensitive =
  /^(?:authorization|proxy-authorization|cookie|set-cookie|password|secret|token|access[_-]?token|refresh[_-]?token|api[_-]?key|client[_-]?secret)$/i
export function redactor(server: AgentMcpServer) {
  const secrets = new Set<string>()
  function add(value: string) {
    if (value) secrets.add(value)
    const token = /^(?:Bearer|Basic)\s+(.+)$/i.exec(value)?.[1]
    if (token) secrets.add(token)
  }
  if ('url' in server) {
    for (const value of Object.values(server.headers ?? {})) add(value)
    for (const [key, value] of new URL(server.url).searchParams)
      if (value.length >= 6 || sensitive.test(key)) add(value)
  } else {
    for (const [key, value] of Object.entries(server.env ?? {}))
      if (
        sensitive.test(key) ||
        /key|secret|token|password|credential|cookie|auth/i.test(key) ||
        value.length >= 12
      )
        add(value)
  }
  const sorted = [...secrets].sort((a, b) => b.length - a.length)
  return (text: string) => {
    for (const secret of sorted) text = text.replaceAll(secret, '[redacted]')
    return text
      .replace(/\b(Bearer|Basic)\s+[a-z0-9._~+/=-]+/gi, '$1 [redacted]')
      .replace(
        /(["']?(?:password|access[_-]?token|refresh[_-]?token|api[_-]?key|client[_-]?secret|authorization|token|secret)["']?\s*[:=]\s*["']?)[^"',\s&}]+/gi,
        '$1[redacted]',
      )
  }
}

export function sanitizeResult(value: unknown, clean: (text: string) => string): unknown {
  if (typeof value === 'string') return clean(value)
  if (Array.isArray(value)) return value.map((item) => sanitizeResult(item, clean))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      clean(key),
      sensitive.test(key) ? '[redacted]' : sanitizeResult(item, clean),
    ]),
  )
}
