import { randomUUID } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, relative } from 'node:path'
import {
  authorizePath,
  hashFile,
  regularFile,
  validAbsolute,
  within,
} from '../directory-actions/file-safety'
import { confirmedMissing } from './source'

export type PreparationKind = 'search' | 'analysis'
interface Pipeline {
  hash: string
  profile: string
  rebind?: boolean
}
interface SavedFile {
  folder: string
  path: string
  retired?: boolean
  search?: Pipeline
  analysis?: Pipeline
}
interface ObservedFile extends SavedFile {
  work?: Partial<Record<PreparationKind, 'running' | 'waiting-for-save' | 'retrying'>>
  stamp?: string
  stableSince?: number
  verifiedStamp?: string
  verifiedAt?: number
  missingSince?: number
  retry?: Partial<Record<PreparationKind, number>>
}
interface Options {
  stateDirectory: string
  roots(): Promise<string[]>
  refresh(
    kind: PreparationKind,
    folder: string,
    path: string,
    profile: string,
    signal: AbortSignal,
  ): Promise<void>
  remove(kind: PreparationKind, path: string, signal: AbortSignal): Promise<void>
  changed(directory?: string): void
  recordIdentity?(path: string): void
  /** Injected only by tests; production uses directory notifications plus polling. */
  watchDirectory?: typeof watch
  now?: () => number
  stableMs?: number
  missingMs?: number
}
const kinds: PreparationKind[] = ['analysis', 'search']
const key = (path: string) =>
  process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
const MAX_FILES = 4096
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024
const POLL_MS = 30000
const VERIFY_MS = 300000

/** Tracks only explicitly prepared paths. Parsing and validation stay in the native services. */
export class PreparedFileRefresh {
  private files = new Map<string, ObservedFile>()
  private watchers = new Map<string, FSWatcher>()
  private paused = new Set<PreparationKind>()
  private pauseVersion: Record<PreparationKind, number> = { analysis: 0, search: 0 }
  private clearVersion: Record<PreparationKind, number> = { analysis: 0, search: 0 }
  private controller = new AbortController()
  private timer?: ReturnType<typeof setTimeout>
  private interval?: ReturnType<typeof setInterval>
  private running?: Promise<void>
  private writes: Promise<void> = Promise.resolve()
  private stopped = false
  private manifest: string
  private loadError?: Error
  private readonly ready: Promise<void>
  private readonly now: () => number
  private readonly stableMs: number
  private readonly missingMs: number
  private relocationHolds = 0
  holdRelocation(): () => void {
    this.relocationHolds++
    let released = false
    return () => {
      if (released) return
      released = true
      this.relocationHolds--
      this.schedule()
    }
  }

  async statuses(paths: string[]) {
    await this.ready
    return paths.map((path) => {
      const saved = this.files.get(key(path))
      const entry = saved?.retired ? undefined : saved
      return {
        path,
        search: this.pipelineStatus(entry, 'search'),
        analysis: this.pipelineStatus(entry, 'analysis'),
        limitReached: !entry && this.files.size >= MAX_FILES,
      }
    })
  }
  private pipelineStatus(entry: ObservedFile | undefined, kind: PreparationKind) {
    return {
      enrolled: !!entry?.[kind],
      state: !entry?.[kind]
        ? 'not-enrolled'
        : this.relocationHolds
          ? 'reconciling-source'
          : this.paused.has(kind)
            ? 'paused'
            : (entry.work?.[kind] ??
              ((entry.retry?.[kind] ?? 0) > this.now() ? 'retrying' : 'idle')),
      retryAt: entry?.retry?.[kind] ?? null,
    }
  }
  /** A journaled delete revokes enrollment even when the name was already reused. */
  async deleted(path: string, directory: boolean): Promise<void> {
    await this.ready
    for (const entry of this.files.values()) {
      if (key(entry.path) === key(path) || (directory && within(path, entry.path)))
        entry.retired = true
    }
    await this.save()
    this.schedule()
  }
  /** Rebind explicit enrollment after a confirmed operation, including across restarts. */
  async relocate(oldPath: string, newPath: string, directory: boolean): Promise<void> {
    await this.ready
    // Wait for admitted work; it can only publish its original, verified revision.
    await this.running
    for (const [id, entry] of [...this.files]) {
      if (key(entry.path) !== key(oldPath) && !(directory && within(oldPath, entry.path))) continue
      this.files.delete(id)
      entry.path = resolve(newPath, relative(oldPath, entry.path))
      if (key(entry.folder) === key(oldPath) || (directory && within(oldPath, entry.folder)))
        entry.folder = resolve(newPath, relative(oldPath, entry.folder))
      else if (!within(entry.folder, entry.path)) entry.folder = dirname(entry.path)
      entry.stamp = undefined
      entry.verifiedStamp = undefined
      if (entry.search) entry.search = { ...entry.search, rebind: true }
      this.files.set(key(entry.path), entry)
    }
    await this.save()
    this.schedule()
  }

