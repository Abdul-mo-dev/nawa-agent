import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const conversationDatabasePath = (userData: string) =>
  join(userData, 'history', 'conversations.sqlite3')

/** Open the common database without changing HistoryStore's independently versioned schema. */
export function openConversationDatabase(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(path)
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0)
  if (version > 4) {
    db.close()
    throw new Error(
      'This conversation database was created by a newer Nawa version. It was not modified.',
    )
  }
  db.exec(
    'PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;',
  )
  return db
}

/** Preserve old Pi-visible conversations and tool receipts, while leaving Pi native sessions and
 * the original database untouched. The migration is all-or-nothing and cannot resurrect deleted rows. */
export function migrateGeneralAgentHistory(db: DatabaseSync, legacyPath: string): number {
  db.exec(`CREATE TABLE IF NOT EXISTS application_migrations (
    name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL, imported_count INTEGER NOT NULL
  ) STRICT`)
  const migration = 'general-agent-history-v1'
  if (
    db.prepare('SELECT 1 FROM application_migrations WHERE name=?').get(migration) ||
    !existsSync(legacyPath)
  )
    return 0
  db.prepare('ATTACH DATABASE ? AS legacy_agent').run(legacyPath)
  try {
    db.exec('BEGIN IMMEDIATE')
    try {
      const tables = db
        .prepare("SELECT name FROM legacy_agent.sqlite_master WHERE type='table'")
        .all()
        .map((row) => row.name)
      if (!tables.includes('chats') || !tables.includes('entries'))
        throw new Error('The original General Agent database is missing its tables.')
      const columns = (table: 'chats' | 'entries') =>
        new Set(
          db
            .prepare(`PRAGMA legacy_agent.table_info(${table})`)
            .all()
            .map((row) => row.name),
        )
      const chats = columns('chats'),
        entries = columns('entries')
      for (const key of ['id', 'title', 'cwd', 'modelId', 'updatedAt', 'running'])
        if (!chats.has(key)) throw new Error('Unsupported General Agent history schema.')
      for (const key of ['seq', 'chatId', 'id', 'role', 'text', 'tool'])
        if (!entries.has(key)) throw new Error('Unsupported General Agent receipt schema.')
      if (db.prepare('SELECT 1 FROM chats JOIN legacy_agent.chats USING(id) LIMIT 1').get())
        throw new Error('General Agent history IDs conflict; the original database was preserved.')
      const count = Number(db.prepare('SELECT count(*) AS n FROM legacy_agent.chats').get()?.n ?? 0)
      const historyColumns = [
        'id',
        'title',
        'cwd',
        'modelId',
        'updatedAt',
        'running',
        'archivedAt',
        'trashedAt',
        'deletedAt',
        'builtinRole',
        'specialistId',
        'specialistName',
        'specialistInstructions',
        'specialistCapabilities',
        'specialistMcpAccess',
      ]
        .filter((column) => chats.has(column))
        .join(',')
      db.exec(
        `INSERT INTO chats(${historyColumns}) SELECT ${historyColumns} FROM legacy_agent.chats`,
      )
      // seq is local to the destination; ID-based cursors remain stable and legacy row order is preserved.
      const oldActivity = entries.has('activity') && !entries.has('toolInput')
      const text = oldActivity
        ? "CASE WHEN role='tool' AND activity IS NOT NULL THEN COALESCE(json_extract(activity,'$.output'),CASE WHEN json_extract(activity,'$.input') IS NULL THEN text ELSE '' END) ELSE text END"
        : 'text'
      const activity = oldActivity
        ? "CASE WHEN role='tool' AND activity IS NOT NULL THEN json_remove(CASE WHEN json_extract(activity,'$.decision') IN ('denied','cancelled') THEN json_set(activity,'$.status','cancelled') ELSE activity END,'$.input','$.output') ELSE activity END"
        : entries.has('activity')
          ? 'activity'
          : 'NULL'
      const input = entries.has('toolInput')
        ? 'toolInput'
        : oldActivity
          ? "CASE WHEN role='tool' THEN json_extract(activity,'$.input') ELSE NULL END"
          : 'NULL'
      db.exec(`INSERT INTO entries(chatId,id,role,text,tool,activity,toolInput)
        SELECT chatId,id,role,${text},tool,${activity},${input} FROM legacy_agent.entries ORDER BY seq`)
      db.prepare('INSERT INTO application_migrations VALUES(?,?,?)').run(
        migration,
        Date.now(),
        count,
      )
      db.exec('COMMIT')
      return count
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  } finally {
    db.exec('DETACH DATABASE legacy_agent')
  }
}
