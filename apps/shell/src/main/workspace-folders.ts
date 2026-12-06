// Modified for Nawa: product branding and upgrade compatibility.
import { EDITOR_DIALOG_EXTENSIONS } from '@nawa/file-formats'
import { constants, existsSync, lstatSync, realpathSync, type Dirent } from 'node:fs'
import {
  access,
  mkdir,
  open,
  opendir,
  readFile,
  readdir,
  realpath,
  rename,
  stat,
  unlink,
} from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { FolderRoot, FolderListing } from '../shared/home-api'
import type {
  WorkspaceScope,
  WorkspaceScopeDirectory,
  WorkspaceScopeFile,
} from '../shared/workspace-api'

const MAX_ROOTS = 32
const MAX_ENTRIES = 10_000
const MAX_SCOPE_FILES = 256
const MAX_SCOPE_DIRECTORIES = 512
const MAX_SCOPE_DEPTH = 32
const OFFICE_EXTENSIONS = new Set(EDITOR_DIALOG_EXTENSIONS)

function validPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 32_768 &&
    !value.includes('\0') &&
    isAbsolute(value)
  )
}

/** path.relative handles filesystem roots and Windows drive/UNC boundaries correctly. */
export function containsPath(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

async function hasVisibleSubfolder(directory: string): Promise<boolean> {
  try {
    const entries = await opendir(directory)
    for await (const entry of entries) {
      if (entry.isDirectory() && !hidden(directory, entry.name, true)) return true
    }
  } catch {
    // Unreadable directories cannot expose expandable children.
  }
  return false
}

function samePath(a: string, b: string): boolean {
  return relative(a, b) === ''
}

function hidden(dir: string, name: string, directory: boolean): boolean {
  const lower = name.toLowerCase()
  return (
    name.startsWith('.') ||
    name.startsWith('~$') ||
    (directory
      ? lower === 'node_modules' ||
        lower === '__macosx' ||
        (lower === 'assets' && existsSync(join(dir, name, '.nawa-assets.json')))
      : lower === 'thumbs.db' || lower === 'desktop.ini')
  )
}

function supported(name: string): boolean {
  return OFFICE_EXTENSIONS.has(extname(name).slice(1).toLowerCase())
}

function nameOrder(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name, undefined, { numeric: true })
}

export interface WorkspaceFolderStoreOptions {
  statePath: string
  /** Used ONCE to migrate the old single-folder workspace; never used after an empty list is saved. */
  initialRoot?: () => string
}

/**
 * Only metadata is written by this store. Native picker results, never renderer-provided
 * paths, are passed to add(). List/read operations require an explicitly registered root.
 */
