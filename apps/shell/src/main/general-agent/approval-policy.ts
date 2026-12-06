import { constants, type BigIntStats } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import type { AgentPolicyApproval, AgentReadScope } from '../../shared/general-agent-policy'
import {
  authorizePath,
  safeName,
  samePath,
  validAbsolute,
  within,
} from '../directory-actions/file-safety'
import type { PiApproval } from './pi'

const MAX_TEXT_BYTES = 2 * 1024 * 1024
const MAX_TEXT_CHARS = 24_000
const MAX_ENTRIES = 500
const MAX_DIRECTORY_OFFSET = 10_000

type ReadRequest = {
  name: 'read_in_scope' | 'list_in_scope'
  path: string
  offset: number
  limit: number
}

function ordinaryPath(value: string): void {
  if (!value || value.length > 4096 || /[\p{Cc}]/u.test(value) || /^[\\/]{2}/.test(value))
    throw new Error('Use an ordinary local path inside the task read scope.')
  const normalized = value.replaceAll('\\', '/')
  const tail = /^[a-z]:\//i.test(normalized) ? normalized.slice(3) : normalized
  if (
    (process.platform !== 'win32' && /^[a-z]:/i.test(normalized)) ||
    tail.split('/').some((part) => part && part !== '.' && !safeName(part))
  )
    throw new Error('Path traversal, device paths and path aliases are not allowed.')
}

/** Capture identity before the accepted task starts, then retain this exact scope for its lifetime. */
export async function captureReadScope(root: string): Promise<AgentReadScope> {
  validAbsolute(root)
  ordinaryPath(root)
  const canonical = await realpath(root)
  ordinaryPath(canonical)
  await authorizePath([canonical], canonical)
  const info = await lstat(canonical, { bigint: true })
  if (!info.isDirectory()) throw new Error('The task read scope must be a local directory.')
  return Object.freeze({ root: canonical, device: String(info.dev), inode: String(info.ino) })
}

async function checkScope(scope: AgentReadScope): Promise<void> {
  validAbsolute(scope.root)
  ordinaryPath(scope.root)
  const info = await lstat(scope.root, { bigint: true })
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    String(info.dev) !== scope.device ||
    String(info.ino) !== scope.inode ||
    !samePath(await realpath(scope.root), scope.root)
  )
    throw new Error('The approved task directory changed. Start a new task to approve it again.')
}

function boundedInteger(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum)
    throw new Error(`Use an integer from ${minimum} to ${maximum}.`)
  return value as number
}

function decodeRequest(scope: AgentReadScope, request: PiApproval): ReadRequest | undefined {
  if (request.name !== 'read_in_scope' && request.name !== 'list_in_scope') return undefined
  const args = request.input
  if (!args || typeof args !== 'object' || Array.isArray(args))
    throw new Error('Invalid scoped read arguments.')
  if (Object.keys(args).some((key) => !['path', 'offset', 'limit'].includes(key)))
    throw new Error('Unexpected scoped read argument.')
  const reference = args.path ?? (request.name === 'list_in_scope' ? '.' : undefined)
  if (typeof reference !== 'string') throw new Error('Provide the path to read.')
  ordinaryPath(reference)
  const path = isAbsolute(reference) ? resolve(reference) : resolve(scope.root, reference)
  if (!within(scope.root, path)) throw new Error('Path is outside the approved task read scope.')
  return {
    name: request.name,
    path,
    offset: boundedInteger(
      args.offset,
      0,
      0,
      request.name === 'read_in_scope' ? MAX_TEXT_BYTES : MAX_DIRECTORY_OFFSET,
    ),
    limit: boundedInteger(
      args.limit,
      request.name === 'read_in_scope' ? 12_000 : 200,
      1,
      request.name === 'read_in_scope' ? MAX_TEXT_CHARS : MAX_ENTRIES,
    ),
  }
}

async function authorize(scope: AgentReadScope, path: string): Promise<BigIntStats> {
  await checkScope(scope)
  await authorizePath([scope.root], path)
  return lstat(path, { bigint: true })
}

/** This decision applies only to the guarded host tools below, never Pi's native or MCP tools. */
export async function scopedReadApproval(
  scope: AgentReadScope,
  request: PiApproval,
): Promise<AgentPolicyApproval | undefined> {
  try {
    const parsed = decodeRequest(scope, request)
    if (!parsed) return undefined
    const info = await authorize(scope, parsed.path)
    if (
      parsed.name === 'read_in_scope'
        ? !info.isFile() || info.nlink !== 1n || info.size > MAX_TEXT_BYTES
        : !info.isDirectory()
    )
      return undefined
    return {
      mode: 'scoped-read',
      root: scope.root,
      targets: [parsed.path],
      reason: 'Allowed by the user-selected read policy for this task directory.',
    }
  } catch {
    return undefined
  }
}

function unchanged(before: BigIntStats, after: BigIntStats): boolean {
  return (
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.size === after.size &&
    before.mtimeNs === after.mtimeNs &&
    before.ctimeNs === after.ctimeNs &&
    before.nlink === after.nlink
  )
}

