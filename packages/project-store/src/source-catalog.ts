import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, mkdirSync } from 'node:fs'
import { lstat, opendir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { ArtifactStatus, SourceOperation, SourceStatus } from './source-types.js'

const { DatabaseSync } = createRequire(import.meta.url)(
  'node:' + 'sqlite',
) as typeof import('node:sqlite')
const key = (path: string) =>
  process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
const inside = (parent: string, path: string) => {
  const part = relative(key(parent), key(path))
  return !part || (!part.startsWith('..' + sep) && part !== '..' && !isAbsolute(part))
}

/** Stream bytes and reject a changing file; no document bytes are retained in the catalog. */
export async function fingerprintSource(path: string): Promise<string> {
  const before = await lstat(path, { bigint: true })
  if (!before.isFile() || before.isSymbolicLink()) throw new Error('Source is not a regular file.')
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  const after = await lstat(path, { bigint: true })
  if (
    ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].some(
      (field) => before[field as keyof typeof before] !== after[field as keyof typeof after],
    )
  )
    throw new Error('Source changed during verification. Retry using the current file.')
  return hash.digest('hex')
}

/** One main-process catalog per user-data directory. Engines keep their specialized storage. */
export class SourceCatalog {
  private db: import('node:sqlite').DatabaseSync
  private pending = new Map<string, Promise<SourceStatus>>()
  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS sources(id TEXT PRIMARY KEY,path_key TEXT UNIQUE,path TEXT NOT NULL,kind TEXT NOT NULL,body TEXT NOT NULL,fs_identity TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS source_aliases(source_id TEXT NOT NULL,path TEXT NOT NULL,at REAL NOT NULL,PRIMARY KEY(source_id,path));
      CREATE TABLE IF NOT EXISTS source_events(id INTEGER PRIMARY KEY AUTOINCREMENT,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS source_event_consumers(consumer TEXT NOT NULL,event_id INTEGER NOT NULL,PRIMARY KEY(consumer,event_id));
      CREATE TABLE IF NOT EXISTS source_artifacts(source_id TEXT NOT NULL,kind TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(source_id,kind));`)
  }
  private row(path: string): SourceStatus | undefined {
    const row = this.db.prepare('SELECT body FROM sources WHERE path_key=?').get(key(path)) as
      { body: string } | undefined
    return row ? JSON.parse(row.body) : undefined
  }
  known(path: string): SourceStatus | undefined {
    return this.row(path)
  }
  byId(id: string): SourceStatus | undefined {
    const row = this.db.prepare('SELECT body FROM sources WHERE id=?').get(id) as
      { body: string } | undefined
    return row ? JSON.parse(row.body) : undefined
  }
  private put(value: SourceStatus, identity?: string): void {
    this.db
      .prepare(
        `INSERT INTO sources(id,path_key,path,kind,body,fs_identity) VALUES(?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET path_key=excluded.path_key,path=excluded.path,kind=excluded.kind,body=excluded.body,
      fs_identity=CASE WHEN excluded.fs_identity='' THEN sources.fs_identity ELSE excluded.fs_identity END
      ON CONFLICT(path_key) DO NOTHING`,
      )
      .run(
        value.sourceId,
        key(value.path),
        value.path,
        value.kind,
        JSON.stringify(value),
        identity ?? '',
      )
  }
  observe(path: string, verify = true): Promise<SourceStatus> {
    if (!isAbsolute(path)) return Promise.reject(new Error('Source path must be absolute.'))
    const id = `${key(path)}:${verify ? 'hash' : 'metadata'}`
    const active = this.pending.get(id)
    if (active) return active
    const work = this.observeOnce(resolve(path), verify).finally(() => {
      if (this.pending.get(id) === work) this.pending.delete(id)
    })
    this.pending.set(id, work)
    return work
  }
  private async observeOnce(path: string, verify: boolean): Promise<SourceStatus> {
    let previous = this.row(path)
    const now = Date.now()
    try {
      const stat = await lstat(path)
      if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory()))
        throw new Error('Linked and special sources are not followed.')
      const kind = stat.isDirectory() ? 'directory' : 'file'
      let directoryRevision: string | null = null,
        metadataComplete = true
      if (kind === 'directory') {
        const entries: [string, boolean][] = []
        for await (const entry of await opendir(path)) {
          if (entries.length >= 10000) {
            metadataComplete = false
            break
          }
          entries.push([entry.name, entry.isDirectory()])
        }
        if (metadataComplete)
          directoryRevision = createHash('sha256')
            .update(JSON.stringify(entries.sort()))
            .digest('hex')
      }
      const metadataSignature = JSON.stringify([stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino])
      const hash = kind === 'file' && verify ? await fingerprintSource(path) : null
      if (previous) {
        const current = this.byId(previous.sourceId)
        if (current && key(current.path) !== key(path))
          return {
            ...previous,
            availability: 'unknown',
            verificationBasis: 'unavailable',
            checkedAt: now,
            reason: 'Source moved during verification. Check its new location.',
          }
      }
      const identity = stat.ino ? `${stat.dev}:${stat.ino}:${stat.birthtimeMs}` : ''
      if (!previous) previous = this.row(path)
      // An external relocation requires a unique filesystem identity and an absent old
      // path. Copies have separate identities; content can change independently of a move.
      if (!previous && identity && stat.birthtimeMs > 0) {
        const matches = this.db
          .prepare('SELECT body FROM sources WHERE fs_identity=? AND path_key IS NOT NULL')
          .all(identity) as { body: string }[]
        if (matches.length === 1) {
          const candidate = JSON.parse(matches[0]!.body) as SourceStatus
          if (candidate.kind === kind) {
            try {
              await lstat(candidate.path)
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                this.move(candidate.path, path, kind === 'directory')
                previous = this.row(path)
              }
            }
          }
        }
      }
      // A confirmed deletion followed by a recreation receives a new identity.
      if (previous?.availability === 'missing-confirmed') {
        this.db.prepare('UPDATE sources SET path_key=NULL WHERE id=?').run(previous.sourceId)
        previous = undefined
      }
      const value: SourceStatus = {
        sourceId: previous?.sourceId ?? randomUUID(),
        path,
        kind,
        availability: 'available',
        revision:
          kind === 'directory'
            ? directoryRevision
            : (hash ??
              (previous?.metadataSignature === metadataSignature ? previous.revision : null)),
        contentHash: hash ?? previous?.contentHash ?? null,
        checkedAt: now,
        verifiedAt: hash ? now : (previous?.verifiedAt ?? null),
        verificationBasis: hash ? 'hash' : 'metadata',
        previousPaths: previous?.previousPaths ?? [],
        metadataSignature,
        metadataComplete,
        ...(!metadataComplete
          ? {
              reason:
                'Directory inventory exceeded 10,000 direct entries; its revision remains unchecked.',
            }
          : {}),
      }
      this.put(value, identity)
      return this.row(path) ?? value
    } catch (error) {
      if (previous) {
        const current = this.byId(previous.sourceId)
        if (current && key(current.path) !== key(path))
          return {
            ...previous,
            availability: 'unknown',
            verificationBasis: 'unavailable',
            checkedAt: now,
            reason: 'Source moved during verification. Check its new location.',
          }
      }
      const code = (error as NodeJS.ErrnoException).code
      const value: SourceStatus = {
        sourceId: previous?.sourceId ?? randomUUID(),
        path,
        kind: previous?.kind ?? 'file',
        availability:
          previous?.availability === 'missing-confirmed'
            ? 'missing-confirmed'
            : code === 'EACCES' || code === 'EPERM'
              ? 'access-denied'
              : code === 'ENOENT'
                ? 'offline'
                : 'unknown',
        revision: previous?.revision ?? null,
        contentHash: previous?.contentHash ?? null,
        checkedAt: now,
        verifiedAt: previous?.verifiedAt ?? null,
        verificationBasis: 'unavailable',
        reason: error instanceof Error ? error.message : String(error),
        previousPaths: previous?.previousPaths ?? [],
      }
      this.put(value)
      return value
    }
  }
  /** Call only after a verified filesystem operation; the journal is durable before consumers run. */
  move(oldPath: string, newPath: string, directory: boolean): SourceOperation {
    if (!isAbsolute(oldPath) || !isAbsolute(newPath))
      throw new Error('Source paths must be absolute.')
    return this.transaction(() => {
      const rows = this.db.prepare('SELECT body FROM sources WHERE path_key IS NOT NULL').all() as {
        body: string
      }[]
      const moved = rows
        .map((row) => JSON.parse(row.body) as SourceStatus)
        .filter(
          (source) =>
            key(source.path) === key(oldPath) || (directory && inside(oldPath, source.path)),
        )
      if (!moved.length)
        moved.push({
          sourceId: randomUUID(),
          path: oldPath,
          kind: directory ? 'directory' : 'file',
          availability: 'unknown',
          revision: null,
          contentHash: null,
          checkedAt: Date.now(),
          verifiedAt: null,
          verificationBasis: 'unavailable',
          previousPaths: [],
        })
      for (const source of moved) {
        const target = resolve(newPath, relative(oldPath, source.path))
        const displaced = this.row(target)
        if (displaced && displaced.sourceId !== source.sourceId) {
          displaced.availability = 'missing-confirmed'
          displaced.reason = 'Source was replaced by another file.'
          this.db
            .prepare('UPDATE sources SET path_key=NULL,body=? WHERE id=?')
            .run(JSON.stringify(displaced), displaced.sourceId)
        }
        this.db
          .prepare('INSERT OR IGNORE INTO source_aliases VALUES(?,?,?)')
          .run(source.sourceId, source.path, Date.now())
        source.previousPaths = [...new Set([...source.previousPaths, source.path])].slice(-32)
        source.path = target
        this.put(source)
      }
      return this.event({ kind: 'move', oldPath, newPath, directory, createdAt: Date.now() })
    })
  }
  deleted(path: string, directory = false): SourceOperation {
    return this.transaction(() => {
      const rows = this.db.prepare('SELECT body FROM sources WHERE path_key IS NOT NULL').all() as {
        body: string
      }[]
      for (const row of rows) {
        const source = JSON.parse(row.body) as SourceStatus
        if (key(source.path) !== key(path) && !(directory && inside(path, source.path))) continue
        this.put({
          ...source,
          availability: 'missing-confirmed',
          checkedAt: Date.now(),
          verificationBasis: 'unavailable',
          reason: 'Source deletion was confirmed.',
        })
      }
      return this.event({ kind: 'delete', oldPath: path, directory, createdAt: Date.now() })
    })
  }
  private event(value: Omit<SourceOperation, 'id'>): SourceOperation {
    value = { ...value, token: randomUUID() }
    const result = this.db
      .prepare('INSERT INTO source_events(body) VALUES(?)')
      .run(JSON.stringify(value))
    return { ...value, id: Number(result.lastInsertRowid) }
  }
  operations(consumer: string): SourceOperation[] {
    return (
      this.db
        .prepare(
          'SELECT id,body FROM source_events WHERE id NOT IN (SELECT event_id FROM source_event_consumers WHERE consumer=?) ORDER BY id',
        )
        .all(consumer) as { id: number; body: string }[]
    ).map((row) => ({ ...JSON.parse(row.body), id: row.id }))
  }
  acknowledge(consumer: string, id: number): void {
    this.db.prepare('INSERT OR IGNORE INTO source_event_consumers VALUES(?,?)').run(consumer, id)
  }
  artifact(value: ArtifactStatus): void {
    this.db
      .prepare('INSERT OR REPLACE INTO source_artifacts VALUES(?,?,?)')
      .run(value.sourceId, value.kind, JSON.stringify(value))
  }
  artifacts(sourceId: string): ArtifactStatus[] {
    return (
      this.db.prepare('SELECT body FROM source_artifacts WHERE source_id=?').all(sourceId) as {
        body: string
      }[]
    ).map((row) => JSON.parse(row.body))
  }
  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  close(): void {
    this.db.close()
  }
}
const catalogs = new Map<string, SourceCatalog>()
export function getSourceCatalog(userDataPath: string): SourceCatalog {
  const id = key(userDataPath)
  let catalog = catalogs.get(id)
  if (!catalog) {
    catalog = new SourceCatalog(join(userDataPath, 'sources', 'catalog-v1.sqlite3'))
    catalogs.set(id, catalog)
  }
  return catalog
}
