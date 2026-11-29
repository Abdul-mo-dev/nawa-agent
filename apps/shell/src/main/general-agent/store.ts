import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  AgentChatSummary,
  AgentEntry,
  AgentEntryActivity,
  AgentHistoryPage,
  AgentToolDetails,
} from '../../shared/general-agent-api'

const summaryColumns = 'id, title, cwd, modelId, updatedAt'
export const MAX_VIEW = 2_000_000
const PAGE_SIZE = 60
const MAX_PAGE_ENTRIES = 1000

/** Stores Nawa's visible receipts. Pi keeps its native model/tool context separately. */
export class GeneralAgentStore {
  private readonly db: DatabaseSync

  constructor(readonly directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(join(directory, 'chats.sqlite3'))
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS chats (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, cwd TEXT NOT NULL,
        modelId TEXT NOT NULL DEFAULT '', updatedAt INTEGER NOT NULL, running INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS entries (
        seq INTEGER PRIMARY KEY, chatId TEXT NOT NULL REFERENCES chats(id),
        id TEXT NOT NULL UNIQUE, role TEXT NOT NULL, text TEXT NOT NULL, tool TEXT, activity TEXT, toolInput TEXT
      );
      CREATE INDEX IF NOT EXISTS entries_chat ON entries(chatId, seq);
    `)
    this.transaction(() => {
      const columns = this.db
        .prepare('PRAGMA table_info(entries)')
        .all()
        .map((column) => column.name)
      if (!columns.includes('activity'))
        this.db.exec('ALTER TABLE entries ADD COLUMN activity TEXT')
      if (!columns.includes('toolInput')) {
        // Upgrade in one transaction, keeping old receipts outside the streamed summary.
        this.db.exec(`
          ALTER TABLE entries ADD COLUMN toolInput TEXT;
          UPDATE entries SET toolInput=json_extract(activity,'$.input'),
            text=COALESCE(json_extract(activity,'$.output'),
               CASE WHEN json_extract(activity,'$.input') IS NULL THEN text ELSE '' END),
            activity=json_remove(
              CASE WHEN json_extract(activity,'$.decision') IN ('denied','cancelled')
                THEN json_set(activity,'$.status','cancelled') ELSE activity END,
              '$.input','$.output')
            WHERE role='tool' AND activity IS NOT NULL;
        `)
      }
    })
    for (const { id } of this.db.prepare('SELECT id FROM chats WHERE running=1').all())
      this.finish(
        String(id),
        'Nawa closed during this turn. Check any tool results before retrying.',
        'incomplete',
      )
  }

  private transaction(fn: () => void) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      fn()
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  list(): AgentChatSummary[] {
    return this.db
      .prepare(`SELECT ${summaryColumns} FROM chats ORDER BY updatedAt DESC, rowid DESC`)
      .all() as unknown as AgentChatSummary[]
  }

  summary(id: string): AgentChatSummary {
    const row = this.db.prepare(`SELECT ${summaryColumns} FROM chats WHERE id=?`).get(id)
    if (!row) throw new Error('General agent chat not found.')
    return row as unknown as AgentChatSummary
  }

  create() {
    const id = randomUUID()
    const cwd = join(this.directory, 'work', id)
    mkdirSync(cwd, { recursive: true, mode: 0o700 })
    this.db
      .prepare('INSERT INTO chats(id,title,cwd,updatedAt) VALUES(?,?,?,?)')
      .run(id, 'New chat', cwd, Date.now())
    return id
  }

  setFolder(id: string, path: string) {
    this.db.prepare('UPDATE chats SET cwd=?,updatedAt=? WHERE id=?').run(path, Date.now(), id)
  }

  history(id: string, before?: string, budget = MAX_VIEW): AgentHistoryPage {
    let upperBound = Number.MAX_SAFE_INTEGER
    if (before !== undefined && before !== 'latest') {
      const cursor = this.db
        .prepare('SELECT seq FROM entries WHERE id=? AND chatId=?')
        .get(before, id)
      if (!cursor) throw new Error('Conversation history position is unavailable.')
      upperBound = Number(cursor.seq)
    }
    const entries: AgentEntry[] = []
    // Leave space for the page fields, separators, and cursor (a UUID).
    let size = 128
    let more = false
    const rows = this.db
      .prepare(
        `SELECT id,role,CASE WHEN role='tool' THEN '' ELSE text END AS text,tool,activity
      FROM entries WHERE chatId=? AND seq<? ORDER BY seq DESC`,
      )
      .iterate(id, upperBound)
    for (const row of rows) {
      const entry: AgentEntry = {
        id: String(row.id),
        role: row.role as AgentEntry['role'],
        text: String(row.text),
        ...(row.activity
          ? { activity: JSON.parse(String(row.activity)) as AgentEntryActivity }
          : {}),
        ...(row.tool ? { tool: String(row.tool) } : {}),
      }
      const entrySize = JSON.stringify(entry).length + 1
      // An exceptionally large recent message and an exact pending review can each
      // fit their own response even when they cannot share the same response.
      if (!entries.length && size + entrySize > budget && budget < MAX_VIEW)
        return { entries: [], before: 'latest' }
      if (
        entries.length &&
        ((entries.length >= PAGE_SIZE && entries.at(-1)?.role === 'user') ||
          entries.length >= MAX_PAGE_ENTRIES ||
          size + entrySize > budget)
      ) {
        more = true
        break
      }
      size += entrySize
      entries.push(entry)
    }
    entries.reverse()
    return { entries, ...(more ? { before: entries[0].id } : {}) }
  }

  /** A missing pre-migration cwd is deliberately unavailable for local artifact access. */
  artifactFolder(chatId: string, userEntryId: string): string {
    const row = this.db
      .prepare(
        "SELECT json_extract(activity, '$.cwd') AS cwd FROM entries WHERE chatId=? AND id=? AND role='user'",
      )
      .get(chatId, userEntryId)
    if (typeof row?.cwd !== 'string' || !row.cwd)
      throw new Error('This turn has no recorded working folder.')
    return row.cwd
  }

  getToolDetails(id: string, entryId: string): AgentToolDetails {
    const row = this.db
      .prepare(
        "SELECT toolInput,text,activity FROM entries WHERE chatId=? AND id=? AND role='tool'",
      )
      .get(id, entryId)
    if (!row) throw new Error('Tool receipt is unavailable.')
    const text = String(row.text)
    // Pre-activity versions stored standalone approval entries as a prefix plus JSON.
    if (!row.activity && !row.toolInput) {
      const review = /^(?:Approval requested|Approved|Denied|Cancelled)\n(\{[\s\S]*\})$/.exec(text)
      if (review) return { input: review[1] }
    }
    return {
      ...(row.toolInput ? { input: String(row.toolInput) } : {}),
      ...(text ? { output: text } : {}),
    }
  }

  append(
    chatId: string,
    role: AgentEntry['role'],
    text: string,
    tool?: string,
    activity?: AgentEntryActivity,
  ) {
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO entries(chatId,id,role,text,tool,activity) VALUES(?,?,?,?,?,?)')
      .run(chatId, id, role, text, tool ?? null, activity ? JSON.stringify(activity) : null)
    return id
  }

  updateTool(id: string, update: Partial<AgentEntryActivity>, details: AgentToolDetails = {}) {
    // Decision, approved input and any corresponding output change atomically.
    this.db
      .prepare(
        `UPDATE entries SET
      activity=json_set(json_patch(COALESCE(activity,'{}'), ?),'$.revision',COALESCE(json_extract(activity,'$.revision'),0)+1),
      toolInput=COALESCE(?,toolInput), text=COALESCE(?,text)
      WHERE id=? AND role='tool'`,
      )
      .run(JSON.stringify(update), details.input ?? null, details.output ?? null, id)
  }

  setText(id: string, text: string) {
    this.db.prepare('UPDATE entries SET text=? WHERE id=?').run(text, id)
  }

  start(id: string, prompt: string, modelId: string) {
    this.transaction(() => {
      if (!this.db.prepare('SELECT 1 FROM entries WHERE chatId=? LIMIT 1').get(id))
        this.db
          .prepare('UPDATE chats SET title=? WHERE id=?')
          .run(prompt.replace(/\s+/g, ' ').slice(0, 80), id)
      const now = Date.now()
      this.append(id, 'user', prompt, undefined, {
        status: 'running',
        startedAt: now,
        model: modelId,
        cwd: this.summary(id).cwd,
      })
      this.db
        .prepare('UPDATE chats SET running=1, modelId=?,updatedAt=? WHERE id=?')
        .run(modelId, now, id)
    })
  }

  finish(
    id: string,
    message: string | undefined,
    status: 'completed' | 'failed' | 'cancelled' | 'incomplete',
  ) {
    this.transaction(() => {
      const now = Date.now()
      const user = this.db
        .prepare(
          "SELECT id,seq FROM entries WHERE chatId=? AND role='user' ORDER BY seq DESC LIMIT 1",
        )
        .get(id)
      if (user) {
        // Older records lacking a start time stay undated on recovery.
        this.db
          .prepare("UPDATE entries SET activity=json_patch(COALESCE(activity,'{}'),?) WHERE id=?")
          .run(JSON.stringify({ status, finishedAt: now }), String(user.id))
        this.db
          .prepare(
            `UPDATE entries SET activity=json_patch(activity,?) WHERE chatId=? AND seq>? AND role='tool'
          AND json_extract(activity,'$.status') IN ('running','waiting')`,
          )
          .run(
            JSON.stringify({
              status: status === 'completed' ? 'incomplete' : status,
              finishedAt: now,
            }),
            id,
            Number(user.seq),
          )
      }
      if (message) this.append(id, 'status', message)
      this.db.prepare('UPDATE chats SET running=0,updatedAt=? WHERE id=?').run(now, id)
    })
  }

  close() {
    this.db.close()
  }
}
