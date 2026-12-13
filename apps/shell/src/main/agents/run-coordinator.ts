import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { conversationDatabasePath, openConversationDatabase } from '../conversations/database'
import type { ResourceSelection } from '../../shared/resource-selection'

export type RunMode = 'workspace' | 'general'
export type RunStatus = 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled' | 'incomplete'
export interface RunEvent {
  runId: string
  conversationId: string
  sequence: number
  type:
    | 'started'
    | 'status'
    | 'tool-started'
    | 'tool-ended'
    | 'approval-requested'
    | 'approval-resolved'
    | 'finished'
  at: number
  status: RunStatus
  reference?: string
}
export interface RunLease {
  id: string
  event(type: RunEvent['type'], status?: RunStatus, reference?: string): void
  finish(status: Exclude<RunStatus, 'running' | 'waiting'>): void
}
export interface RecordedRequest {
  id: string
  conversationId: string
  requestId: string
  fingerprint: string
  status: RunStatus
  sequence: number
  startedAt: number
  finishedAt: number | null
}

/** Shared, durable lifecycle records. Native execution and evidence stay with their runtime adapters.
 * This ledger deliberately excludes model credentials, arguments, outputs and private prompts. */
export class RunCoordinator {
  private readonly active = new Map<string, string>()
  private readonly listeners = new Set<(event: RunEvent) => void>()
  private readonly db: DatabaseSync
  constructor(path: string) {
    this.db = openConversationDatabase(path)
    try {
      this.db.exec(`CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, mode TEXT NOT NULL,
        resources TEXT, model_id TEXT, started_at INTEGER NOT NULL, finished_at INTEGER,
        status TEXT NOT NULL CHECK(status IN ('running','waiting','completed','failed','cancelled','incomplete')),
        sequence INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE INDEX IF NOT EXISTS agent_runs_conversation ON agent_runs(conversation_id,started_at);
      CREATE TABLE IF NOT EXISTS agent_run_events (
        run_id TEXT NOT NULL REFERENCES agent_runs(id), sequence INTEGER NOT NULL, type TEXT NOT NULL,
        at INTEGER NOT NULL, status TEXT NOT NULL, reference TEXT,
        PRIMARY KEY(run_id,sequence)
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS agent_run_active ON agent_runs(conversation_id) WHERE finished_at IS NULL;`)
      this.transaction(() => {
        const columns = new Set(
          this.db
            .prepare('PRAGMA table_info(agent_runs)')
            .all()
            .map((row) => row.name),
        )
        if (!columns.has('request_id'))
          this.db.exec('ALTER TABLE agent_runs ADD COLUMN request_id TEXT')
        if (!columns.has('request_fingerprint'))
          this.db.exec('ALTER TABLE agent_runs ADD COLUMN request_fingerprint TEXT')
        this.db.exec(
          'CREATE UNIQUE INDEX IF NOT EXISTS agent_run_request ON agent_runs(conversation_id,request_id) WHERE request_id IS NOT NULL',
        )
      })
      // Only one application coordinator exists in the desktop host. Never replay side effects after a crash.
      this.transaction(() => {
        const now = Date.now()
        this.db
          .prepare(
            `INSERT INTO agent_run_events(run_id,sequence,type,at,status)
          SELECT id,sequence+1,'finished',?,'incomplete' FROM agent_runs WHERE finished_at IS NULL`,
          )
          .run(now)
        this.db
          .prepare(
            `UPDATE agent_runs SET status='incomplete',finished_at=?,sequence=sequence+1 WHERE finished_at IS NULL`,
          )
          .run(now)
      })
    } catch (error) {
      this.db.close()
      throw error
    }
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
  subscribe(listener: (event: RunEvent) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  private publish(event: RunEvent) {
    for (const listener of this.listeners)
      try {
        listener(event)
      } catch {
        /* Observers cannot change execution. */
      }
  }
  busy(conversationId: string) {
    return this.active.has(conversationId)
  }
  request(conversationId: string, requestId: string): RecordedRequest | null {
    const row = this.db
      .prepare(
        `SELECT id,conversation_id AS conversationId,request_id AS requestId,
      request_fingerprint AS fingerprint,status,sequence,started_at AS startedAt,finished_at AS finishedAt
      FROM agent_runs WHERE conversation_id=? AND request_id=?`,
      )
      .get(conversationId, requestId)
    return row ? (row as unknown as RecordedRequest) : null
  }
  begin(
    conversationId: string,
    mode: RunMode,
    resources?: ResourceSelection,
    modelId?: string,
    request?: { id: string; fingerprint: string },
  ): RunLease {
    if (this.busy(conversationId)) throw new Error('A task is already active in this conversation.')
    const runId = randomUUID(),
      at = Date.now()
    this.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO agent_runs(id,conversation_id,mode,resources,model_id,started_at,status,sequence,request_id,request_fingerprint) VALUES(?,?,?,?,?,?,?,1,?,?)',
        )
        .run(
          runId,
          conversationId,
          mode,
          resources ? JSON.stringify(resources) : null,
          modelId ?? null,
          at,
          'running',
          request?.id ?? null,
          request?.fingerprint ?? null,
        )
      this.db
        .prepare('INSERT INTO agent_run_events(run_id,sequence,type,at,status) VALUES(?,?,?,?,?)')
        .run(runId, 1, 'started', at, 'running')
    })
    this.active.set(conversationId, runId)
    this.publish({ runId, conversationId, at, sequence: 1, type: 'started', status: 'running' })
    let finished = false
    const append = (type: RunEvent['type'], status: RunStatus, reference?: string) => {
      if (finished) return
      const at = Date.now()
      const sequence = this.transaction(() => {
        const row = this.db
          .prepare('SELECT sequence FROM agent_runs WHERE id=? AND finished_at IS NULL')
          .get(runId)
        if (!row) throw new Error('This run is no longer active.')
        const seq = Number(row.sequence) + 1
        this.db
          .prepare('INSERT INTO agent_run_events VALUES(?,?,?,?,?,?)')
          .run(runId, seq, type, at, status, reference?.slice(0, 256) ?? null)
        this.db
          .prepare('UPDATE agent_runs SET sequence=?,status=?,finished_at=? WHERE id=?')
          .run(seq, status, type === 'finished' ? at : null, runId)
        return seq
      })
      if (type === 'finished') {
        finished = true
        this.active.delete(conversationId)
      }
      this.publish({
        runId,
        conversationId,
        at,
        sequence,
        type,
        status,
        ...(reference ? { reference: reference.slice(0, 256) } : {}),
      })
    }
    return {
      id: runId,
      event: (type, status = 'running', reference) => {
        if (
          type === 'finished' ||
          type === 'started' ||
          (status !== 'running' && status !== 'waiting')
        )
          throw new Error('Invalid nonterminal event.')
        append(type, status, reference)
      },
      finish: (status) => append('finished', status),
    }
  }
  events(runId: string, after = 0): RunEvent[] {
    return this.db
      .prepare(
        `SELECT e.run_id AS runId,r.conversation_id AS conversationId,e.sequence,e.type,e.at,e.status,e.reference
      FROM agent_run_events e JOIN agent_runs r ON r.id=e.run_id WHERE e.run_id=? AND e.sequence>? ORDER BY e.sequence LIMIT 1000`,
      )
      .all(runId, after) as unknown as RunEvent[]
  }
  close() {
    this.db.close()
  }
}
let coordinator: RunCoordinator | undefined
export function applicationRunCoordinator(userData: string) {
  return (coordinator ??= new RunCoordinator(conversationDatabasePath(userData)))
}

export function closeApplicationRunCoordinator() {
  coordinator?.close()
  coordinator = undefined
}
