import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

export const MCP_RESULT_PAGE_CHARS = 6_000
const MAX_RESULT_BYTES = 4 * 1024 * 1024
const MAX_TASK_BYTES = 16 * 1024 * 1024
const MAX_RESULTS = 32
const ABANDONED_MS = 24 * 60 * 60 * 1000
const activeDirectories = new Set<string>()

type StoredResult = { file: string; bytes: number; characters: number; hash: string }
type Limits = { resultBytes?: number; taskBytes?: number; results?: number }

export type McpResultReference =
  | { stored: true; resultId: string; totalCharacters: number }
  | {
      stored: false
      reason: 'result-too-large' | 'task-quota-exceeded' | 'storage-unavailable'
    }

function integer(value: unknown, fallback: number, min: number, max: number, name: string) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    throw new Error(`${name} must be an integer between ${min} and ${max}.`)
  return value
}

function boundary(text: string, position: number) {
  if (
    position > 0 &&
    position < text.length &&
    /[\uD800-\uDBFF]/.test(text[position - 1]!) &&
    /[\uDC00-\uDFFF]/.test(text[position]!)
  )
    return position - 1
  return position
}

async function pruneResults(root: string) {
  if (!(await lstat(root).catch(() => undefined))?.isDirectory()) return
  // Only our own stale task folders are eligible. Live stores in this process are never pruned.
  const deadline = Date.now() - ABANDONED_MS
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^task-[A-Za-z0-9]+$/.test(entry.name)) continue
    const path = join(root, entry.name)
    if (activeDirectories.has(path)) continue
    const stat = await lstat(path).catch(() => undefined)
    if (stat?.isDirectory() && stat.mtimeMs < deadline)
      await rm(path, { recursive: true, force: true }).catch(() => {})
  }
}
export async function sweepMcpResults(directory: string) {
  const sessions = join(directory, 'sessions')
  if (!(await lstat(sessions).catch(() => undefined))?.isDirectory()) return
  for (const entry of await readdir(sessions, { withFileTypes: true })) {
    if (entry.isDirectory())
      await pruneResults(join(sessions, entry.name, 'mcp-results')).catch(() => {})
  }
}

/** A live task owns its opaque handles. No handle is resolved by constructing a path from input. */
export class McpResultStore {
  private readonly root: string
  private directory?: string
  private readonly entries = new Map<string, StoredResult>()
  private bytes = 0
  private closed = false
  private pending: Promise<unknown> = Promise.resolve()
  private readonly limits: Required<Limits>

  constructor(directory: string, limits: Limits = {}) {
    if (!isAbsolute(directory))
      throw new Error('MCP result storage requires an absolute directory.')
    this.root = join(directory, 'mcp-results')
    this.limits = {
      resultBytes: integer(
        limits.resultBytes,
        MAX_RESULT_BYTES,
        1,
        MAX_RESULT_BYTES,
        'Result limit',
      ),
      taskBytes: integer(limits.taskBytes, MAX_TASK_BYTES, 1, MAX_TASK_BYTES, 'Task limit'),
      results: integer(limits.results, MAX_RESULTS, 1, MAX_RESULTS, 'Result count limit'),
    }
  }

  private check(signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (this.closed) throw new Error('MCP results expired when their task finished.')
  }

  private run<T>(signal: AbortSignal | undefined, operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(async () => {
      this.check(signal)
      return operation()
    })
    this.pending = result.catch(() => undefined)
    return result
  }

  private async prepare() {
    if (this.directory) return this.directory
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    const root = await lstat(this.root)
    if (!root.isDirectory() || root.isSymbolicLink())
      throw new Error('Unavailable result directory.')
    await pruneResults(this.root)
    this.directory = await mkdtemp(join(this.root, 'task-'))
    activeDirectories.add(this.directory)
    return this.directory
  }

  save(text: string, signal?: AbortSignal): Promise<McpResultReference> {
    return this.run(signal, async () => {
      const bytes = Buffer.byteLength(text, 'utf8')
      if (bytes > this.limits.resultBytes) return { stored: false, reason: 'result-too-large' }
      if (this.entries.size >= this.limits.results || this.bytes + bytes > this.limits.taskBytes)
        return { stored: false, reason: 'task-quota-exceeded' }
      let file: string | undefined
      try {
        const directory = await this.prepare()
        this.check(signal)
        const token = randomUUID()
        const resultId = `mcp-result:${token}`
        file = join(directory, `${token}.json`)
        await writeFile(file, text, { encoding: 'utf8', flag: 'wx', mode: 0o600, signal })
        this.check(signal)
        this.entries.set(resultId, {
          file,
          bytes,
          characters: text.length,
          hash: createHash('sha256').update(text, 'utf8').digest('hex'),
        })
        this.bytes += bytes
        return { stored: true, resultId, totalCharacters: text.length }
      } catch {
        if (file) await rm(file, { force: true }).catch(() => {})
        this.check(signal)
        // Disk paths and operating-system error details are not model context.
        return { stored: false, reason: 'storage-unavailable' }
      }
    })
  }

