import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { nextOccurrence, type ScheduleInput, type ScheduledTask } from '../../shared/task-scheduler'
import { projectIdentity } from './commands'

type ScheduleRow = Omit<ScheduledTask, 'runs' | 'enabled' | 'unavailable'> & {
  enabled: number
  unavailable: number
  identity: string
}

const projection = `SELECT s.*, c.title AS chatTitle,
  (c.archivedAt IS NOT NULL OR c.trashedAt IS NOT NULL) AS unavailable
  FROM agent_schedules s JOIN chats c ON c.id=s.chatId`

type Launch = (task: ScheduleInput & { modelId: string }, check: () => void) => Promise<string>

export class TaskScheduler {
  private readonly starting = new Set<string>()
  private stopped = false

  constructor(
    private readonly db: DatabaseSync,
    private readonly transaction: (work: () => void) => void,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS agent_schedules (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL,
        chatId TEXT NOT NULL REFERENCES chats(id), cwd TEXT NOT NULL,
        modelId TEXT NOT NULL, identity TEXT NOT NULL,
        frequency TEXT NOT NULL, start TEXT NOT NULL, enabled INTEGER NOT NULL, nextRun INTEGER
      );
      CREATE TABLE IF NOT EXISTS agent_schedule_runs (
        seq INTEGER PRIMARY KEY, scheduleId TEXT NOT NULL REFERENCES agent_schedules(id) ON DELETE CASCADE,
        startedAt INTEGER NOT NULL, turnId TEXT, error TEXT
      );
      CREATE INDEX IF NOT EXISTS schedule_history ON agent_schedule_runs(scheduleId,seq DESC);
      CREATE TRIGGER IF NOT EXISTS pause_chat_schedules AFTER UPDATE OF archivedAt,trashedAt ON chats
        WHEN NEW.archivedAt IS NOT NULL OR NEW.trashedAt IS NOT NULL
        BEGIN UPDATE agent_schedules SET enabled=0 WHERE chatId=NEW.id; END;
      CREATE TRIGGER IF NOT EXISTS purge_chat_schedules AFTER UPDATE OF deletedAt ON chats
        WHEN NEW.deletedAt IS NOT NULL
        BEGIN DELETE FROM agent_schedules WHERE chatId=NEW.id; END;
      UPDATE agent_schedule_runs SET error='Interrupted while preparing this task.'
        WHERE turnId IS NULL AND error IS NULL;
    `)
  }

  stop() {
    this.stopped = true
  }

  list(): ScheduledTask[] {
    const history = this.db.prepare(`SELECT r.startedAt,r.error,
      CASE WHEN r.error IS NOT NULL THEN 'failed' WHEN r.turnId IS NULL THEN 'running'
        ELSE COALESCE(json_extract(e.activity,'$.status'),'incomplete') END AS status
      FROM agent_schedule_runs r LEFT JOIN entries e ON e.id=r.turnId
      WHERE r.scheduleId=? ORDER BY r.seq DESC`)
    const rows = this.db
      .prepare(projection + ' ORDER BY s.enabled DESC, s.nextRun NULLS LAST, s.title')
      .all() as unknown as ScheduleRow[]
    return rows.map(({ identity: _identity, enabled, unavailable, ...row }) => ({
      ...row,
      enabled: !!enabled,
      unavailable: !!unavailable,
      runs: history.all(row.id) as unknown as ScheduledTask['runs'],
    }))
  }

  chatId(id: unknown) {
    return this.get(id).chatId
  }

  private get(id: unknown) {
    const row = typeof id === 'string' && this.db.prepare(projection + ' WHERE s.id=?').get(id)
    if (!row) throw new Error('Schedule not found.')
    return row as unknown as ScheduleRow
  }

  private chat(chatId: string) {
    const chat = this.db
      .prepare(
        'SELECT cwd,modelId FROM chats WHERE id=? AND archivedAt IS NULL AND trashedAt IS NULL AND deletedAt IS NULL',
      )
      .get(chatId)
    if (!chat) throw new Error('Select an active General Agent conversation.')
    return {
      cwd: String(chat.cwd),
      modelId: String(chat.modelId),
      identity: projectIdentity(String(chat.cwd)),
    }
  }

  private verify(row: ScheduleRow) {
    const chat = this.chat(row.chatId)
    if (row.cwd !== chat.cwd || row.identity !== chat.identity || row.modelId !== chat.modelId)
      throw new Error(
        'The conversation folder or model changed. Edit and save this schedule to confirm.',
      )
  }

  save(input: unknown, now = Date.now()) {
    if (!input || typeof input !== 'object') throw new Error('Invalid schedule.')
    const { id, title, chatId, prompt, frequency, start } = input as ScheduleInput
    if (
      typeof title !== 'string' ||
      !title.trim() ||
      title.length > 120 ||
      typeof prompt !== 'string' ||
      !prompt.trim() ||
      prompt.length > 128_000 ||
      typeof chatId !== 'string' ||
      typeof start !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(start) ||
      !['once', 'daily', 'weekly'].includes(frequency)
    )
      throw new Error('Invalid schedule.')
    const existing = id === undefined ? undefined : this.get(id)
    if (existing && this.starting.has(existing.id))
      throw new Error('Wait for task preparation to finish.')
    if (
      !existing &&
      Number(this.db.prepare('SELECT count(*) AS n FROM agent_schedules').get()?.n) >= 100
    )
      throw new Error('Delete an existing schedule before adding more than 100.')
    const next = nextOccurrence({ frequency, start }, now)
    if (next === null) throw new Error('Choose a future time for a one-time task.')
    const { cwd, identity, modelId } = this.chat(chatId)
    const key = existing?.id ?? randomUUID()
    const enabled = existing?.nextRun != null ? existing.enabled : 1
    this.transaction(() => {
      if (existing && existing.chatId !== chatId)
        this.db.prepare('DELETE FROM agent_schedule_runs WHERE scheduleId=?').run(key)
      this.db
        .prepare(
          `INSERT INTO agent_schedules(id,title,prompt,chatId,cwd,modelId,identity,frequency,start,enabled,nextRun)
        VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        title=excluded.title,prompt=excluded.prompt,chatId=excluded.chatId,cwd=excluded.cwd,
        modelId=excluded.modelId,identity=excluded.identity,frequency=excluded.frequency,
        start=excluded.start,enabled=excluded.enabled,nextRun=excluded.nextRun`,
        )
        .run(
          key,
          title.trim(),
          prompt.trim(),
          chatId,
          cwd,
          modelId,
          identity,
          frequency,
          start,
          enabled,
          next,
        )
    })
    return key
  }

  enable(id: unknown, enabled: unknown, now = Date.now()) {
    const row = this.get(id)
    if (typeof enabled !== 'boolean') throw new Error('Invalid schedule state.')
    if (enabled) this.verify(row)
    const next = enabled ? nextOccurrence(row, now) : row.nextRun
    if (enabled && next === null) throw new Error('Edit this schedule to choose a new time.')
    this.db
      .prepare('UPDATE agent_schedules SET enabled=?, nextRun=? WHERE id=?')
      .run(Number(enabled), next, row.id)
  }

  remove(id: unknown) {
    this.db.prepare('DELETE FROM agent_schedules WHERE id=?').run(this.get(id).id)
  }

  async tick(busy: (chatId: string) => boolean, launch: Launch, now = Date.now()) {
    const due = this.db
      .prepare('SELECT id FROM agent_schedules WHERE enabled=1 AND nextRun<=? ORDER BY nextRun')
      .all(now)
    for (const task of due) {
      if (this.stopped) return
      // Earlier launches yield to IPC, where another task may be changed or deleted.
      const current = this.db.prepare('SELECT chatId FROM agent_schedules WHERE id=?').get(task.id)
      if (!current || busy(String(current.chatId))) continue
      await this.run(task.id, launch, now, true)
    }
  }

  async run(id: unknown, launch: Launch, now = Date.now(), automatic = false) {
    const row = this.get(id)
    if (this.stopped || (automatic && (!row.enabled || row.nextRun === null || row.nextRun > now)))
      return
    if (this.starting.has(row.id)) {
      if (automatic) return
      throw new Error('This task is already starting.')
    }
    // Commit the occurrence before dispatch so a crash never replays the same task.
    const advance =
      automatic || (row.enabled && (row.frequency === 'once' || (row.nextRun ?? Infinity) <= now))
    const next = advance
      ? row.frequency === 'once'
        ? null
        : nextOccurrence(row, now)
      : row.nextRun
    let seq: number | bigint = 0
    this.transaction(() => {
      if (advance)
        this.db
          .prepare('UPDATE agent_schedules SET nextRun=?,enabled=? WHERE id=?')
          .run(next, Number(next !== null), row.id)
      seq = this.db
        .prepare('INSERT INTO agent_schedule_runs(scheduleId,startedAt) VALUES(?,?)')
        .run(row.id, now).lastInsertRowid
      this.db
        .prepare(
          `DELETE FROM agent_schedule_runs WHERE scheduleId=? AND seq NOT IN
        (SELECT seq FROM agent_schedule_runs WHERE scheduleId=? ORDER BY seq DESC LIMIT 10)`,
        )
        .run(row.id, row.id)
    })
    this.starting.add(row.id)
    try {
      const check = () => {
        if (this.stopped) throw new Error('Nawa is shutting down.')
        const current = this.get(row.id)
        if (automatic && next !== null && !current.enabled) throw new Error('Schedule paused.')
        this.verify(row)
      }
      check()
      const turnId = await launch(row, check)
      if (!this.stopped)
        this.db
          .prepare('UPDATE agent_schedule_runs SET turnId=? WHERE seq=? AND scheduleId=?')
          .run(turnId, seq, row.id)
    } catch (error) {
      if (!this.stopped) {
        const message = error instanceof Error ? error.message : 'Unable to start task.'
        this.db
          .prepare('UPDATE agent_schedule_runs SET error=? WHERE seq=? AND scheduleId=?')
          .run(message.slice(0, 1000), seq, row.id)
        if (automatic)
          this.db.prepare('UPDATE agent_schedules SET enabled=0 WHERE id=?').run(row.id)
      }
      if (!automatic) throw error
    } finally {
      this.starting.delete(row.id)
    }
  }
}
