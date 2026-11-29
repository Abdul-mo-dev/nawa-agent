// Modified for Nawa: product branding and upgrade compatibility.
import { lstat, mkdir, readdir, rm, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join, resolve } from 'node:path'

export const PASTED_FILE_TTL_MS = 7 * 24 * 60 * 60 * 1000

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
const SESSION_SNAPSHOT_NAME = new RegExp(`^${UUID}\\.xlsx$`, 'i')
const IMPORT_DIRECTORY_NAME = new RegExp(`^${UUID}$`, 'i')
const PRIVATE_DIRECTORY_NAME = new RegExp(`^[1-9][0-9]*-${UUID}$`, 'i')
const OWNED_PASTED_FILE = /^pasted-[0-9]{8}-[0-9]{6}-[0-9]+\.(?:png|jpe?g|gif|webp)$/i

export interface SessionTemporaryResources {
  readonly snapshotPath: string
  readonly importTempDir?: string | undefined
}

interface CleanupSessionResourcesOptions extends SessionTemporaryResources {
  readonly tempRoot: string
  readonly closeSidecar: () => Promise<unknown>
}

function isDirectOwnedChild(path: string, parent: string, namePattern: RegExp): boolean {
  const resolvedPath = resolve(path)
  return dirname(resolvedPath) === resolve(parent) && namePattern.test(basename(resolvedPath))
}

/**
 * Close the sidecar first, remove its snapshot second, then remove a converted
 * CSV/XLS directory. Every filesystem deletion is constrained to an app-owned
 * temp root and filename shape.
 */
export async function cleanupSessionResources(
  options: CleanupSessionResourcesOptions,
): Promise<void> {
  try {
    await options.closeSidecar()
  } catch {
    // Continue with owned temp cleanup even when the sidecar is already gone.
  }
  await cleanupWorkbookSnapshot(options.tempRoot, options.snapshotPath)
  if (options.importTempDir !== undefined) {
    await cleanupImportTempDirectory(options.tempRoot, options.importTempDir)
  }
}

export async function cleanupImportTempDirectory(
  tempRoot: string,
  importTempDir: string,
): Promise<void> {
  const importRoot = join(tempRoot, 'nawa-imports')
  if (!isDirectOwnedChild(importTempDir, importRoot, IMPORT_DIRECTORY_NAME)) return
  await rm(importTempDir, { recursive: true, force: true }).catch(() => undefined)
}

/**
 * Remove only old regular files created by savePastedImage. Arbitrary files,
 * directories, symlinks, and even similarly named nested paths are untouched.
 */
export async function cleanupExpiredPastedFiles(
  tempRoot: string,
  now = Date.now(),
): Promise<string[]> {
  const dir = join(tempRoot, 'nawa-pasted')
  const cutoff = now - PASTED_FILE_TTL_MS
  const removed: string[] = []
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return removed
  }
  for (const entry of entries) {
    if (!entry.isFile() || !OWNED_PASTED_FILE.test(entry.name)) continue
    const path = join(dir, entry.name)
    try {
      const info = await lstat(path)
      if (!info.isFile() || info.mtimeMs >= cutoff) continue
      await unlink(path)
      removed.push(path)
    } catch {
      // Best-effort startup cleanup; another tab/process may win the race.
    }
  }
  return removed
}

/** Plain OOXML working copies live in a private, process-owned directory, never beside the source/recovery file. */
export async function createWorkbookScratchDirectory(tempRoot: string): Promise<string> {
  const root = join(tempRoot, 'nawa-sheets-private')
  await mkdir(root, { recursive: true, mode: 0o700 })
  const directory = join(root, `${process.pid}-${randomUUID()}`)
  await mkdir(directory, { mode: 0o700 })
  return directory
}
export async function cleanupWorkbookScratchDirectory(
  tempRoot: string,
  directory: string,
): Promise<void> {
  if (!isDirectOwnedChild(directory, join(tempRoot, 'nawa-sheets-private'), PRIVATE_DIRECTORY_NAME))
    return
  await rm(directory, { recursive: true, force: true }).catch(() => undefined)
}
export async function cleanupWorkbookSnapshot(
  tempRoot: string,
  snapshotPath: string,
): Promise<void> {
  if (
    isDirectOwnedChild(snapshotPath, join(tempRoot, 'nawa-sheets-sessions'), SESSION_SNAPSHOT_NAME)
  ) {
    await rm(snapshotPath, { force: true }).catch(() => undefined)
  } else if (SESSION_SNAPSHOT_NAME.test(basename(snapshotPath))) {
    await cleanupWorkbookScratchDirectory(tempRoot, dirname(snapshotPath))
  }
}
/** A forced process exit cannot run finally. On the next launch remove only workspaces belonging to dead PIDs. */
export async function cleanupAbandonedWorkbookScratch(tempRoot: string): Promise<void> {
  const root = join(tempRoot, 'nawa-sheets-private')
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !PRIVATE_DIRECTORY_NAME.test(entry.name)) continue
    const pid = Number(entry.name.split('-')[0])
    if (pid === process.pid || !Number.isSafeInteger(pid)) continue
    try {
      process.kill(pid, 0)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH')
        await cleanupWorkbookScratchDirectory(tempRoot, join(root, entry.name))
    }
  }
}
