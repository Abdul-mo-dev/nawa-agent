import { lstat, open, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const MAX_WIKI_NOTE_BYTES = 1024 * 1024

export function insideWikiRoot(root: string, path: string): boolean {
  const rel = relative(resolve(root), resolve(path))
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/** The configured note folder applies only when it actually contains this note. */
export function wikiRootFor(fromPath: string, configuredRoot: string, override?: string): string {
  if (override) {
    if (fromPath && !insideWikiRoot(override, fromPath))
      throw new Error('Note is outside its wiki scope.')
    return resolve(override)
  }
  if (fromPath)
    return configuredRoot && insideWikiRoot(configuredRoot, fromPath)
      ? resolve(configuredRoot)
      : dirname(resolve(fromPath))
  return configuredRoot ? resolve(configuredRoot) : ''
}

/** A resolved note cannot turn a relative link into a symlink/junction escape. */
export async function safeWikiPath(path: string, root?: string): Promise<string | null> {
  try {
    const absolute = resolve(path)
    const base = resolve(root || dirname(absolute))
    if (!insideWikiRoot(base, absolute)) return null
    const realRoot = await realpath(base)
    const parts = relative(base, absolute).split(sep).filter(Boolean)
    let current = base
    for (const part of parts) {
      current = join(current, part)
      const info = await lstat(current)
      if (info.isSymbolicLink() || (info.isFile() && info.nlink > 1)) return null
    }
    const actual = await realpath(absolute)
    return insideWikiRoot(realRoot, actual) ? actual : null
  } catch {
    return null
  }
}

/** Bounded reads keep graph/index requests from loading enormous text files. */
export async function readWikiText(path: string, root?: string): Promise<string> {
  const safe = await safeWikiPath(path, root)
  if (!safe) throw new Error('Note is outside its wiki scope.')
  const handle = await open(safe, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.nlink > 1 || info.size > MAX_WIKI_NOTE_BYTES)
      throw new Error('Note exceeds the wiki read limit.')
    const buffer = Buffer.alloc(MAX_WIKI_NOTE_BYTES + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length)
      if (bytesRead === 0) break
      length += bytesRead
    }
    if (length > MAX_WIKI_NOTE_BYTES) throw new Error('Note exceeds the wiki read limit.')
    return buffer
      .subarray(0, length)
      .toString('utf8')
      .replace(/^\uFEFF/, '')
  } finally {
    await handle.close()
  }
}