export class WorkspaceFolderStore {
  private roots: string[] = []
  private loaded: Promise<void> | null = null
  private writes: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: WorkspaceFolderStoreOptions) {}

  private async initialize(): Promise<void> {
    try {
      const data: unknown = JSON.parse(await readFile(this.options.statePath, 'utf8'))
      if (
        !data ||
        typeof data !== 'object' ||
        !('roots' in data) ||
        !Array.isArray(data.roots) ||
        !('version' in data) ||
        data.version !== 1
      ) {
        throw new Error(
          'The workspace folder list is invalid. Restore its backup before adding folders.',
        )
      }
      const roots: string[] = []
      for (const path of data.roots) {
        if (!validPath(path)) throw new Error('The workspace folder list contains an invalid path.')
        const normalized = resolve(path)
        if (!roots.some((root) => samePath(root, normalized))) roots.push(normalized)
      }
      if (roots.length > MAX_ROOTS) throw new Error('The workspace folder limit was exceeded.')
      const consolidated = roots.filter(
        (candidate, index) =>
          !roots.some((parent, other) => other !== index && containsPath(parent, candidate)),
      )
      if (consolidated.length !== roots.length) await this.persist(consolidated)
      this.roots = consolidated
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const oldRoot = this.options.initialRoot?.()
      let roots: string[] = []
      if (oldRoot) {
        try {
          roots = [await this.canonicalDirectory(oldRoot)]
        } catch {
          /* no usable legacy root */
        }
      }
      await this.persist(roots)
      this.roots = roots
    }
  }

  /** Load the persisted root list before using its synchronous accessors. */
  ready(): Promise<void> {
    if (!this.loaded) {
      this.loaded = this.initialize().catch((error) => {
        this.loaded = null
        throw error
      })
    }
    return this.loaded
  }

  private async canonicalDirectory(path: string): Promise<string> {
    if (!validPath(path)) throw new Error('Choose an existing absolute folder path.')
    const canonical = await realpath(path)
    if (!(await stat(canonical)).isDirectory())
      throw new Error('The selected path is not a folder.')
    await access(canonical, constants.R_OK)
    return canonical
  }

  private async persist(roots: string[]): Promise<void> {
    await mkdir(dirname(this.options.statePath), { recursive: true })
    const temporary = `${this.options.statePath}.${randomUUID()}.tmp`
    try {
      const handle = await open(temporary, 'wx', 0o600)
      try {
        await handle.writeFile(JSON.stringify({ version: 1, roots }, null, 2) + '\n', 'utf8')
        await handle.sync()
      } finally {
        await handle.close()
      }
      await rename(temporary, this.options.statePath)
    } finally {
      await unlink(temporary).catch(() => {})
    }
  }

  private mutate<T>(action: () => Promise<T>): Promise<T> {
    const result = this.writes.then(async () => {
      await this.ready()
      return action()
    })
    this.writes = result.catch(() => {})
    return result
  }

  private async describe(path: string): Promise<FolderRoot> {
    let usable = false
    let readable = false
    try {
      // A root replaced by a symlink is not silently granted access to its new destination.
      readable = samePath(await this.canonicalDirectory(path), path)
      if (readable) {
        await access(path, constants.W_OK)
        usable = true
      }
    } catch {
      /* Keep disconnected/missing roots visible so the user can detach them. */
    }
    return { path, name: basename(path) || path, usable, readable, removable: true }
  }

  /** Main-process view of roots already loaded from the persisted workspace list. */
  registeredRoots(): readonly string[] {
    return [...this.roots]
  }

  async list(): Promise<FolderRoot[]> {
    await this.ready()
    await this.writes
    return Promise.all(this.roots.map((root) => this.describe(root)))
  }

  async add(pickerPath: string): Promise<FolderRoot> {
    return this.mutate(async () => {
      const canonical = await this.canonicalDirectory(pickerPath)
      const existing = this.roots.find((root) => containsPath(root, canonical))
      // Return the picked child for navigation, but keep its already-mounted parent as the tree root.
      if (existing) return this.describe(canonical)
      const remaining = this.roots.filter((root) => !containsPath(canonical, root))
      if (remaining.length >= MAX_ROOTS) throw new Error(`You can add up to ${MAX_ROOTS} folders.`)
      const firstChild = this.roots.findIndex((root) => containsPath(canonical, root))
      const insertAt = firstChild < 0 ? remaining.length : Math.min(firstChild, remaining.length)
      const next = [...remaining.slice(0, insertAt), canonical, ...remaining.slice(insertAt)]
      await this.persist(next)
      this.roots = next
      return this.describe(canonical)
    })
  }

  async remove(path: string): Promise<void> {
    if (!validPath(path)) throw new Error('Invalid workspace folder.')
    return this.mutate(async () => {
      // Do not stat/realpath here: disconnected roots must still be removable.
      const next = this.roots.filter((root) => !samePath(root, path))
      if (next.length === this.roots.length) return
      await this.persist(next)
      this.roots = next
    })
  }
  /** Confirmed source operations rebase root locators in one durable write. */
  async relocateRoots(oldPath: string, newPath: string): Promise<void> {
    return this.mutate(async () => {
      const next = this.roots.map((root) =>
        containsPath(oldPath, root) ? resolve(newPath, relative(oldPath, root)) : root,
      )
      if (next.every((root, index) => root === this.roots[index])) return
      const unique = [...new Set(next)].filter(
        (root, index, roots) =>
          !roots.some(
            (parent, other) =>
              other !== index && !samePath(root, parent) && containsPath(parent, root),
          ),
      )
      await this.persist(unique)
      this.roots = unique
    })
  }

  /** Synchronous guard for the existing, explicitly user-invoked file-management handlers. */
  contains(path: unknown): path is string {
    if (!validPath(path)) return false
    try {
      const canonical = realpathSync.native(path)
      return this.roots.some((root) => {
        if (!containsPath(root, resolve(path)) || !containsPath(root, canonical)) return false
        return samePath(realpathSync.native(root), root)
      })
    } catch {
      return false
    }
  }

  isRoot(path: string): boolean {
    return this.roots.some((root) => samePath(root, resolve(path)))
  }

  async authorize(folder: string, path = folder): Promise<string> {
    await this.ready()
    if (!this.contains(folder) || !this.contains(path))
      throw new Error('This folder is not in the workspace.')
    if (!containsPath(resolve(folder), resolve(path)))
      throw new Error('The file is outside the selected chat folder.')
    const realFolder = await this.canonicalDirectory(folder)
    const canonical = await realpath(path)
    if (!containsPath(realFolder, canonical))
      throw new Error('The file is outside the selected chat folder.')
    // Reject aliases below the selected directory, even when their target is also authorized.
    if (!samePath(resolve(path), canonical))
      throw new Error('Linked workspace entries are not supported.')
    return canonical
  }

  async authorizeFile(folder: string, path: string): Promise<string> {
    const canonical = await this.authorize(folder, path)
    const info = lstatSync(canonical)
    if (!info.isFile() || info.isSymbolicLink() || info.nlink > 1) {
      throw new Error('Choose a regular document, not a link or directory.')
    }
    if (info.size > 64 * 1024 * 1024) throw new Error('This file exceeds the 64 MiB chat limit.')
    if (!supported(canonical))
      throw new Error('This document format is not supported in folder chat.')
    return canonical
  }

  async listFolder(dir: string, starred: ReadonlySet<string> = new Set()): Promise<FolderListing> {
    let canonical: string
    let entries: Dirent[]
    try {
      canonical = await this.authorize(dir)
      entries = await readdir(canonical, { withFileTypes: true })
    } catch (error) {
      // A deleted/disconnected directory in a registered root is an ordinary Explorer state.
      // Keep unregistered paths and existing linked entries behind the authorization guard.
      if (validPath(dir) && this.roots.some((root) => containsPath(root, resolve(dir)))) {
        let missing: boolean
        try {
          missing = !(await stat(dir)).isDirectory()
        } catch (cause) {
          missing = ['ENOENT', 'ENOTDIR'].includes((cause as NodeJS.ErrnoException).code || '')
        }
        if (missing) return { dir: resolve(dir), folders: [], files: [], missing: true }
      }
      throw error
    }
    if (entries.length > MAX_ENTRIES)
      throw new Error('This directory has too many entries. Choose a smaller subfolder.')
    const folders: FolderListing['folders'] = []
    const files: FolderListing['files'] = []
    for (const entry of entries.sort(nameOrder)) {
      if (entry.isSymbolicLink() || hidden(canonical, entry.name, entry.isDirectory())) continue
      // Explorer can manage all ordinary files; AI content reads still enforce supported().
      if (!entry.isDirectory() && !entry.isFile()) continue
      const path = join(canonical, entry.name)
      try {
        const info = await stat(path)
        if (entry.isDirectory()) {
          folders.push({
            path,
            name: entry.name,
            mtimeMs: info.mtimeMs,
            hasSubfolders: await hasVisibleSubfolder(path),
          })
        } else if (info.nlink === 1) {
          files.push({
            path,
            name: entry.name,
            ext: extname(path).slice(1).toLowerCase(),
            mtimeMs: info.mtimeMs,
            sizeBytes: info.size,
            starred: starred.has(path),
          })
        }
      } catch {
        /* A concurrent rename must not discard the rest of the listing. */
      }
    }
    return { dir: canonical, folders, files }
  }

  async scope(folder: string): Promise<WorkspaceScope> {
    const root = await this.authorize(folder)
    const queue = [{ path: root, depth: 0 }]
    const paths: string[] = []
    const files: WorkspaceScopeFile[] = []
    const directories: WorkspaceScopeDirectory[] = []
    const dirIndex = new Map<string, WorkspaceScopeDirectory>()
    const ensureDir = (path: string, depth: number): WorkspaceScopeDirectory => {
      let entry = dirIndex.get(path)
      if (!entry) {
        entry = {
          path,
          name: path === root ? basename(path) || path : basename(path),
          depth,
          fileCount: 0,
          totalBytes: 0,
        }
        dirIndex.set(path, entry)
        directories.push(entry)
      }
      return entry
    }
    ensureDir(root, 0)
    let visited = 0
    let truncated = false
    while (queue.length && visited < MAX_SCOPE_DIRECTORIES && paths.length < MAX_SCOPE_FILES) {
      const current = queue.shift()!
      visited++
      // Recheck on each awaited iteration: removing a root revokes outstanding scans too.
      await this.authorize(folder, current.path)
      const dirEntry = ensureDir(current.path, current.depth)
      let entries
      try {
        entries = await readdir(current.path, { withFileTypes: true })
      } catch {
        truncated = true
        continue
      }
      if (entries.length > MAX_ENTRIES) truncated = true
      for (const entry of entries.sort(nameOrder).slice(0, MAX_ENTRIES)) {
        if (entry.isSymbolicLink() || hidden(current.path, entry.name, entry.isDirectory()))
          continue
        const path = join(current.path, entry.name)
        if (entry.isDirectory()) {
          if (current.depth >= MAX_SCOPE_DEPTH || queue.length + visited >= MAX_SCOPE_DIRECTORIES) {
            truncated = true
          } else {
            queue.push({ path, depth: current.depth + 1 })
            ensureDir(path, current.depth + 1)
          }
        } else if (entry.isFile() && supported(entry.name)) {
          if (paths.length >= MAX_SCOPE_FILES) {
            truncated = true
            break
          }
          try {
            const info = await stat(path)
            if (!info.isFile() || info.nlink !== 1) continue
            paths.push(path)
            files.push({
              path,
              name: entry.name,
              ext: extname(entry.name).slice(1).toLowerCase(),
              sizeBytes: info.size,
              mtimeMs: info.mtimeMs,
            })
            dirEntry.fileCount += 1
            dirEntry.totalBytes += info.size
          } catch {
            /* A concurrent rename must not discard the rest of the listing. */
          }
        }
      }
    }
    return { paths, truncated: truncated || queue.length > 0, files, directories }
  }

  /** Directory inventory for folder chat: every visited subfolder with direct file counts. */
  async listDirectories(folder: string): Promise<WorkspaceScopeDirectory[]> {
    const scope = await this.scope(folder)
    return scope.directories ?? []
  }

  /** Filename search inside a chat folder (case-insensitive substring, capped). */
  async searchFiles(folder: string, query: string, limit = 50): Promise<WorkspaceScopeFile[]> {
    const needle = query.trim().toLowerCase()
    if (!needle) return []
    const cap = Math.max(1, Math.min(200, Math.floor(limit) || 50))
    const scope = await this.scope(folder)
    const matches = (scope.files ?? []).filter((file) => file.name.toLowerCase().includes(needle))
    return matches.slice(0, cap)
  }
}
