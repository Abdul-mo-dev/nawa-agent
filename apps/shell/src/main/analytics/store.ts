import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import type { Dataset, AnalyticsResult, SourceRef } from '../../shared/analytics-api'
const { DatabaseSync } = createRequire(import.meta.url)(
  'node:' + 'sqlite',
) as typeof import('node:sqlite')
export interface FileRecord {
  path: string
  hash: string
  size: number
  mtime: number
  ctime: number
  state: string
  error: string
  imported: number
}
export interface StoredDataset {
  data: Dataset
  rawTable: string
  typedTable: string | null
  tableKey: string
}
export interface StoreOptions {
  readOnly?: boolean
  initialize?: boolean
}
export const tableName = (prefix: 'ar' | 'at') => `${prefix}_${randomUUID().replaceAll('-', '')}`
export function quotedTable(name: string): string {
  if (!/^(ar|at)_[a-f0-9]{32}$/.test(name)) throw new Error('Invalid internal table identifier.')
  return `"${name}"`
}
export class AnalyticsStore {
  readonly db: import('node:sqlite').DatabaseSync
  constructor(
    readonly path: string,
    options: StoreOptions = {},
  ) {
    this.db = new DatabaseSync(path, {
      readOnly: options.readOnly === true,
      allowExtension: false,
      enableDoubleQuotedStringLiterals: false,
    })
    try {
      // Configure lock handling before any operation that can acquire a database lock.
      this.db.exec('PRAGMA busy_timeout=5000; PRAGMA temp_store=FILE; PRAGMA cache_size=-16384;')
      if (options.readOnly) this.db.exec('PRAGMA query_only=ON')
      else if (options.initialize !== false)
        this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS analytics_files(path TEXT PRIMARY KEY,hash TEXT NOT NULL,size INTEGER NOT NULL,mtime REAL NOT NULL,ctime REAL NOT NULL,state TEXT NOT NULL,error TEXT NOT NULL,imported REAL NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS analytics_datasets(id TEXT PRIMARY KEY,path TEXT NOT NULL,table_key TEXT NOT NULL,raw_table TEXT NOT NULL,typed_table TEXT,data TEXT NOT NULL) STRICT;
      CREATE INDEX IF NOT EXISTS analytics_dataset_path ON analytics_datasets(path);
      CREATE TABLE IF NOT EXISTS analytics_results(id TEXT PRIMARY KEY,created REAL NOT NULL,sources TEXT NOT NULL,body TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS analytics_receipts(id TEXT PRIMARY KEY,created REAL NOT NULL,sources TEXT NOT NULL,body TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS analytics_source_history(path TEXT PRIMARY KEY,body TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS analytics_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT;`)
    } catch (e) {
      this.db.close()
      throw e
    }
  }
  file(path: string): FileRecord | undefined {
    return this.db.prepare('SELECT * FROM analytics_files WHERE path=?').get(path) as unknown as
      FileRecord | undefined
  }
  files(): FileRecord[] {
    return this.db.prepare('SELECT * FROM analytics_files').all() as unknown as FileRecord[]
  }
  putFile(record: FileRecord): void {
    this.db
      .prepare('INSERT OR REPLACE INTO analytics_files VALUES(?,?,?,?,?,?,?,?)')
      .run(
        record.path,
        record.hash,
        record.size,
        record.mtime,
        record.ctime,
        record.state,
        record.error,
        record.imported,
      )
  }
  datasets(paths?: readonly string[]): StoredDataset[] {
    const allowed = paths ? new Set(paths) : null
    return (
      this.db.prepare('SELECT * FROM analytics_datasets').all() as unknown as {
        path: string
        data: string
        raw_table: string
        typed_table: string | null
        table_key: string
      }[]
    )
      .filter((r) => !allowed || allowed.has(r.path))
      .map((r) => ({
        data: JSON.parse(r.data),
        rawTable: r.raw_table,
        typedTable: r.typed_table,
        tableKey: r.table_key,
      }))
  }
  dataset(id: string): StoredDataset | undefined {
    const r = this.db.prepare('SELECT * FROM analytics_datasets WHERE id=?').get(id) as
      { data: string; raw_table: string; typed_table: string | null; table_key: string } | undefined
    return r
      ? {
          data: JSON.parse(r.data),
          rawTable: r.raw_table,
          typedTable: r.typed_table,
          tableKey: r.table_key,
        }
      : undefined
  }
  previousDatasets(paths: readonly string[]): StoredDataset[] {
    return paths.flatMap((path) => {
      const current = this.datasets([path])
      if (current.length) return current
      const row = this.db
        .prepare('SELECT body FROM analytics_source_history WHERE path=?')
        .get(path) as { body: string } | undefined
      return row
        ? (JSON.parse(row.body) as { data: Dataset; tableKey: string }[]).map((record) => ({
            ...record,
            rawTable: '',
            typedTable: null,
          }))
        : []
    })
  }
  knownPaths(): string[] {
    return [
      ...new Set([
        ...this.files().map((file) => file.path),
        ...(
          this.db.prepare('SELECT path FROM analytics_source_history').all() as unknown as {
            path: string
          }[]
        ).map((row) => row.path),
      ]),
    ]
  }
  forgetReceipts(paths: readonly string[]): void {
    const allowed = new Set(paths)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const table of ['analytics_receipts', 'analytics_results'])
        for (const row of this.db.prepare(`SELECT id,sources FROM ${table}`).all() as unknown as {
          id: string
          sources: string
        }[])
          if ((JSON.parse(row.sources) as SourceRef[]).some((source) => allowed.has(source.path)))
            this.db.prepare(`DELETE FROM ${table} WHERE id=?`).run(row.id)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  putDataset(record: StoredDataset): void {
    const d = record.data
    this.db
      .prepare('INSERT OR REPLACE INTO analytics_datasets VALUES(?,?,?,?,?,?)')
      .run(d.id, d.path, record.tableKey, record.rawTable, record.typedTable, JSON.stringify(d))
  }
  dropTable(name: string | null): void {
    if (name) this.db.exec(`DROP TABLE IF EXISTS ${quotedTable(name)}`)
  }
  replaceFile(record: FileRecord, datasets: StoredDataset[]): void {
    const previous = this.datasets([record.path])
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('DELETE FROM analytics_datasets WHERE path=?').run(record.path)
      for (const d of datasets) this.putDataset(d)
      this.putFile(record)
      for (const d of previous) {
        this.dropTable(d.rawTable)
        this.dropTable(d.typedTable)
      }
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  clear(paths: readonly string[]): void {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const ds = this.datasets(paths)
      for (const path of paths) {
        const policies = ds
          .filter((record) => record.data.path === path)
          .map((record) => ({ data: record.data, tableKey: record.tableKey }))
        if (policies.length)
          this.db
            .prepare('INSERT OR REPLACE INTO analytics_source_history VALUES(?,?)')
            .run(path, JSON.stringify(policies))
      }
      for (const d of ds) {
        this.dropTable(d.rawTable)
        this.dropTable(d.typedTable)
        this.db.prepare('DELETE FROM analytics_datasets WHERE id=?').run(d.data.id)
      }
      const allowed = new Set(paths)
      for (const p of allowed) this.db.prepare('DELETE FROM analytics_files WHERE path=?').run(p)
      // Immutable result receipts retain their provenance when rebuildable tables are cleared.
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  relocate(oldPath: string, newPath: string): void {
    const archived = this.db
      .prepare('SELECT body FROM analytics_source_history WHERE path=?')
      .get(oldPath) as { body: string } | undefined
    if (archived) {
      const policies = (JSON.parse(archived.body) as { data: Dataset; tableKey: string }[]).map(
        (record) => ({ ...record, data: { ...record.data, path: newPath } }),
      )
      this.db
        .prepare('INSERT OR REPLACE INTO analytics_source_history VALUES(?,?)')
        .run(newPath, JSON.stringify(policies))
      this.db.prepare('DELETE FROM analytics_source_history WHERE path=?').run(oldPath)
    }
    const file = this.file(oldPath)
    if (!file) return
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const displaced = this.datasets([newPath])
      for (const d of displaced) {
        this.dropTable(d.rawTable)
        this.dropTable(d.typedTable)
      }
      this.db.prepare('DELETE FROM analytics_datasets WHERE path=?').run(newPath)
      this.db.prepare('DELETE FROM analytics_files WHERE path=?').run(newPath)
      for (const record of this.datasets([oldPath])) {
        // Keep stable dataset IDs and generations for unchanged bytes. Export paths remain historical.
        record.data = {
          ...record.data,
          path: newPath,
          profile: { ...record.data.profile, sqliteExport: undefined },
        }
        this.putDataset(record)
      }
      this.db.prepare('DELETE FROM analytics_files WHERE path=?').run(oldPath)
      this.putFile({ ...file, path: newPath })
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  result(id: string): AnalyticsResult | undefined {
    const r = this.db.prepare('SELECT body FROM analytics_results WHERE id=?').get(id) as
      { body: string } | undefined
    return r ? JSON.parse(r.body) : undefined
  }
  receipts(
    paths: readonly string[],
  ): Array<AnalyticsResult & { historical: true; retainedDetail: string }> {
    const allowed = new Set(paths)
    return (
      this.db
        .prepare('SELECT sources,body FROM analytics_receipts ORDER BY created DESC LIMIT 1000')
        .all() as unknown as { sources: string; body: string }[]
    )
      .filter((row) =>
        (JSON.parse(row.sources) as SourceRef[]).some((source) => allowed.has(source.path)),
      )
      .slice(0, 20)
      .map((row) => ({
        ...JSON.parse(row.body),
        historical: true,
        retainedDetail:
          'Saved result summary; source bytes and original tables may no longer be retained.',
      }))
  }
  saveResult(result: AnalyticsResult, keep: number): void {
    const body = JSON.stringify(result)
    if (Buffer.byteLength(body) > 4 * 1024 * 1024)
      throw new Error('Result receipt is too large. Narrow the query or output.')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db
        .prepare('INSERT INTO analytics_results VALUES(?,?,?,?)')
        .run(result.id, result.createdAt, JSON.stringify(result.sources), body)
      const receipt = {
        ...result,
        summary: {
          ...result.summary,
          tablePolicies: result.sources.map((source) => {
            const dataset = this.dataset(source.datasetId)?.data
            return { source, policy: dataset?.policy, approval: dataset?.approval }
          }),
        },
        rows: result.rows.slice(0, 20),
        outputTruncated: result.outputTruncated || result.rows.length > 20,
        displayedRows: Math.min(result.rows.length, 20),
      }
      let saved = JSON.stringify(receipt)
      if (Buffer.byteLength(saved) > 128 * 1024)
        saved = JSON.stringify({
          ...receipt,
          rows: [],
          summary: { note: 'Detailed output exceeded receipt storage limits.' },
          columns: [],
          parameters: [],
        })
      this.db
        .prepare('INSERT OR IGNORE INTO analytics_receipts VALUES(?,?,?,?)')
        .run(result.id, result.createdAt, JSON.stringify(result.sources), saved)
      this.db
        .prepare(
          'DELETE FROM analytics_results WHERE id IN (SELECT id FROM analytics_results ORDER BY created DESC LIMIT -1 OFFSET ?)',
        )
        .run(keep)
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  recover(): void {
    // Only the single writer calls this, before starting a new import/review/clear job.
    this.db
      .prepare(
        "UPDATE analytics_files SET state='failed',error='Import was interrupted. Retry importing this file.' WHERE state='importing'",
      )
      .run()
    const used = new Set(
      this.datasets().flatMap((d) => [d.rawTable, d.typedTable].filter((p): p is string => !!p)),
    )
    for (const r of this.db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as unknown as { name: string }[])
      if (/^(ar|at)_[a-f0-9]{32}$/.test(r.name) && !used.has(r.name)) this.dropTable(r.name)
  }
  reader(check: () => void, path = this.path): import('node:sqlite').DatabaseSync {
    const db = new DatabaseSync(path, {
      readOnly: true,
      allowExtension: false,
      enableDoubleQuotedStringLiterals: false,
    })
    db.exec(
      'PRAGMA query_only=ON; PRAGMA busy_timeout=5000; PRAGMA temp_store=FILE; PRAGMA cache_size=-16384;',
    )
    let calls = 0
    db.function('analytics_guard', { directOnly: true, deterministic: false }, () => {
      if (++calls % 256 === 0) check()
      return 1
    })
    if (typeof db.aggregate !== 'function') {
      db.close()
      throw new Error(
        'Structured analysis requires Node/Electron with node:sqlite aggregate support (Node 22.16 or newer).',
      )
    }
    // String accumulator also works with older @types/node aggregate contracts.
    // Decimal integers never pass through Number, including totals above signed 64-bit range.
    db.aggregate<string>('analytics_exact_sum', {
      useBigIntArguments: true,
      start: '',
      step: (s: string, v: unknown) => {
        if (v === null) return s
        if (typeof v !== 'bigint')
          throw new Error('Exact sums require validated integer/decimal values.')
        return (BigInt(s || '0') + v).toString()
      },
      result: (s: string) => (s === '' ? null : s),
    })
    db.aggregate<string>('analytics_exact_mean', {
      useBigIntArguments: true,
      start: '0,0',
      step: (s: string, v: unknown) => {
        if (v === null) return s
        if (typeof v !== 'bigint')
          throw new Error('Exact means require validated integer/decimal values.')
        const [sum, count] = s.split(',')
        return `${BigInt(sum!) + v},${BigInt(count!) + 1n}`
      },
      result: (s: string) => {
        const [sum, count] = s.split(',')
        return count === '0' ? null : JSON.stringify({ numerator: sum, denominator: count })
      },
    })
    db.aggregate<string>('analytics_exact_ratio', {
      useBigIntArguments: true,
      start: '0,0,0',
      step: (s: string, x: unknown, y: unknown) => {
        if (x === null || y === null)
          throw new Error(
            'Ratio-of-sums requires complete numerator/denominator values. Explicitly filter missing rows and report the exclusion.',
          )
        if (typeof x !== 'bigint' || typeof y !== 'bigint')
          throw new Error('Exact ratios require integer/decimal columns.')
        const [num, den, count] = s.split(',')
        return `${BigInt(num!) + x},${BigInt(den!) + y},${BigInt(count!) + 1n}`
      },
      result: (s: string) => {
        const [numerator, denominator, count] = s.split(',')
        return count === '0' ? null : JSON.stringify({ numerator, denominator, count })
      },
    })
    db.exec('BEGIN')
    return db
  }
  close(): void {
    this.db.close()
  }
}