/** Reads through the checked handle; revalidation happens before any bytes are returned to the model. */
async function readText(scope: AgentReadScope, request: ReadRequest, signal: AbortSignal) {
  signal.throwIfAborted()
  const expected = await authorize(scope, request.path)
  if (!expected.isFile() || expected.nlink !== 1n || expected.size > MAX_TEXT_BYTES)
    throw new Error('Use an individual UTF-8 text file up to 2 MiB with one filesystem link.')
  const file = await open(
    request.path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  )
  try {
    const opened = await file.stat({ bigint: true })
    if (!opened.isFile() || !unchanged(expected, opened))
      throw new Error('The file changed while opening. Retry the read.')
    const bytes = Buffer.alloc(Number(opened.size))
    let position = 0
    while (position < bytes.length) {
      signal.throwIfAborted()
      const { bytesRead } = await file.read(bytes, position, bytes.length - position, position)
      if (!bytesRead) throw new Error('The file changed while reading. Retry the read.')
      position += bytesRead
    }
    if (
      !unchanged(opened, await file.stat({ bigint: true })) ||
      !unchanged(opened, await authorize(scope, request.path))
    )
      throw new Error('The file or its location changed while reading. Retry the read.')
    signal.throwIfAborted()
    if (bytes.includes(0)) throw new Error('This scoped tool reads UTF-8 text files only.')
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw new Error('This scoped tool reads UTF-8 text files only.')
    }
    const end = Math.min(text.length, request.offset + request.limit)
    return {
      path: request.path,
      offset: request.offset,
      text: text.slice(request.offset, end),
      totalCharacters: text.length,
      nextOffset: end < text.length ? end : null,
    }
  } finally {
    await file.close()
  }
}

async function listDirectory(scope: AgentReadScope, request: ReadRequest, signal: AbortSignal) {
  signal.throwIfAborted()
  const before = await authorize(scope, request.path)
  if (!before.isDirectory()) throw new Error('Select a directory to list.')
  const directory = await opendir(request.path)
  const entries: { name: string; kind: 'file' | 'directory' }[] = []
  let scanned = 0
  let nextOffset: number | null = null
  let scanLimitReached = false
  try {
    for await (const entry of directory) {
      signal.throwIfAborted()
      if (scanned >= MAX_DIRECTORY_OFFSET) {
        scanLimitReached = true
        break
      }
      if (scanned++ < request.offset) continue
      if (entries.length >= request.limit) {
        nextOffset = scanned - 1
        break
      }
      if (!safeName(entry.name) || entry.isSymbolicLink()) continue
      try {
        const info = await authorize(scope, resolve(request.path, entry.name))
        if (info.isDirectory()) entries.push({ name: entry.name, kind: 'directory' })
        else if (info.isFile() && info.nlink === 1n)
          entries.push({ name: entry.name, kind: 'file' })
      } catch {
        // Entries changed during listing or linked entries are never admitted as scoped targets.
      }
    }
  } finally {
    // Async iteration normally closes the handle; close an aborted pre-iteration handle as well.
    await directory.close().catch(() => undefined)
  }
  if (!unchanged(before, await authorize(scope, request.path)))
    throw new Error('The directory changed while listing. Retry the listing.')
  signal.throwIfAborted()
  return { path: request.path, entries, offset: request.offset, nextOffset, scanLimitReached }
}

export function createScopedReadTools(captured: AgentReadScope) {
  const scope = Object.freeze({ ...captured })
  let closed = false
  return {
    definitions: [
      {
        name: 'read_in_scope',
        description:
          'Read a UTF-8 text file inside the user-approved task directory without another prompt. ' +
          'Paths are relative to that directory or absolute within it. Text is paged by character ' +
          'offset; use nextOffset to continue. Files are limited to 2 MiB. Links are rejected.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'File inside the approved task directory.' },
            offset: { type: 'integer', minimum: 0, description: 'Zero-based character offset.' },
            limit: { type: 'integer', minimum: 1, maximum: MAX_TEXT_CHARS },
          },
          required: ['path'],
          additionalProperties: false,
        },
      },
      {
        name: 'list_in_scope',
        description:
          'List ordinary files and directories inside the user-approved task directory without ' +
          'another prompt. Nonrecursive, filesystem order. Use nextOffset for another page. ' +
          'Linked and special entries are omitted. At most 10,000 directory entries are scanned.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Directory, default the approved task root.' },
            offset: { type: 'integer', minimum: 0, maximum: MAX_DIRECTORY_OFFSET },
            limit: { type: 'integer', minimum: 1, maximum: MAX_ENTRIES },
          },
          additionalProperties: false,
        },
      },
    ],
    async execute(request: PiApproval, signal: AbortSignal): Promise<string> {
      if (closed) throw new Error('This task read scope has expired.')
      signal.throwIfAborted()
      const parsed = decodeRequest(scope, request)
      if (!parsed) throw new Error('Unknown scoped read tool.')
      const result =
        parsed.name === 'read_in_scope'
          ? await readText(scope, parsed, signal)
          : await listDirectory(scope, parsed, signal)
      if (closed) throw new Error('This task read scope has expired.')
      return JSON.stringify(result)
    },
    async close(): Promise<void> {
      closed = true
    },
  }
}
