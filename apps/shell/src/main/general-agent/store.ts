import type { FileEntry } from '@earendil-works/pi-coding-agent'
import { visibleAnswer } from '@nawa/agent-core'
import { COMPUTER_SPECIALIST_ID, computerSpecialist } from '../../shared/computer-specialist'
import { decodeMcpAccess } from '../../shared/specialist'
import { randomUUID } from 'node:crypto'
import { TaskScheduler } from './scheduler'
import { decodeCapabilities, defaultCapabilities } from '../../shared/agent-capabilities'
import { readSpecialist, specialistPrompt, type Specialist } from '../../shared/specialist'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { generalMemory, installMemorySearch } from './conversation-memory'
import { GeneralAgentResults } from './output-results'
import { openConversationDatabase, migrateGeneralAgentHistory } from '../conversations/database'
import {
  isResourcePath,
  resourcePathKey,
  type ResourceSelection,
} from '../../shared/resource-selection'
import type {
  AgentChatSummary,
  AgentEntry,
  AgentEntryActivity,
  AgentHistoryPage,
  AgentHistoryQuery,
  AgentHistoryList,
  AgentHistoryExport,
  AgentToolDetails,
  TaskSummary,
} from '../../shared/general-agent-api'
import { summarizeAgentOutcome } from '../../shared/general-agent-outcome'
import type { ChatArtifactReceipt } from '../../shared/chat-artifacts'

const summaryColumns =
  'id, title, cwd, modelId, updatedAt, archivedAt, trashedAt, specialistId, specialistName, builtinRole'

function agentFilter(agent: AgentHistoryQuery['agent'], args: Array<string | number>) {
  if (agent === undefined) return '1'
  if (agent?.kind === 'general') return 'builtinRole IS NULL AND specialistName IS NULL'
  if (agent?.kind === 'computer') return "builtinRole='computer'"
  if (
    agent?.kind !== 'specialist' ||
    typeof agent.name !== 'string' ||
    !agent.name ||
    (agent.id !== undefined && (typeof agent.id !== 'string' || !agent.id))
  )
    throw new Error('Invalid history agent.')
  if (agent.id) {
    args.push(agent.id)
    return 'builtinRole IS NULL AND specialistId=?'
  }
  args.push(agent.name)
  return 'builtinRole IS NULL AND specialistId IS NULL AND specialistName=?'
}
export const MAX_VIEW = 2_000_000
const PAGE_SIZE = 60
const MAX_PAGE_ENTRIES = 1000

/** Nawa owns the conversation, accepted task boundaries and execution receipts. */
export class GeneralAgentStore {
  readonly scheduler: TaskScheduler
  private readonly db: DatabaseSync