  constructor(private options: Options) {
    this.manifest = join(options.stateDirectory, 'prepared-files-v1.json')
    this.now = options.now ?? Date.now
    this.stableMs = options.stableMs ?? 1500
    this.missingMs = options.missingMs ?? 5000
    this.ready = this.load()
  }
  private async load(): Promise<void> {
    try {
      const stat = await lstat(this.manifest)
      if (stat.size > MAX_MANIFEST_BYTES) throw new Error('Refresh manifest exceeds 16 MiB.')
      const saved = JSON.parse(await readFile(this.manifest, 'utf8'))
      if (saved.version !== 1 || !Array.isArray(saved.files) || saved.files.length > MAX_FILES)
        throw new Error('Invalid refresh manifest.')
      if (Array.isArray(saved.paused))
        for (const kind of kinds) if (saved.paused.includes(kind)) this.paused.add(kind)
      for (const file of saved.files.slice(0, MAX_FILES)) {
        try {
          validAbsolute(file.folder)
          validAbsolute(file.path)
          if (!within(file.folder, file.path) || key(file.folder) === key(file.path)) continue
          const entry: ObservedFile = { folder: file.folder, path: file.path }
          if (file.retired === true) entry.retired = true
          for (const kind of kinds) {
            const pipeline = file[kind]
            if (
              pipeline &&
              typeof pipeline.hash === 'string' &&
              /^[a-f0-9]{64}$/.test(pipeline.hash) &&
              typeof pipeline.profile === 'string' &&
              pipeline.profile.length <= 128
            )
              entry[kind] = {
                hash: pipeline.hash,
                profile: pipeline.profile,
                ...(pipeline.rebind === true ? { rebind: true } : {}),
              }
          }
          if (entry.search || entry.analysis) this.files.set(key(entry.path), entry)
        } catch {
          /* Ignore malformed records; they confer no indexing scope. */
        }
      }
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT')
        this.loadError = new Error(
          `Cannot load ${this.manifest}. Existing registrations preserved. ${String(cause)}`,
        )
    }
  }
  start(): void {
    if (this.stopped || this.interval) return
    this.interval = setInterval(() => this.schedule(), POLL_MS)
    this.interval.unref()
    this.schedule()
  }
  private save(): Promise<void> {
    if (this.loadError) return Promise.reject(this.loadError)
    const files: SavedFile[] = [...this.files.values()].map(
      ({ folder, path, search, analysis, retired }) => ({
        folder,
        path,
        search,
        analysis,
        retired,
      }),
    )
    const content = JSON.stringify({ version: 1, files, paused: [...this.paused] })
    if (Buffer.byteLength(content) > MAX_MANIFEST_BYTES)
      return Promise.reject(
        new Error('Automatic refresh limit reached (16 MiB). Clear unused registrations.'),
      )
    const write = async () => {
      if (this.stopped) return
      await mkdir(dirname(this.manifest), { recursive: true })
      const temporary = this.manifest + '.' + randomUUID() + '.tmp'
      try {
        await writeFile(temporary, content, { flag: 'wx', mode: 0o600 })
        await rename(temporary, this.manifest)
      } finally {
        await rm(temporary, { force: true }).catch(() => undefined)
      }
    }
    const result = this.writes.then(write, write)
    this.writes = result.catch(() => undefined)
    return result
  }
  async remember(
    kind: PreparationKind,
    folder: string,
    sources: { path: string; hash: string }[],
    profile = '',
  ): Promise<void> {
    const pauseVersion = this.pauseVersion[kind],
      clearVersion = this.clearVersion[kind]
    await this.ready
    if (this.stopped) return
    if (this.loadError) throw this.loadError
    if (profile.length > 128) throw new Error('Invalid refresh profile.')
    const roots = await this.options.roots()
    await authorizePath(roots, folder)
    const authorized: { path: string; hash: string }[] = []
    for (const source of sources) {
      if (!within(folder, source.path) || !/^[a-f0-9]{64}$/.test(source.hash)) continue
      try {
        await regularFile(roots, source.path, Number.MAX_SAFE_INTEGER)
      } catch {
        continue
      }
      authorized.push(source)
    }
    if (this.stopped || this.clearVersion[kind] !== clearVersion) return
    const before = new Map(this.files)
    const wasPaused = this.paused.has(kind)
    const added = new Set(authorized.map((s) => key(s.path)).filter((id) => !before.has(id)))
    if (added.size + before.size > MAX_FILES)
      throw new Error('Automatic refresh limit reached (4096 files).')
    for (const source of authorized) {
      const id = key(source.path)
      const current = this.files.get(id)
      const entry: ObservedFile = {
        folder,
        path: source.path,
        ...(current?.retired ? {} : current),
      }
      entry[kind] = { hash: source.hash, profile }
      if (entry.retry) delete entry.retry[kind]
      this.files.set(id, entry)
    }
    if (this.pauseVersion[kind] === pauseVersion) this.paused.delete(kind)
    const updated = new Map(this.files)
    try {
      await this.save()
    } catch (cause) {
      for (const source of authorized) {
        const id = key(source.path)
        if (this.files.get(id) !== updated.get(id)) continue
        const old = before.get(id)
        if (old) this.files.set(id, old)
        else this.files.delete(id)
      }
      if (wasPaused) this.paused.add(kind)
      throw cause
    }
    this.start()
    this.schedule()
  }
  async forget(kind: PreparationKind, folder: string): Promise<void> {
    this.clearVersion[kind]++
    await this.ready
    for (const [id, entry] of this.files)
      if (within(folder, entry.path)) {
        delete entry[kind]
        if (!entry.analysis && !entry.search) this.files.delete(id)
      }
    await this.save()
    this.schedule()
  }
  /** Stop remains stopped until the user explicitly prepares this engine again. */
  pause(kind: PreparationKind): void {
    this.pauseVersion[kind]++
    this.paused.add(kind)
    void this.ready.then(() => this.save()).catch(() => undefined)
  }
  private schedule(delay = this.stableMs): void {
    if (this.stopped || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.check().catch(() => undefined)
    }, delay)
    this.timer.unref()
  }
  private async syncWatchers(roots: string[]): Promise<void> {
    const directories = new Set(
      [...this.files.values()]
        .filter((file) => roots.some((root) => within(root, file.path)))
        .map((file) => dirname(file.path)),
    )
    for (const [dir, watcher] of this.watchers)
      if (!directories.has(dir)) {
        watcher.close()
        this.watchers.delete(dir)
      }
    for (const dir of directories) {
      if (this.stopped || this.watchers.has(dir) || this.watchers.size >= 128) continue
      try {
        await authorizePath(roots, dir)
        if (this.stopped) return
        const watcher = (this.options.watchDirectory ?? watch)(dir, { persistent: false }, () => {
          this.options.changed(dir)
          this.schedule()
        })
        watcher.on('error', () => {
          watcher.close()
          this.watchers.delete(dir)
        })
        this.watchers.set(dir, watcher)
      } catch {
        /* Polling covers unavailable directories and watcher limits. */
      }
    }
  }
  /** Public for deterministic integration checks; concurrent notifications share one pass. */
  async check(): Promise<void> {
    await this.ready
    if (this.stopped) return
    if (this.running) {
      this.schedule()
      return this.running
    }
    const run = this.run()
    this.running = run
    try {
      await run
    } finally {
      this.running = undefined
    }
  }
  private async run(): Promise<void> {
    if (this.relocationHolds) return
    const roots = await this.options.roots()
    await this.syncWatchers(roots)
    const work: Record<PreparationKind, (() => Promise<void>)[]> = { analysis: [], search: [] }
    for (const entry of [...this.files.values()]) {
      if (this.stopped) return
      if (!roots.some((root) => within(root, entry.path))) continue
      const time = this.now()
      try {
        await regularFile(roots, entry.path, Number.MAX_SAFE_INTEGER)
        if (entry.retired) {
          if (this.files.get(key(entry.path)) === entry) this.files.delete(key(entry.path))
          await this.save()
          continue
        }
        this.options.recordIdentity?.(entry.path)
        const stat = await lstat(entry.path)
        const stamp = JSON.stringify([stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino])
        entry.missingSince = undefined
        if (entry.stamp !== stamp) {
          entry.stamp = stamp
          entry.stableSince = time
          entry.work = { analysis: 'waiting-for-save', search: 'waiting-for-save' }
          this.options.changed(dirname(entry.path))
          this.schedule()
          continue
        }
        if (time - entry.stableSince! < this.stableMs) {
          this.schedule()
          continue
        }
        const retryDue = kinds.some(
          (kind) => entry.retry?.[kind] !== undefined && entry.retry[kind]! <= time,
        )
        if (!retryDue && entry.verifiedStamp === stamp && time - entry.verifiedAt! < VERIFY_MS)
          continue
        const hash = await hashFile(entry.path)
        entry.work = {}
        entry.verifiedStamp = stamp
        entry.verifiedAt = time
        // Separate promises keep an unavailable embedding service from blocking table preparation.
        for (const kind of kinds)
          work[kind].push(async () => {
            const pipeline = entry[kind]
            if (
              !pipeline ||
              entry.retired ||
              this.relocationHolds ||
              this.files.get(key(entry.path)) !== entry ||
              this.paused.has(kind) ||
              (!pipeline.rebind && pipeline.hash === hash) ||
              (entry.retry?.[kind] ?? 0) > time
            )
              return
            try {
              entry.work ??= {}
              entry.work[kind] = 'running'
              await this.options.refresh(
                kind,
                entry.folder,
                entry.path,
                pipeline.profile,
                this.controller.signal,
              )
              if (this.stopped || entry[kind] !== pipeline) return
              if ((await hashFile(entry.path)) !== hash) {
                entry.verifiedStamp = undefined
                this.schedule()
                return
              }
              pipeline.hash = hash
              delete pipeline.rebind
              if (entry.retry) delete entry.retry[kind]
              await this.save()
            } catch {
              entry.retry ??= {}
              entry.retry[kind] = this.now() + 60000
              entry.work![kind] = 'retrying'
            } finally {
              if (entry.work?.[kind] === 'running') delete entry.work[kind]
              this.options.changed(dirname(entry.path))
            }
          })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') continue
        try {
          if (!(await confirmedMissing(roots, entry.path))) continue
          if (entry.missingSince === undefined) {
            entry.missingSince = time
            this.options.changed(dirname(entry.path))
            this.schedule(this.missingMs)
            continue
          }
          if (time - entry.missingSince < this.missingMs) {
            this.schedule(this.missingMs)
            continue
          }
          // A confirmed deletion ends consent, including paused pipelines. A later
          // file with the same name must be explicitly prepared by the user.
          if (this.files.get(key(entry.path)) !== entry) continue
          entry.retired = true
          await this.save()
          this.options.changed(dirname(entry.path))
          for (const kind of kinds) {
            if (!entry[kind]) continue
            work[kind].push(async () => {
              if (this.files.get(key(entry.path)) !== entry) return
              await this.options.remove(kind, entry.path, this.controller.signal)
              if (this.files.get(key(entry.path)) !== entry) return
              delete entry[kind]
              if (!entry.search && !entry.analysis) this.files.delete(key(entry.path))
              await this.save()
            })
          }
        } catch {
          /* Disconnected roots and access errors never justify cache deletion. */
        }
      }
    }
    await Promise.allSettled(
      kinds.map(async (kind) => {
        for (const job of work[kind]) {
          if (this.stopped) return
          try {
            await job()
          } catch {
            /* Retry deletion when access and the engine are available. */
          }
        }
      }),
    )
  }
  stop(): void {
    this.stopped = true
    this.controller.abort()
    clearTimeout(this.timer)
    clearInterval(this.interval)
    for (const watcher of this.watchers.values()) watcher.close()
    this.watchers.clear()
  }
}
