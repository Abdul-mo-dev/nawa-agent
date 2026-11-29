import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { isHiddenEntry, isSupportedTreeFile } from '../folder-tree'

export interface ScannedFile {
  path: string
  mtimeMs: number
  sizeBytes: number
  sourceHash?: string
}

export interface ScanResult {
  files: ScannedFile[]
  /** the walk hit a budget, so `files` is not the full set under the root */
  truncated: boolean
}

export const SCAN_MAX_DEPTH = 32
export const SCAN_MAX_FILES = 200_000

/**
 * Every supported, visible file under `root` with the stat fields the index keys
 * on. Symlinked directories are not followed (a Dirent reports them as
 * symlinks, not directories), and the walk is bounded by depth and file count.
 */
export function scanFiles(
  root: string,
  limits: { maxDepth?: number; maxFiles?: number } = {},
): ScanResult {
  const maxDepth = limits.maxDepth ?? SCAN_MAX_DEPTH
  const maxFiles = limits.maxFiles ?? SCAN_MAX_FILES
  const out: ScannedFile[] = []
  let truncated = false
  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth) {
      truncated = true
      return
    }
    let dirents: import('node:fs').Dirent[]
    try {
      dirents = readdirSync(dir, { withFileTypes: true })
    } catch {
      truncated = true
      return
    }
    for (const ent of dirents) {
      if (out.length >= maxFiles) {
        truncated = true
        return
      }
      const path = join(dir, ent.name)
      if (ent.isDirectory()) {
        if (!isHiddenEntry(dir, ent.name, true)) walk(path, depth + 1)
      } else if (
        ent.isFile() &&
        isSupportedTreeFile(ent.name) &&
        !isHiddenEntry(dir, ent.name, false)
      ) {
        const st = statOrNull(path)
        if (st) {
          try {
            st.sourceHash = fingerprintSync(path)
            out.push(st)
          } catch {
            truncated = true
          }
        } else truncated = true
      }
    }
  }
  walk(root, 0)
  return { files: out, truncated }
}

/** Runs in the extraction worker, with bounded memory even for large documents. */
export function fingerprintSync(path: string): string {
  const before = statSync(path, { bigint: true })
  const hash = createHash('sha256'),
    buffer = Buffer.allocUnsafe(256 * 1024)
  const fd = openSync(path, 'r')
  try {
    let count: number
    while ((count = readSync(fd, buffer, 0, buffer.length, null)) > 0)
      hash.update(buffer.subarray(0, count))
  } finally {
    closeSync(fd)
  }
  const after = statSync(path, { bigint: true })
  if (
    before.ino !== after.ino ||
    before.dev !== after.dev ||
    before.size !== after.size ||
    before.mtimeNs !== after.mtimeNs ||
    before.ctimeNs !== after.ctimeNs
  )
    throw new Error('Source changed during verification.')
  return hash.digest('hex')
}

export function statOrNull(path: string): ScannedFile | null {
  try {
    const st = statSync(path)
    return st.isFile() ? { path, mtimeMs: st.mtimeMs, sizeBytes: st.size } : null
  } catch {
    return null
  }
}