  constructor(
    readonly directory: string,
    databasePath = join(directory, 'chats.sqlite3'),
  ) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    this.db = openConversationDatabase(databasePath)
    this.db.function('nawa_resource_path_key', { deterministic: true }, (value) =>
      resourcePathKey(String(value)),
    )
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
      CREATE TABLE IF NOT EXISTS general_pi_sessions (
        chatId TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
        turnId TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
        scope TEXT NOT NULL, checkpoint TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS specialist_agents (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL, updatedAt INTEGER NOT NULL
      );
    `)
    this.transaction(() => {
      const chatColumns = new Set(
        this.db
          .prepare('PRAGMA table_info(chats)')
          .all()
          .map((column) => column.name),
      )
      for (const name of ['archivedAt', 'trashedAt', 'deletedAt'])
        if (!chatColumns.has(name)) this.db.exec(`ALTER TABLE chats ADD COLUMN ${name} INTEGER`)
      if (
        !this.db
          .prepare('PRAGMA table_info(specialist_agents)')
          .all()
          .some((row) => row.name === 'capabilities')
      )
        this.db.exec('ALTER TABLE specialist_agents ADD COLUMN capabilities TEXT')
      if (
        !this.db
          .prepare('PRAGMA table_info(specialist_agents)')
          .all()
          .some((row) => row.name === 'mcpAccess')
      )
        this.db.exec('ALTER TABLE specialist_agents ADD COLUMN mcpAccess TEXT')
      for (const name of [
        'builtinRole',
        'specialistId',
        'specialistName',
        'specialistInstructions',
        'specialistCapabilities',
        'specialistMcpAccess',
      ])
        if (!chatColumns.has(name)) this.db.exec(`ALTER TABLE chats ADD COLUMN ${name} TEXT`)
      if (!chatColumns.has('specialistId')) {
        // Previous versions saved only snapshots. Do not assign ambiguous names to a live agent.
        this.db
          .prepare("UPDATE chats SET specialistId=? WHERE builtinRole='computer'")
          .run(COMPUTER_SPECIALIST_ID)
        this.db.exec(`
          UPDATE chats SET specialistId=(
            SELECT MIN(id) FROM specialist_agents WHERE name=chats.specialistName HAVING COUNT(*)=1
          ) WHERE builtinRole IS NULL AND specialistName IS NOT NULL
        `)
      }
      if (!chatColumns.has('cwdKey'))
        this.db.exec("ALTER TABLE chats ADD COLUMN cwdKey TEXT NOT NULL DEFAULT ''")
      this.db.exec(
        'CREATE INDEX IF NOT EXISTS chats_visible_updated ON chats(deletedAt,trashedAt,archivedAt,updatedAt DESC,id DESC)',
      )
      this.db.exec(
        'CREATE INDEX IF NOT EXISTS chats_folder_updated ON chats(cwdKey,deletedAt,trashedAt,archivedAt,updatedAt DESC,id DESC)',
      )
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
    if (databasePath !== join(directory, 'chats.sqlite3')) {
      try {
        migrateGeneralAgentHistory(this.db, join(directory, 'chats.sqlite3'))
      } catch (error) {
        this.db.close()
        throw error
      }
    }
    // Covers both old common-DB rows and rows just imported from the legacy DB.
    this.transaction(() => installMemorySearch(this.db))
    this.scheduler = new TaskScheduler(this.db, (work) => this.transaction(work))
    this.db.exec(
      "UPDATE chats SET cwdKey=nawa_resource_path_key(cwd) WHERE cwdKey='' AND cwd<>'' AND deletedAt IS NULL",
    )
    for (const { id } of this.db
      .prepare('SELECT id FROM chats WHERE running=1 AND deletedAt IS NULL')
      .all())
      this.finish(
        String(id),
        'Nawa closed during this turn. Check any tool results before retrying.',
        'incomplete',
      )
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  list(): AgentChatSummary[] {
    return this.query({ limit: 50 }).conversations
  }

  query(input: AgentHistoryQuery = {}): AgentHistoryList {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new Error('Invalid history query.')
    if (input.view !== undefined && !['active', 'archived', 'trash'].includes(input.view))
      throw new Error('Invalid history view.')
    const filters = [
      'deletedAt IS NULL',
      input.view === 'trash' ? 'trashedAt IS NOT NULL' : 'trashedAt IS NULL',
    ]
    if (input.view !== 'trash')
      filters.push(input.view === 'archived' ? 'archivedAt IS NOT NULL' : 'archivedAt IS NULL')
    const args: Array<string | number> = []
    if (input.agent !== undefined) filters.push(agentFilter(input.agent, args))
    if (Object.hasOwn(input, 'folder')) {
      if (input.folder === null) {
        filters.push('cwdKey=? || id')
        args.push(resourcePathKey(join(this.directory, 'work')) + '/')
      } else {
        if (!isResourcePath(input.folder)) throw new Error('Invalid history folder.')
        filters.push('cwdKey=?')
        args.push(resourcePathKey(input.folder))
      }
    }
    if (
      input.query !== undefined &&
      (typeof input.query !== 'string' || input.query.length > 200 || input.query.includes('\0'))
    )
      throw new Error('Invalid history search.')
    const query = input.query?.trim()
    if (query) {
      filters.push(
        "(title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM entries WHERE chatId=chats.id AND text LIKE ? ESCAPE '\\'))",
      )
      const pattern = `%${query.replace(/[\\%_]/g, '\\$&')}%`
      args.push(pattern, pattern)
    }
    if (input.offset !== undefined && (!Number.isSafeInteger(input.offset) || input.offset < 0))
      throw new Error('Invalid history offset.')
    if (input.limit !== undefined && (!Number.isSafeInteger(input.limit) || input.limit <= 0))
      throw new Error('Invalid history page size.')
    const offset =
      Number.isSafeInteger(input.offset) && input.offset! >= 0
        ? Math.min(input.offset!, 1000000)
        : 0
    const limit =
      Number.isSafeInteger(input.limit) && input.limit! > 0 ? Math.min(input.limit!, 2000) : 50
    const where = filters.join(' AND ')
    const total = Number(
      this.db.prepare(`SELECT count(*) AS n FROM chats WHERE ${where}`).get(...args)?.n ?? 0,
    )
    const conversations = this.db
      .prepare(
        `SELECT ${summaryColumns} FROM chats WHERE ${where} ORDER BY updatedAt DESC,id DESC LIMIT ? OFFSET ?`,
      )
      .all(...args, limit, offset) as unknown as AgentChatSummary[]
    return { conversations, total }
  }

  listFolders(input: Pick<AgentHistoryQuery, 'view' | 'agent'> = {}): string[] {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new Error('Invalid history query.')
    if (input.view !== undefined && !['active', 'archived', 'trash'].includes(input.view))
      throw new Error('Invalid history view.')
    const visibility =
      input.view === 'trash'
        ? 'trashedAt IS NOT NULL'
        : `trashedAt IS NULL AND archivedAt IS ${input.view === 'archived' ? 'NOT ' : ''}NULL`
    const args: string[] = []
    return this.db
      .prepare(
        `SELECT MAX(cwd) AS cwd FROM chats WHERE deletedAt IS NULL AND ${visibility} AND ${agentFilter(input.agent, args)}
      AND cwdKey<>? || id GROUP BY cwdKey ORDER BY cwd`,
      )
      .all(...args, resourcePathKey(join(this.directory, 'work')) + '/')
      .map((row) => String(row.cwd))
  }

  summary(id: string): AgentChatSummary {
    const row = this.db
      .prepare(`SELECT ${summaryColumns} FROM chats WHERE id=? AND deletedAt IS NULL`)
      .get(id)
    if (!row) throw new Error('General agent chat not found.')
    return row as unknown as AgentChatSummary
  }

  memory(id: string, beforeId: string) {
    return generalMemory(
      this.db,
      id,
      beforeId,
      this.directory,
      async (turnId, artifactId, signal) => {
        const results = await new GeneralAgentResults(this, { signal }).list(id, turnId)
        return results.find((result) => result.id === artifactId)?.availability ?? 'unavailable'
      },
    )
  }

  specialists(): Specialist[] {
    return this.db
      .prepare(
        'SELECT id,name,instructions,capabilities,mcpAccess FROM specialist_agents ORDER BY updatedAt DESC,id',
      )
      .all()
      .map((row) => this.decodeSpecialist(row))
  }

  private decodeSpecialist(row: Record<string, unknown>): Specialist {
    return {
      ...readSpecialist(row),
      ...(row.mcpAccess != null && {
        mcpAccess: decodeMcpAccess(JSON.parse(String(row.mcpAccess))),
      }),
      id: String(row.id),
      capabilities:
        row.capabilities == null
          ? [...defaultCapabilities]
          : decodeCapabilities(JSON.parse(String(row.capabilities))),
    }
  }

  mcpAccess(chatId: string) {
    const row = this.db
      .prepare('SELECT specialistMcpAccess FROM chats WHERE id=? AND deletedAt IS NULL')
      .get(chatId)
    if (!row) throw new Error('Conversation unavailable.')
    return row.specialistMcpAccess == null
      ? undefined
      : decodeMcpAccess(JSON.parse(String(row.specialistMcpAccess)))
  }
  capabilities(chatId: string) {
    const row = this.db
      .prepare(
        'SELECT specialistName,specialistCapabilities FROM chats WHERE id=? AND deletedAt IS NULL',
      )
      .get(chatId)
    if (!row) throw new Error('Conversation unavailable.')
    if (!row.specialistName) return undefined
    return row.specialistCapabilities == null
      ? [...defaultCapabilities]
      : decodeCapabilities(JSON.parse(String(row.specialistCapabilities)))
  }

  private specialist(id: unknown): Specialist {
    const row =
      typeof id === 'string' &&
      this.db
        .prepare(
          'SELECT id,name,instructions,capabilities,mcpAccess FROM specialist_agents WHERE id=?',
        )
        .get(id)
    if (!row) throw new Error('Agent not found.')
    return this.decodeSpecialist(row)
  }

  saveSpecialist(input: unknown, id?: unknown): Specialist {
    const { name, instructions } = readSpecialist(input)
    const requested = (input as Specialist).capabilities
    const previous = id === undefined ? undefined : this.specialist(id)
    const accessInput = (input as Specialist).mcpAccess
    const mcpAccess = accessInput === undefined ? previous?.mcpAccess : decodeMcpAccess(accessInput)
    const capabilities = decodeCapabilities(
      requested === undefined ? (previous?.capabilities ?? defaultCapabilities) : requested,
    )
    const key = previous?.id ?? randomUUID()
    this.db
      .prepare(
        `INSERT INTO specialist_agents(id,name,instructions,updatedAt,capabilities,mcpAccess) VALUES(?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,instructions=excluded.instructions,updatedAt=excluded.updatedAt,capabilities=excluded.capabilities,mcpAccess=excluded.mcpAccess`,
      )
      .run(
        key,
        name,
        instructions,
        Date.now(),
        JSON.stringify(capabilities),
        mcpAccess ? JSON.stringify(mcpAccess) : null,
      )
    return { id: key, name, instructions, capabilities, ...(mcpAccess && { mcpAccess }) }
  }

  deleteSpecialist(id: unknown) {
    this.db.prepare('DELETE FROM specialist_agents WHERE id=?').run(this.specialist(id).id)
  }

  specialistPrompt(chatId: string) {
    const row = this.db
      .prepare(
        'SELECT specialistName AS name,specialistInstructions AS instructions FROM chats WHERE id=? AND deletedAt IS NULL',
      )
      .get(chatId)
    return row?.name ? specialistPrompt(readSpecialist(row)) : undefined
  }

  create(specialistId?: string) {
    // Snapshot the reviewed definition. Later edits cannot change existing chats or schedules.
    const builtin = specialistId === COMPUTER_SPECIALIST_ID
    const agent = builtin
      ? computerSpecialist
      : specialistId === undefined
        ? undefined
        : this.specialist(specialistId)
    const id = randomUUID()
    const cwd = join(this.directory, 'work', id)
    mkdirSync(cwd, { recursive: true, mode: 0o700 })
    this.db
      .prepare(
        'INSERT INTO chats(id,title,cwd,cwdKey,updatedAt,specialistId,specialistName,specialistInstructions,specialistCapabilities,specialistMcpAccess,builtinRole) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      )
      .run(
        id,
        agent?.name ?? 'New chat',
        cwd,
        resourcePathKey(cwd),
        Date.now(),
        specialistId ?? null,
        agent?.name ?? null,
        agent?.instructions ?? null,
        agent ? JSON.stringify(agent.capabilities) : null,
        agent?.mcpAccess ? JSON.stringify(agent.mcpAccess) : null,
        builtin ? 'computer' : null,
      )
    return id
  }

  setFolder(id: string, path: string) {
    this.assertEditable(id)
    if (!isResourcePath(path)) throw new Error('Invalid working folder.')
    this.db
      .prepare('UPDATE chats SET cwd=?,cwdKey=?,updatedAt=? WHERE id=?')
      .run(path, resourcePathKey(path), Date.now(), id)
  }

  defaultFolder(id: string): string {
    this.summary(id)
    const cwd = join(this.directory, 'work', id)
    mkdirSync(cwd, { recursive: true, mode: 0o700 })
    return cwd
  }

  history(id: string, before?: string, budget = MAX_VIEW): AgentHistoryPage {
    this.summary(id)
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
        `SELECT id,role,CASE WHEN role IN ('tool','model') THEN '' ELSE text END AS text,tool,activity
      FROM entries WHERE chatId=? AND seq<? ORDER BY seq DESC`,
      )
      .iterate(id, upperBound)
    for (const row of rows) {
      const entry: AgentEntry = {
        id: String(row.id),
        role: row.role as AgentEntry['role'],
        text: row.role === 'assistant' ? visibleAnswer(String(row.text)) : String(row.text),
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
    this.summary(chatId)
    const row = this.db
      .prepare(
        "SELECT json_extract(activity, '$.cwd') AS cwd FROM entries WHERE chatId=? AND id=? AND role='user'",
      )
      .get(chatId, userEntryId)
    if (typeof row?.cwd !== 'string' || !row.cwd)
      throw new Error('This turn has no recorded working folder.')
    return row.cwd
  }

  /** Read only this turn's host records, including results outside the visible history page. */
  artifactReceipts(chatId: string, userEntryId: string): ChatArtifactReceipt[] {
    this.summary(chatId)
    const user = this.db
      .prepare("SELECT seq FROM entries WHERE chatId=? AND id=? AND role='user'")
      .get(chatId, userEntryId)
    if (!user) throw new Error('Task results are unavailable.')
    const rows = this.db
      .prepare(
        `SELECT id,activity FROM entries WHERE chatId=? AND role='tool' AND seq>?
       AND seq<COALESCE((SELECT MIN(seq) FROM entries WHERE chatId=? AND role='user' AND seq>?),9223372036854775807)
       AND json_type(activity,'$.outputs')='array' ORDER BY seq`,
      )
      .all(chatId, Number(user.seq), chatId, Number(user.seq))
    return rows.flatMap((row) => {
      const activity = JSON.parse(String(row.activity)) as AgentEntryActivity
      return (activity.outputs ?? []).filter(
        (output) =>
          output &&
          typeof output.id === 'string' &&
          typeof output.reference === 'string' &&
          output.toolEntryId === row.id,
      )
    })
  }

  updateArtifactReceipt(
    chatId: string,
    userEntryId: string,
    receipt: ChatArtifactReceipt,
    initialObservation = false,
    expected?: ChatArtifactReceipt,
  ): void {
    this.transaction(() => {
      const outputs = this.artifactReceipts(chatId, userEntryId)
      const found = outputs.find(
        (output) => output.id === receipt.id && output.toolEntryId === receipt.toolEntryId,
      )
      if (!found || found.reference !== receipt.reference)
        throw new Error('Task result is no longer available.')
      if (initialObservation && found.checks.length) return
      // Background verification must not replace a newer explicit check.
      if (
        expected &&
        (found.fingerprint !== expected.fingerprint ||
          found.sourceStamp !== expected.sourceStamp ||
          JSON.stringify(found.checks) !== JSON.stringify(expected.checks))
      )
        return
      if (
        !initialObservation &&
        outputs
          .filter(
            (output) => resourcePathKey(output.reference) === resourcePathKey(found.reference),
          )
          .at(-1)?.id !== found.id
      )
        throw new Error(
          'This output was updated by a later tool. Refresh the results and check it again.',
        )
      const row = this.db
        .prepare("SELECT activity FROM entries WHERE chatId=? AND id=? AND role='tool'")
        .get(chatId, receipt.toolEntryId)
      const activity = JSON.parse(String(row!.activity)) as AgentEntryActivity
      this.updateTool(receipt.toolEntryId, {
        outputs: activity.outputs!.map((output) => (output.id === receipt.id ? receipt : output)),
      })
    })
  }

  getToolDetails(id: string, entryId: string): AgentToolDetails {
    this.summary(id)
    const row = this.db
      .prepare(
        "SELECT toolInput,text,activity FROM entries WHERE chatId=? AND id=? AND role IN ('tool','model')",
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
    this.summary(chatId)
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO entries(chatId,id,role,text,tool,activity) VALUES(?,?,?,?,?,?)')
      .run(chatId, id, role, text, tool ?? null, activity ? JSON.stringify(activity) : null)
    return id
  }

  updateTool(id: string, update: Partial<AgentEntryActivity>, details: AgentToolDetails = {}) {
    this.updateReceipt(id, 'tool', update, details)
  }

  updateModel(id: string, update: Partial<AgentEntryActivity>, details: AgentToolDetails = {}) {
    this.updateReceipt(id, 'model', update, details)
  }

  private updateReceipt(
    id: string,
    role: 'tool' | 'model',
    update: Partial<AgentEntryActivity>,
    details: AgentToolDetails,
  ) {
    // Decision, approved input and any corresponding output change atomically.
    this.db
      .prepare(
        `UPDATE entries SET
      activity=json_set(json_patch(COALESCE(activity,'{}'), ?),'$.revision',COALESCE(json_extract(activity,'$.revision'),0)+1),
      toolInput=COALESCE(?,toolInput), text=COALESCE(?,text)
      WHERE id=? AND role=?`,
      )
      .run(JSON.stringify(update), details.input ?? null, details.output ?? null, id, role)
  }

  setText(id: string, text: string) {
    this.db.prepare('UPDATE entries SET text=? WHERE id=?').run(text, id)
  }

  updateTask(
    id: string,
    turnId: string,
    update: Pick<AgentEntryActivity, 'checkpoint' | 'verification' | 'usage'>,
  ) {
    const changed = this.db
      .prepare(
        `UPDATE entries SET activity=json_patch(activity,?)
      WHERE chatId=? AND id=? AND role='user' AND json_extract(activity,'$.status')='running'`,
      )
      .run(JSON.stringify(update), id, turnId)
    if (!changed.changes) throw new Error('This task is no longer active.')
  }

  tasks(): TaskSummary[] {
    return this.db
      .prepare(
        `SELECT e.id,e.chatId,substr(e.text,1,120) AS title,
      json_extract(e.activity,'$.status') AS status,json_extract(e.activity,'$.cwd') AS cwd,
      json_extract(e.activity,'$.startedAt') AS startedAt,json_extract(e.activity,'$.checkpoint') AS checkpoint
      FROM entries e JOIN chats c ON c.id=e.chatId WHERE e.role='user' AND e.activity IS NOT NULL
      AND c.deletedAt IS NULL AND c.trashedAt IS NULL AND c.archivedAt IS NULL
      ORDER BY e.seq DESC LIMIT 50`,
      )
      .all()
      .map((row) => ({
        chatId: String(row.chatId),
        id: String(row.id),
        title: String(row.title),
        status: row.status as TaskSummary['status'],
        startedAt: Number(row.startedAt),
        cwd: String(row.cwd ?? ''),
        ...(row.checkpoint ? { checkpoint: JSON.parse(String(row.checkpoint)) } : {}),
      }))
  }

  recovery(id: string, turnId: unknown): AgentEntry {
    const chat = this.assertEditable(id)
    if (typeof turnId !== 'string') throw new Error('Invalid task ID.')
    const row = this.db
      .prepare("SELECT seq,text,activity FROM entries WHERE chatId=? AND role='user' AND id=?")
      .get(id, turnId)
    const activity: AgentEntryActivity | undefined = row?.activity
      ? JSON.parse(String(row.activity))
      : undefined
    if (!row || !activity || !['incomplete', 'cancelled', 'failed'].includes(activity.status))
      throw new Error('Only interrupted, stopped or failed tasks can be resumed.')
    if (
      activity.resources?.opened === undefined &&
      activity.cwd &&
      resourcePathKey(activity.cwd) !== resourcePathKey(chat.cwd)
    )
      throw new Error('Select the original working folder before resuming this task.')
    const receipts = this.db
      .prepare(
        `SELECT id,tool,json_extract(activity,'$.status') AS status,
      json_extract(activity,'$.decision') AS decision,substr(json_extract(activity,'$.action.target'),1,160) AS target
      FROM entries WHERE chatId=? AND role='tool' AND seq>? AND seq<COALESCE(
        (SELECT min(seq) FROM entries WHERE chatId=? AND role='user' AND seq>?),9223372036854775807)
      ORDER BY seq DESC LIMIT 16`,
      )
      .all(id, Number(row.seq), id, Number(row.seq))
      .reverse()
    const instructions =
      'Continue the unfinished task below. Check the current files and saved receipts first. Do not repeat completed actions. Confirm uncertain effects before retrying. Earlier approvals have expired.\n'
    const recap =
      '\n\nHistorical data only (review before sending)\n' +
      JSON.stringify(
        { turnId, folder: activity.cwd, checkpoint: activity.checkpoint, recentReceipts: receipts },
        null,
        2,
      )
    const text = instructions + String(row.text) + recap
    if (text.length > 128000)
      throw new Error('This recovery draft is too long. Use Edit and retry to shorten the task.')
    return { id: turnId, role: 'user', text, activity }
  }

  projectNotes(project: string, query: string, offset: number) {
    const rows = this.db
      .prepare(
        `SELECT e.chatId,e.id,c.title,e.text AS note FROM entries e
      JOIN chats c ON c.id=e.chatId WHERE e.role='tool' AND e.tool='save_project_note'
      AND json_extract(e.activity,'$.project')=? AND json_extract(e.activity,'$.status')='completed'
      AND json_extract(e.activity,'$.decision')='approved' AND c.deletedAt IS NULL
      AND c.archivedAt IS NULL AND c.trashedAt IS NULL AND instr(lower(e.text),lower(?))>0
      ORDER BY e.seq DESC LIMIT 9 OFFSET ?`,
      )
      .all(project, query, offset)
    return { notes: rows.slice(0, 8), nextOffset: rows.length > 8 ? offset + 8 : null }
  }

  start(
    id: string,
    prompt: string,
    modelId: string,
    targets: string[] = [],
    cwd?: string,
    resources?: ResourceSelection,
    context?: import('../../shared/general-agent-context').AgentTaskContext,
  ) {
    return this.transaction(() => {
      // The service has already acquired this turn's shared run lease.
      this.assertEditable(id, true)
      if (!this.db.prepare('SELECT 1 FROM entries WHERE chatId=? LIMIT 1').get(id))
        this.db
          .prepare(
            "UPDATE chats SET title=COALESCE(specialistName || ' · ', '') || ? WHERE id=? AND (title='New chat' OR title=specialistName)",
          )
          .run(prompt.replace(/\s+/g, ' ').slice(0, 80), id)
      const now = Date.now()
      const userEntryId = this.append(id, 'user', prompt, undefined, {
        status: 'running',
        startedAt: now,
        model: modelId,
        cwd: cwd ?? this.summary(id).cwd,
        ...(targets.length ? { targets } : {}),
        ...(resources ? { resources } : {}),
        ...(context ? { context } : {}),
      })
      this.db
        .prepare(
          'UPDATE chats SET running=1, modelId=?,updatedAt=?,cwd=COALESCE(?,cwd),cwdKey=COALESCE(?,cwdKey) WHERE id=?',
        )
        .run(modelId, now, cwd ?? null, cwd === undefined ? null : resourcePathKey(cwd), id)
      return userEntryId
    })
  }

  piSession(id: string, scope: string): FileEntry[] | undefined {
    // A stale checkpoint must never hide a newer completed exchange.
    const row = this.db
      .prepare(
        `
      SELECT checkpoint FROM general_pi_sessions WHERE chatId=? AND scope=? AND turnId=(
        SELECT id FROM entries WHERE chatId=? AND role='user'
        AND json_extract(activity,'$.status')='completed' ORDER BY seq DESC LIMIT 1
      )`,
      )
      .get(id, scope, id)
    if (!row) return
    try {
      const entries = JSON.parse(String(row.checkpoint))
      if (!Array.isArray(entries) || entries[0]?.type !== 'session' || entries.length < 2) return
      // Never load arbitrary SDK entries (system messages, cycles or tool calls)
      // from a malformed cache. The worker writes a linear, text-only projection.
      const ids = new Set<string>()
      let parent: string | null = null
      for (const entry of entries.slice(1)) {
        if (typeof entry?.id !== 'string' || entry.parentId !== parent || ids.has(entry.id)) return
        ids.add(entry.id)
        if (entry.type === 'compaction') {
          if (
            parent !== null ||
            entry.firstKeptEntryId !== null ||
            typeof entry.summary !== 'string'
          )
            return
        } else {
          if (entry.type !== 'message') return
          const message = entry.message
          if (message?.role === 'user') {
            if (typeof message.content !== 'string') return
          } else if (
            message?.role !== 'assistant' ||
            !Array.isArray(message.content) ||
            message.content.length !== 1 ||
            message.content[0]?.type !== 'text' ||
            typeof message.content[0].text !== 'string' ||
            !message.usage
          )
            return
        }
        parent = entry.id
      }
      return entries
    } catch {
      // The transcript remains authoritative if the optional checkpoint is unreadable.
    }
    return undefined
  }

  finish(
    id: string,
    message: string | undefined,
    status: 'completed' | 'failed' | 'cancelled' | 'incomplete',
    session?: { scope: string; entries: FileEntry[] },
  ) {
    this.transaction(() => {
      this.summary(id)
      const now = Date.now()
      const user = this.db
        .prepare(
          "SELECT id,seq FROM entries WHERE chatId=? AND role='user' ORDER BY seq DESC LIMIT 1",
        )
        .get(id)
      if (user) {
        this.db
          .prepare(
            `UPDATE entries SET activity=json_patch(activity,?) WHERE chatId=? AND seq>? AND role IN ('tool','model')
          AND json_extract(activity,'$.status') IN ('running','waiting')`,
          )
          .run(
            JSON.stringify({
              // A missing terminal receipt cannot prove that an action failed or was undone.
              status: status === 'cancelled' ? 'cancelled' : 'incomplete',
              finishedAt: now,
            }),
            id,
            Number(user.seq),
          )
        const receipts = this.db
          .prepare(
            "SELECT id,role,activity FROM entries WHERE chatId=? AND seq>? AND role IN ('tool','model') ORDER BY seq",
          )
          .all(id, Number(user.seq))
          .map((row): AgentEntry => ({
            id: String(row.id),
            role: row.role as AgentEntry['role'],
            text: '',
            ...(row.activity
              ? { activity: JSON.parse(String(row.activity)) as AgentEntryActivity }
              : {}),
          }))
        if (status === 'completed') {
          this.db.prepare('DELETE FROM general_pi_sessions WHERE chatId=?').run(id)
          if (session) {
            const checkpoint = JSON.stringify(session.entries)
            if (Buffer.byteLength(checkpoint) <= 8 * 1024 * 1024)
              this.db
                .prepare(
                  'INSERT INTO general_pi_sessions(chatId,turnId,scope,checkpoint) VALUES(?,?,?,?)',
                )
                .run(id, String(user.id), session.scope, checkpoint)
          }
        }
        // Commit terminal lifecycle and receipt-derived outcome together. This also covers crash recovery.
        // Older records lacking a start time stay undated; no verification is inferred from their text.
        this.db
          .prepare("UPDATE entries SET activity=json_patch(COALESCE(activity,'{}'),?) WHERE id=?")
          .run(
            JSON.stringify({ status, finishedAt: now, outcome: summarizeAgentOutcome(receipts) }),
            String(user.id),
          )
      }
      if (message) this.append(id, 'status', message)
      this.db.prepare('UPDATE chats SET running=0,updatedAt=? WHERE id=?').run(now, id)
    })
  }

  close() {
    this.scheduler.stop()
    this.db.close()
  }

  private hasTable(name: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
  }

  private assertIdle(id: string): AgentChatSummary {
    const chat = this.summary(id)
    if (
      this.db.prepare('SELECT running FROM chats WHERE id=?').get(id)?.running ||
      (this.hasTable('agent_runs') &&
        this.db
          .prepare('SELECT 1 FROM agent_runs WHERE conversation_id=? AND finished_at IS NULL')
          .get(id))
    )
      throw new Error(
        'Wait for the active conversation task to finish before changing its history.',
      )
    return chat
  }

  private assertEditable(id: string, acceptedRun = false): AgentChatSummary {
    const chat = acceptedRun ? this.summary(id) : this.assertIdle(id)
    if (acceptedRun && this.db.prepare('SELECT running FROM chats WHERE id=?').get(id)?.running)
      throw new Error('Wait for the active conversation task to finish before starting another.')
    if (chat.archivedAt != null || chat.trashedAt != null)
      throw new Error('Restore this conversation before sending.')
    return chat
  }

  rename(id: string, title: string): void {
    this.assertIdle(id)
    if (typeof title !== 'string' || !title.trim() || title.length > 200 || title.includes('\0'))
      throw new Error('Invalid conversation title.')
    this.db
      .prepare('UPDATE chats SET title=?,updatedAt=? WHERE id=?')
      .run(title.trim(), Date.now(), id)
  }

  archive(id: string, archived: boolean): void {
    const chat = this.assertIdle(id)
    if (chat.trashedAt != null) throw new Error('Restore this conversation from Trash first.')
    if (typeof archived !== 'boolean') throw new Error('Invalid archive state.')
    this.db
      .prepare('UPDATE chats SET archivedAt=?,updatedAt=? WHERE id=?')
      .run(archived ? Date.now() : null, Date.now(), id)
  }

  delete(id: string): void {
    this.assertIdle(id)
    this.db
      .prepare('UPDATE chats SET trashedAt=?,updatedAt=? WHERE id=?')
      .run(Date.now(), Date.now(), id)
  }

  restore(id: string): void {
    const chat = this.assertIdle(id)
    if (chat.trashedAt == null) throw new Error('Conversation is not in Trash.')
    this.db.prepare('UPDATE chats SET trashedAt=NULL,updatedAt=? WHERE id=?').run(Date.now(), id)
  }

  export(id: string): AgentHistoryExport {
    const chat = this.summary(id)
    const entries = this.db
      .prepare(
        'SELECT id,role,text,tool,activity,toolInput FROM entries WHERE chatId=? ORDER BY seq',
      )
      .all(id)
      .map((row) => ({
        id: String(row.id),
        role: row.role as AgentEntry['role'],
        text: row.role === 'assistant' ? visibleAnswer(String(row.text)) : String(row.text),
        ...(row.tool ? { tool: String(row.tool) } : {}),
        ...(row.activity
          ? { activity: JSON.parse(String(row.activity)) as AgentEntryActivity }
          : {}),
        ...(row.toolInput ? { input: String(row.toolInput) } : {}),
      }))
    return { chat, entries }
  }

  purge(id: string): void {
    if (!/^[\da-f-]{36}$/i.test(id)) throw new Error('Invalid general chat ID.')
    this.transaction(() => {
      const row = this.db.prepare('SELECT deletedAt,trashedAt FROM chats WHERE id=?').get(id)
      if (!row || (row.deletedAt == null && row.trashedAt == null))
        throw new Error('Move this conversation to Trash before deleting permanently.')
      if (row.deletedAt == null) this.assertIdle(id)
      if (this.hasTable('agent_runs')) {
        if (this.hasTable('agent_run_events'))
          this.db
            .prepare(
              'DELETE FROM agent_run_events WHERE run_id IN (SELECT id FROM agent_runs WHERE conversation_id=?)',
            )
            .run(id)
        this.db.prepare('DELETE FROM agent_runs WHERE conversation_id=?').run(id)
      }
      if (this.hasTable('conversation_drafts'))
        this.db.prepare('DELETE FROM conversation_drafts WHERE conversation_id=?').run(id)
      this.db.prepare('DELETE FROM entries WHERE chatId=?').run(id)
      // Preserve the identity so delayed writes and a repeated legacy import cannot resurrect it.
      this.db
        .prepare(
          "UPDATE chats SET deletedAt=COALESCE(deletedAt,?),title='Deleted conversation',cwd='',cwdKey='',modelId='',running=0,specialistId=NULL,specialistName=NULL,specialistInstructions=NULL,specialistCapabilities=NULL,specialistMcpAccess=NULL,builtinRole=NULL WHERE id=?",
        )
        .run(Date.now(), id)
    })
    // A failed filesystem cleanup can be retried for the tombstoned ID. Never
    // roll back the committed deletion or remove the user's generated work files.
    rmSync(join(this.directory, 'sessions', id), { recursive: true, force: true })
  }
}