  private async load(resultId: unknown, signal?: AbortSignal) {
    if (typeof resultId !== 'string' || !/^mcp-result:[\da-f-]{36}$/.test(resultId))
      throw new Error('Use an opaque resultId returned by an MCP call in this task.')
    const entry = this.entries.get(resultId)
    if (!entry)
      throw new Error('MCP result is unavailable in this task. Call the source tool again.')
    const file = await open(entry.file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(
      () => {
        throw new Error('MCP result was changed or expired.')
      },
    )
    try {
      const stat = await file.stat()
      if (!stat.isFile() || stat.nlink !== 1 || stat.size !== entry.bytes)
        throw new Error('MCP result was changed or expired.')
      const data = Buffer.alloc(entry.bytes + 1)
      let length = 0
      while (length < data.length) {
        this.check(signal)
        const part = await file.read(data, length, data.length - length, length)
        if (!part.bytesRead) break
        length += part.bytesRead
      }
      if (
        length !== entry.bytes ||
        createHash('sha256').update(data.subarray(0, length)).digest('hex') !== entry.hash
      )
        throw new Error('MCP result was changed or expired.')
      this.check(signal)
      if (this.directory) {
        const now = new Date()
        await utimes(this.directory, now, now).catch(() => {})
      }
      return { text: data.toString('utf8', 0, length), entry, resultId }
    } finally {
      await file.close()
    }
  }

  read(input: { resultId: unknown; offset?: unknown; maxChars?: unknown }, signal?: AbortSignal) {
    return this.run(signal, async () => {
      const maxChars = integer(
        input.maxChars,
        MCP_RESULT_PAGE_CHARS,
        256,
        MCP_RESULT_PAGE_CHARS,
        'maxChars',
      )
      const offset = integer(input.offset, 0, 0, MAX_RESULT_BYTES, 'offset')
      const { text, entry, resultId } = await this.load(input.resultId, signal)
      if (offset > text.length) throw new Error('Offset exceeds the stored result length.')
      const start = boundary(text, offset)
      const end = boundary(text, Math.min(start + maxChars, text.length))
      return {
        resultId,
        format: 'json',
        offset: start,
        totalCharacters: entry.characters,
        text: text.slice(start, end),
        ...(end < text.length ? { nextOffset: end } : {}),
      }
    })
  }

  search(
    input: {
      resultId: unknown
      query: unknown
      offset?: unknown
      maxMatches?: unknown
      caseSensitive?: unknown
    },
    signal?: AbortSignal,
  ) {
    return this.run(signal, async () => {
      if (typeof input.query !== 'string' || !input.query.length || input.query.length > 256)
        throw new Error('Search query must contain 1 to 256 characters.')
      if (input.caseSensitive !== undefined && typeof input.caseSensitive !== 'boolean')
        throw new Error('caseSensitive must be a boolean.')
      const limit = integer(input.maxMatches, 8, 1, 12, 'maxMatches')
      const offset = integer(input.offset, 0, 0, MAX_RESULT_BYTES, 'offset')
      const { text, entry, resultId } = await this.load(input.resultId, signal)
      if (offset > text.length) throw new Error('Offset exceeds the stored result length.')
      // Escaping makes this a bounded literal search, never a model-supplied regular expression.
      const expression = new RegExp(
        input.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        input.caseSensitive ? 'gu' : 'giu',
      )
      expression.lastIndex = boundary(text, offset)
      const matches: {
        offset: number
        endOffset: number
        snippetOffset: number
        snippet: string
      }[] = []
      let nextOffset: number | undefined
      for (let match = expression.exec(text); match; match = expression.exec(text)) {
        this.check(signal)
        if (matches.length === limit) {
          nextOffset = match.index
          break
        }
        const start = boundary(text, Math.max(0, match.index - 100))
        const end = boundary(text, Math.min(text.length, match.index + match[0].length + 100))
        matches.push({
          offset: match.index,
          endOffset: match.index + match[0].length,
          snippetOffset: start,
          snippet: text.slice(start, end),
        })
      }
      return {
        resultId,
        totalCharacters: entry.characters,
        matches,
        ...(nextOffset !== undefined ? { nextOffset } : {}),
      }
    })
  }

  async close() {
    this.closed = true
    await this.pending
    this.entries.clear()
    this.bytes = 0
    if (this.directory) {
      const directory = this.directory
      this.directory = undefined
      activeDirectories.delete(directory)
      // A cleanup failure must not replace the source tool's outcome. The handles
      // are already revoked; a later store prunes abandoned files after 24 hours.
      await rm(directory, { recursive: true, force: true }).catch(() => {})
    }
  }
}
