'use strict'
/* Pure Node worker: SQLite and SHA-256 work never run on Electron's UI/main thread.
 * Also require-able by the regression tests; no Electron dependency or network I/O. */
const { isMainThread, parentPort, workerData } = require('node:worker_threads')
const { randomUUID, createHash } = require('node:crypto')
const { constants } = require('node:fs')
const fs = require('node:fs/promises')
const path = require('node:path')

const LIMITS = Object.freeze({
  entries: 20000,
  fileBytes: 256 * 1024 * 1024,
  totalBytes: 1024 * 1024 * 1024,
  durationMs: 30000,
  depth: 64,
  messages: 10000,
  transcriptChars: 8 * 1024 * 1024,
})
function string(value, name, max = 4096, empty = false) {
  if (
    typeof value !== 'string' ||
    (!empty && !value.trim()) ||
    value.length > max ||
    value.includes('\0')
  ) {
    throw new Error(`Invalid ${name}.`)
  }
  return value
}
// This worker is copied as a standalone asset, so its trusted input decoder must
// remain self-contained. Match the typed General Agent draft contract.
function agentDraftSettings(value) {
  if (value == null) return undefined
  const object = (input, keys) => {
    if (
      !input ||
      typeof input !== 'object' ||
      Array.isArray(input) ||
      Object.keys(input).some((key) => !keys.includes(key))
    )
      throw new Error('Invalid General Agent draft settings.')
    return input
  }
  const input = object(value, ['version', 'modelId', 'options', 'resources'])
  if (input.version !== 1 || JSON.stringify(input).length > 128_000)
    throw new Error('Invalid General Agent draft settings.')
  const modelId = string(input.modelId, 'draft model', 120, true)
  const options = object(input.options, [
    'reasoning',
    'skillIds',
    'projectInstructions',
    'approvalMode',
    'computerModelId',
    'execution',
  ])
  const computerModelId =
    options.computerModelId === undefined
      ? undefined
      : string(options.computerModelId, 'computer model profile', 120)
  const execution =
    options.execution === undefined
      ? undefined
      : object(options.execution, ['requests', 'minutes', 'tokens', 'verify', 'repair'])
  if (execution) {
    for (const [key, max] of [
      ['requests', 300],
      ['minutes', 1440],
      ['tokens', 1000000],
    ]) {
      const n = execution[key]
      if (n !== undefined && (!Number.isSafeInteger(n) || n < 1 || n > max))
        throw new Error('Invalid task budget.')
    }
    if (execution.verify !== undefined) string(execution.verify, 'verification command', 4096, true)
    if (execution.repair !== undefined && typeof execution.repair !== 'boolean')
      throw new Error('Invalid repair setting.')
  }
  if (
    !['default', 'off', 'low', 'medium', 'high'].includes(options.reasoning) ||
    typeof options.projectInstructions !== 'boolean' ||
    !['ask', 'scoped-read'].includes(options.approvalMode) ||
    !Array.isArray(options.skillIds) ||
    options.skillIds.length > 4 ||
    new Set(options.skillIds).size !== options.skillIds.length ||
    options.skillIds.some(
      (id) =>
        typeof id !== 'string' ||
        !id.trim() ||
        id.length > 200 ||
        /[\\/]/.test(id) ||
        Array.from(id).some((character) => character.charCodeAt(0) < 32),
    )
  )
    throw new Error('Invalid General Agent draft choices.')
  let resources
  if (input.resources !== undefined) {
    const selected = object(input.resources, ['opened', 'files', 'directories'])
    const validPath = (p) =>
      typeof p === 'string' &&
      p.length <= 32768 &&
      /^(?:[a-z]:[\\/]|\/|\\\\)/i.test(p) &&
      !p.includes('\0') &&
      !p
        .replace(/\\/g, '/')
        .split('/')
        .some((part) => part === '.' || part === '..')
    if (
      !Array.isArray(selected.files) ||
      !Array.isArray(selected.directories) ||
      selected.files.length + selected.directories.length > 256 ||
      !selected.files.every(validPath) ||
      !selected.directories.every(validPath) ||
      (selected.opened !== undefined && selected.opened !== null && !validPath(selected.opened))
    )
      throw new Error('Invalid General Agent draft resources.')
    resources = {
      ...(selected.opened !== undefined ? { opened: selected.opened } : {}),
      files: [...selected.files],
      directories: [...selected.directories],
    }
  }
  return {
    version: 1,
    modelId,
    options: {
      reasoning: options.reasoning,
      skillIds: [...options.skillIds],
      projectInstructions: options.projectInstructions,
      approvalMode: options.approvalMode,
      ...(computerModelId && { computerModelId }),
      ...(execution ? { execution } : {}),
    },
    ...(resources ? { resources } : {}),
  }
}
function key(value) {
  const windows = /^[a-z]:[\\/]/i.test(value) || value.startsWith('\\\\') || value.startsWith('//')
  let result = (windows ? path.win32.normalize(value) : path.posix.normalize(value)).replace(
    /\\/g,
    '/',
  )
  result = result.replace(/\/+$/, '') || '/'
  return windows ? result.toLowerCase() : result
}
function contains(root, target) {
  const a = key(root),
    b = key(target)
  return a === b || b.startsWith(a === '/' ? a : `${a}/`)
}
function absolute(value) {
  string(value, 'path')
  if (
    !path.isAbsolute(value) ||
    value
      .replace(/\\/g, '/')
      .split('/')
      .some((x) => x === '..' || x === '.')
  ) {
    throw new Error('History fingerprints require absolute, non-traversing paths.')
  }
  return path.resolve(value)
}
function folderValue(value) {
  return value == null ? null : absolute(value)
}
function workspaceKey(folder) {
  return folder ? key(folder) : 'nawa-main-selection'
}
function sha(value) {
  return createHash('sha256').update(value).digest('hex')
}
function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}
function scanCancelled() {
  return Object.assign(new Error('Fingerprint check cancelled.'), {
    code: 'HISTORY_SCAN_CANCELLED',
  })
}
function normalizeScope(input) {
  if (!input || typeof input !== 'object') throw new Error('Invalid snapshot scope.')
  const unique = (values) => {
    if (!Array.isArray(values) || values.length > 512)
      throw new Error('Select no more than 512 items.')
    return [
      ...new Map(
        values.map((value) => {
          const p = absolute(value)
          return [key(p), p]
        }),
      ).values(),
    ]
  }
  return {
    opened: folderValue(input.opened),
    files: unique(input.files),
    directories: unique(input.directories),
  }
}
function normalizeActivity(value, interrupted = false, checkpoint = Date.now()) {
  if (value == null) return undefined
  if (!value || typeof value !== 'object' || !Array.isArray(value.steps))
    throw new Error('Invalid request activity.')
  const statuses = new Set([
    'running',
    'waiting',
    'completed',
    'failed',
    'cancelled',
    'incomplete',
    'skipped',
  ])
  const status = (state) => {
    if (!statuses.has(state)) throw new Error('Invalid activity status.')
    return interrupted && ['running', 'waiting'].includes(state) ? 'cancelled' : state
  }
  const text = (item, max) =>
    typeof item === 'string'
      ? item
          .slice(0, max)
          .replace(/\0/g, '')
          .replace(/\b(Bearer\s+)\S+/gi, '$1[redacted]')
          .replace(
            /((?:api[-_]?key|password|secret|access[-_]?token|authorization)["']?\s*[=:]\s*["']?)[^\s"'&,}]+/gi,
            '$1[redacted]',
          )
      : ''
  const time = (value) =>
    Number.isFinite(value) ? Math.max(0, Math.min(value, Date.now() + 60000)) : 0
  const ended = (item) =>
    item.finishedAt != null
      ? time(item.finishedAt)
      : interrupted && ['running', 'waiting'].includes(item.status)
        ? Math.max(time(item.startedAt), checkpoint)
        : undefined
  const steps = value.steps.slice(-100).map((item) => {
    if (
      !item ||
      typeof item !== 'object' ||
      !['preparation', 'model', 'tool', 'native', 'approval', 'validation', 'storage'].includes(
        item.kind,
      )
    )
      throw new Error('Invalid activity step.')
    return {
      id: string(item.id, 'activity step ID', 200),
      parentId: text(item.parentId, 200) || undefined,
      tool: text(item.tool, 160),
      kind: item.kind,
      status: status(item.status),
      startedAt: time(item.startedAt),
      finishedAt: ended(item),
      summary: text(item.summary, 360),
      targets: Array.isArray(item.targets)
        ? item.targets.slice(0, 6).map((path) => text(path, 320))
        : [],
      input: text(item.input, 1250) || undefined,
      output: text(item.output, 2450) || undefined,
      facts:
        item.facts &&
        typeof item.facts === 'object' &&
        !Array.isArray(item.facts) &&
        JSON.stringify(item.facts).length <= 16000
          ? JSON.parse(text(JSON.stringify(item.facts), 16000))
          : undefined,
    }
  })
  if (new Set(steps.map((step) => step.id)).size !== steps.length)
    throw new Error('Duplicate activity step ID.')
  const activity = {
    id: string(value.id, 'activity ID', 100),
    model: text(value.model, 1000),
    selectedFiles: Math.max(0, Math.min(Number(value.selectedFiles) || 0, 512)),
    startedAt: time(value.startedAt),
    finishedAt: ended(value),
    status: status(value.status),
    steps,
    omitted:
      Math.max(0, Math.min(Number(value.omitted) || 0, 100000)) +
      Math.max(0, value.steps.length - 100),
  }
  // Preserve statuses/timings even when older payload details exceed the storage budget.
  let size = JSON.stringify(activity).length
  for (const step of steps) {
    if (size <= 320000) break
    size -= (step.input?.length || 0) + (step.output?.length || 0)
    step.input = undefined
    step.output = '[Older details omitted to limit storage]'
  }
  return activity
}
function normalizeMetadata(item, interrupted = false) {
  const request = item.request
  let normalized
  if (request != null) {
    if (
      !request ||
      !['user', 'intermediate', 'final', 'receipt'].includes(request.phase) ||
      !['running', 'completed', 'failed', 'cancelled', 'incomplete'].includes(request.outcome)
    )
      throw new Error('Invalid request metadata.')
    normalized = {
      id: string(request.id, 'request ID', 100),
      phase: request.phase,
      outcome: interrupted && request.outcome === 'running' ? 'cancelled' : request.outcome,
    }
    if (
      item.role === 'assistant' &&
      item.error &&
      request.phase === 'final' &&
      [
        'request',
        'model',
        'network',
        'busy',
        'access',
        'changed',
        'export',
        'stopped',
        'full',
        'save',
        'history',
      ].includes(request.failure)
    )
      normalized.failure = request.failure
    if (request.results !== undefined) {
      if (
        request.phase !== 'final' ||
        !Array.isArray(request.results) ||
        request.results.length > 32
      )
        throw new Error('Invalid saved tool results.')
      let total = 0
      normalized.results = request.results.map((result) => {
        const text = string(result.text, 'tool result', 16000, true)
        total += text.length
        if (total > 64000) throw new Error('Too much saved tool output.')
        return {
          name: string(result.name, 'tool name', 160),
          text,
          failed: !!result.failed,
          truncated: !!result.truncated,
        }
      })
    }
    if (request.evidence !== undefined) {
      if (
        !Array.isArray(request.evidence) ||
        request.evidence.length > 256 ||
        JSON.stringify(request.evidence).length > 256000
      )
        throw new Error('Invalid evidence receipt.')
      normalized.evidence = request.evidence.map((source) => {
        if (!source || !/^[a-f\d]{64}$/.test(source.hash))
          throw new Error('Invalid evidence version.')
        const value = { path: string(source.path, 'source path'), hash: source.hash }
        if (source.sourceId) value.sourceId = string(source.sourceId, 'source identity', 100)
        if (source.analytics) {
          if (!Array.isArray(source.analytics) || source.analytics.length > 64)
            throw new Error('Invalid analytical evidence.')
          value.analytics = source.analytics.map((a) => ({
            path: string(a.path, 'source path'),
            hash: string(a.hash, 'source hash', 64),
            datasetId: string(a.datasetId, 'dataset ID', 256),
            generation: string(a.generation, 'dataset generation', 500),
          }))
        }
        return value
      })
    }
    if (request.action) {
      const action = request.action
      if (
        request.phase !== 'receipt' ||
        ![
          'update',
          'create',
          'delete',
          'rename',
          'move',
          'copy',
          'create-folder',
          'delete-folder',
          'delete-permanently',
        ].includes(action.operation) ||
        (action.status !== undefined && action.status !== 'partial')
      )
        throw new Error('Invalid file action checkpoint.')
      normalized.action = { operation: action.operation, path: string(action.path, 'action path') }
      if (action.proposalHash !== undefined) {
        if (typeof action.proposalHash !== 'string' || !/^[a-f\d]{64}$/.test(action.proposalHash))
          throw new Error('Invalid action proposal hash.')
        normalized.action.proposalHash = action.proposalHash
      }
      for (const field of ['destination', 'backupPath', 'sourcePath'])
        if (action[field] !== undefined)
          normalized.action[field] = string(action[field], 'action ' + field)
      if (action.status) normalized.action.status = action.status
      if (action.permanent !== undefined) normalized.action.permanent = action.permanent === true
      if (action.warnings !== undefined) {
        if (!Array.isArray(action.warnings) || action.warnings.length > 32)
          throw new Error('Invalid action warnings.')
        normalized.action.warnings = action.warnings.map((value) =>
          string(value, 'action warning', 2000, true),
        )
      }
    }
  }
  const citations =
    item.citations == null
      ? undefined
      : (() => {
          if (!Array.isArray(item.citations) || item.citations.length > 80)
            throw new Error('Invalid citations.')
          return item.citations.map((c) => {
            if (!c || !/^RAG:[a-z\d:_-]+$/i.test(c.id) || !/^[a-f\d]{64}$/.test(c.sourceHash))
              throw new Error('Invalid citation.')
            return {
              id: string(c.id, 'citation ID', 200),
              path: string(c.path, 'citation path'),
              sourceHash: c.sourceHash,
              locator: string(c.locator, 'citation location', 500, true),
              excerpt: typeof c.excerpt === 'string' ? c.excerpt.slice(0, 1200) : undefined,
            }
          })
        })()
  return {
    request: normalized,
    citations,
    ...(item.instruction !== undefined
      ? { instruction: string(item.instruction, 'instruction', 1024 * 1024) }
      : {}),
  }
}
function normalizeMessages(input, legacy = false) {
  if (!Array.isArray(input) || input.length > LIMITS.messages)
    throw new Error('Conversation message limit exceeded.')
  let chars = 0
  const seen = new Set()
  const result = []
  for (const item of input) {
    if (
      !item ||
      (item.role !== 'user' && item.role !== 'assistant') ||
      typeof item.text !== 'string'
    ) {
      if (legacy) continue
      throw new Error('Invalid conversation message.')
    }
    const activity =
      !legacy && item.role === 'assistant' ? normalizeActivity(item.activity) : undefined
    const metadata = legacy ? {} : normalizeMetadata(item)
    chars +=
      item.text.length +
      (activity ? JSON.stringify(activity).length : 0) +
      JSON.stringify(metadata).length
    if (chars > LIMITS.transcriptChars)
      throw new Error('Conversation exceeds the 8 Mi-character storage limit. Start a new chat.')
    const id = legacy ? randomUUID() : string(item.id, 'message ID', 100)
    if (seen.has(id)) throw new Error('Duplicate message ID.')
    seen.add(id)
    result.push({
      id,
      role: item.role,
      text: item.text,
      createdAt: Number.isFinite(item.createdAt)
        ? Math.max(0, Math.min(item.createdAt, Date.now() + 60000))
        : Date.now(),
      streaming: Boolean(item.streaming),
      error: Boolean(item.error),
      contextKey:
        typeof item.contextKey === 'string'
          ? string(item.contextKey, 'context key', 1024 * 1024, true)
          : '',
      modelLabel:
        typeof item.modelLabel === 'string'
          ? string(item.modelLabel, 'model label', 1000, true)
          : '',
      snapshotHash:
        !legacy && /^[0-9a-f]{64}$/.test(item.snapshotHash || '') ? item.snapshotHash : '',
      activity,
      ...metadata,
      ...(item.scope ? { scope: normalizeScope(item.scope) } : {}),
    })
  }
  return result
}

class HistoryStore {
  constructor(databasePath) {
    let DatabaseSync
    try {
      ;({ DatabaseSync } = require('node:sqlite'))
    } catch {
      throw new Error(
        "Nawa history needs an Electron runtime with node:sqlite. Use the repository's Electron version, then rebuild the shell.",
      )
    }
    this.databasePath = databasePath
    this.db = new DatabaseSync(databasePath)
    const version = this.db.prepare('PRAGMA user_version').get().user_version
    if (version > 4) {
      this.db.close()
      throw new Error(
        'This history database was created by a newer Nawa version. It was not modified.',
      )
    }
    this.db.exec(
      'PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;',
    )
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY, workspace_key TEXT NOT NULL, folder TEXT, folder_name TEXT NOT NULL,
        title TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0, draft TEXT NOT NULL DEFAULT '', model_id TEXT NOT NULL DEFAULT '',
        baseline_id TEXT, last_chat_at INTEGER, deleted_at INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS conversations_workspace_updated ON conversations(workspace_key, updated_at DESC);
      CREATE TABLE IF NOT EXISTS messages (
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        id TEXT NOT NULL, ordinal INTEGER NOT NULL, role TEXT NOT NULL CHECK(role IN ('user','assistant')),
        text TEXT NOT NULL, created_at INTEGER NOT NULL, streaming INTEGER NOT NULL, error INTEGER NOT NULL,
        context_key TEXT NOT NULL, model_label TEXT NOT NULL, snapshot_hash TEXT NOT NULL,
        PRIMARY KEY(conversation_id, id), UNIQUE(conversation_id, ordinal)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS snapshots (
        id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        started_at INTEGER NOT NULL, finished_at INTEGER NOT NULL, scope_json TEXT NOT NULL,
        tree_hash TEXT, complete INTEGER NOT NULL, file_count INTEGER NOT NULL, directory_count INTEGER NOT NULL,
        bytes_hashed INTEGER NOT NULL, issues_json TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS snapshots_conversation ON snapshots(conversation_id, started_at DESC);
      CREATE TABLE IF NOT EXISTS snapshot_entries (
        snapshot_id TEXT NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
        path_key TEXT NOT NULL, path TEXT NOT NULL, kind TEXT NOT NULL, hash TEXT,
        status TEXT NOT NULL, size INTEGER, mtime_ms REAL,
        PRIMARY KEY(snapshot_id, path_key)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS legacy_imports (
        source_key TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, imported_at INTEGER NOT NULL
      ) STRICT;
    `)
    this.transaction(() => {
      if (
        !this.db
          .prepare('PRAGMA table_info(messages)')
          .all()
          .some((column) => column.name === 'activity_json')
      )
        this.db.exec("ALTER TABLE messages ADD COLUMN activity_json TEXT NOT NULL DEFAULT ''")
      if (
        !this.db
          .prepare('PRAGMA table_info(messages)')
          .all()
          .some((column) => column.name === 'metadata_json')
      )
        this.db.exec("ALTER TABLE messages ADD COLUMN metadata_json TEXT NOT NULL DEFAULT ''")
      const columns = this.db
        .prepare('PRAGMA table_info(conversations)')
        .all()
        .map((column) => column.name)
      for (const [name, type] of [
        ['active_version', "TEXT NOT NULL DEFAULT 'main'"],
        ['archived_at', 'INTEGER'],
        ['trashed_at', 'INTEGER'],
        ['source_conversation_id', 'TEXT'],
        ['source_id', 'TEXT'],
        ['chat_kind', "TEXT NOT NULL DEFAULT 'directory'"],
      ]) {
        if (!columns.includes(name))
          this.db.exec(`ALTER TABLE conversations ADD COLUMN ${name} ${type}`)
      }
      this.db.exec(
        "UPDATE conversations SET chat_kind='file' WHERE EXISTS (SELECT 1 FROM messages WHERE messages.conversation_id=conversations.id AND snapshot_hash<>'')",
      )
      this.db.exec(`CREATE TABLE IF NOT EXISTS conversation_versions (
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        id TEXT NOT NULL, label TEXT NOT NULL, created_at INTEGER NOT NULL,
        source_message_id TEXT, kind TEXT NOT NULL, state_json TEXT NOT NULL, parent_version_id TEXT,
        PRIMARY KEY(conversation_id,id)
      ) STRICT; PRAGMA user_version=4`)
      this.db.exec(`CREATE TABLE IF NOT EXISTS conversation_actions (
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL, data_json TEXT NOT NULL,
        PRIMARY KEY(conversation_id,message_id)
      ) STRICT`)
      // Drafts have their own revision: a backend transcript lease must not block
      // or overwrite text typed for the next turn. IDs may also belong to Pi chats.
      this.db.exec(`CREATE TABLE IF NOT EXISTS conversation_drafts (
        conversation_id TEXT PRIMARY KEY, text TEXT NOT NULL, revision INTEGER NOT NULL,
        updated_at INTEGER NOT NULL, consumed_revision INTEGER
      ) STRICT;
      INSERT OR IGNORE INTO conversation_drafts(conversation_id,text,revision,updated_at)
        SELECT id,draft,0,updated_at FROM conversations WHERE deleted_at IS NULL;
      CREATE INDEX IF NOT EXISTS conversations_folder_choices
        ON conversations(workspace_key,updated_at DESC,id DESC) WHERE deleted_at IS NULL`)
      if (
        !this.db
          .prepare('PRAGMA table_info(conversation_drafts)')
          .all()
          .some((column) => column.name === 'agent_json')
      )
        this.db.exec('ALTER TABLE conversation_drafts ADD COLUMN agent_json TEXT')
    })
  }
  transaction(callback) {
    const outer = !this.transactionDepth
    const name = `history_tx_${this.transactionDepth || 0}`
    this.transactionDepth = (this.transactionDepth || 0) + 1
    this.db.exec(outer ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${name}`)
    try {
      const result = callback()
      this.db.exec(outer ? 'COMMIT' : `RELEASE SAVEPOINT ${name}`)
      return result
    } catch (error) {
      this.db.exec(outer ? 'ROLLBACK' : `ROLLBACK TO SAVEPOINT ${name}; RELEASE SAVEPOINT ${name}`)
      throw error
    } finally {
      this.transactionDepth--
    }
  }
  row(id) {
    string(id, 'conversation ID', 100)
    const row = this.db
      .prepare(
        'SELECT * FROM conversations WHERE id=? AND deleted_at IS NULL AND trashed_at IS NULL',
      )
      .get(id)
    if (!row) throw new Error('Conversation no longer exists. Choose another chat from History.')
    return row
  }
  hasTable(name) {
    return !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
  }
  draftOwner(id, writing = false) {
    string(id, 'conversation ID', 100)
    if (id === 'general:new') return null
    const workspace = this.db.prepare('SELECT * FROM conversations WHERE id=?').get(id)
    if (workspace) {
      if (workspace.deleted_at != null || workspace.trashed_at != null)
        throw new Error('Conversation no longer exists. Choose another chat from History.')
      if (writing && workspace.archived_at != null)
        throw new Error('Restore this conversation before editing its draft.')
      return workspace
    }
    if (this.hasTable('chats')) {
      const general = this.db.prepare('SELECT * FROM chats WHERE id=?').get(id)
      if (general && general.deletedAt == null && general.trashedAt == null) {
        if (writing && general.archivedAt != null)
          throw new Error('Restore this conversation before editing its draft.')
        return null
      }
    }
    throw new Error('Conversation no longer exists. Choose another chat from History.')
  }
  getDraft(id) {
    const owner = this.draftOwner(id)
    const row = this.db.prepare('SELECT * FROM conversation_drafts WHERE conversation_id=?').get(id)
    return {
      id,
      text: row?.text ?? owner?.draft ?? '',
      revision: row?.revision ?? 0,
      updatedAt: row?.updated_at ?? owner?.updated_at ?? 0,
      consumedRevision: row?.consumed_revision ?? null,
      ...(row?.agent_json ? { agent: agentDraftSettings(JSON.parse(row.agent_json)) } : {}),
    }
  }
  writeDraft(id, text, revision, consumedRevision = null, agent) {
    this.draftOwner(id, true)
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('Invalid draft revision.')
    text = string(text, 'draft', 1024 * 1024, true)
    const current = this.getDraft(id)
    if (current.revision !== revision)
      throw new Error(
        'This draft changed in another window. Your unsaved text is still here; reload the draft before replacing it.',
      )
    const settings =
      consumedRevision !== null || agent === null
        ? undefined
        : agent === undefined
          ? current.agent
          : agentDraftSettings(agent)
    const next = {
      id,
      text,
      revision: revision + 1,
      updatedAt: Date.now(),
      consumedRevision,
      ...(settings ? { agent: settings } : {}),
    }
    this.db
      .prepare(
        `INSERT INTO conversation_drafts(conversation_id,text,revision,updated_at,consumed_revision,agent_json)
      VALUES(?,?,?,?,?,?) ON CONFLICT(conversation_id) DO UPDATE SET text=excluded.text,
      revision=excluded.revision,updated_at=excluded.updated_at,consumed_revision=excluded.consumed_revision,
      agent_json=excluded.agent_json`,
      )
      .run(
        id,
        text,
        next.revision,
        next.updatedAt,
        consumedRevision,
        settings ? JSON.stringify(settings) : null,
      )
    return next
  }
  saveDraft(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new Error('Invalid draft request.')
    return this.transaction(() =>
      this.writeDraft(input.id, input.text, input.revision, null, input.agent),
    )
  }
  consumeDraft(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new Error('Invalid draft request.')
    if (!Number.isSafeInteger(input.revision) || input.revision < 0)
      throw new Error('Invalid draft revision.')
    return this.transaction(() => {
      this.draftOwner(input.id, true)
      const current = this.getDraft(input.id)
      if (current.revision !== input.revision) return { consumed: false, draft: current }
      return {
        consumed: true,
        draft: this.writeDraft(input.id, '', input.revision, input.revision),
      }
    })
  }
  summary(row) {
    return {
      id: row.id,
      folder: row.folder,
      folderName: row.folder_name,
      sourceId: row.source_id || undefined,
      chatKind: row.chat_kind,
      title: row.title,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      modelId: row.model_id,
      archivedAt: row.archived_at,
      trashedAt: row.trashed_at,
      sourceConversationId: row.source_conversation_id,
      messageCount: Number(
        row.message_count ??
          this.db.prepare('SELECT count(*) AS n FROM messages WHERE conversation_id=?').get(row.id)
            .n,
      ),
    }
  }
  // Match the exact request in the active continuation. Neither the current tree selection
  // nor an arbitrary path mentioned in model text can grant file access.
  artifactSelection(conversationId, messageId) {
    const row = this.row(conversationId)
    const request = this.db
      .prepare(
        `
      SELECT json_extract(nullif(metadata_json,''), '$.request.id') AS id
      FROM messages WHERE conversation_id=? AND id=? AND role='assistant'
    `,
      )
      .get(conversationId, messageId)
    if (!request?.id) throw new Error('This response has no saved file selection.')
    const members = this.db
      .prepare(
        `
      SELECT role, json_extract(metadata_json,'$.scope') AS scope,
        json_extract(metadata_json,'$.request.phase') AS phase,
        json_extract(metadata_json,'$.request.action') AS action
      FROM messages WHERE conversation_id=? AND json_extract(nullif(metadata_json,''),'$.request.id')=?
      ORDER BY ordinal
    `,
      )
      .all(conversationId, request.id)
    const user = members.find((item) => item.role === 'user' && item.phase === 'user')
    const scope = user?.scope && normalizeScope(JSON.parse(user.scope))
    if (!scope) throw new Error('This response has no saved file selection.')
    const files = new Set(scope.files)
    for (const item of members) {
      if (item.role !== 'assistant' || item.phase !== 'receipt' || !item.action) continue
      const action = JSON.parse(item.action)
      if (action.status === 'partial') continue
      if (action.operation === 'create' || action.operation === 'update') files.add(action.path)
      else if (action.destination && ['move', 'rename', 'copy'].includes(action.operation))
        files.add(action.destination)
    }
    return { base: scope.opened || row.folder || null, files: [...files] }
  }

  get(id) {
    const row = this.row(id)
    const draft = this.db
      .prepare('SELECT text,revision FROM conversation_drafts WHERE conversation_id=?')
      .get(id)
    const messages = this.db
      .prepare('SELECT * FROM messages WHERE conversation_id=? ORDER BY ordinal')
      .all(id)
      .map((message) => ({
        id: message.id,
        role: message.role,
        text:
          message.text || (message.streaming ? 'Interrupted before the response finished.' : ''),
        createdAt: message.created_at,
        streaming: false,
        error: Boolean(message.error || message.streaming),
        contextKey: message.context_key,
        modelLabel: message.model_label,
        snapshotHash: message.snapshot_hash || undefined,
        ...(message.metadata_json && JSON.parse(message.metadata_json).scope
          ? { scope: normalizeScope(JSON.parse(message.metadata_json).scope) }
          : {}),
        activity: message.activity_json
          ? normalizeActivity(JSON.parse(message.activity_json), true, row.updated_at)
          : undefined,
        ...(message.metadata_json
          ? normalizeMetadata(
              { ...JSON.parse(message.metadata_json), role: message.role, error: message.error },
              true,
            )
          : {}),
      }))
    const actions = [
      ...new Map(
        [
          ...this.db
            .prepare('SELECT data_json FROM conversation_actions WHERE conversation_id=?')
            .all(id)
            .map((item) => JSON.parse(item.data_json)),
          ...messages.filter((message) => message.request?.action),
        ].map((message) => [message.id, message]),
      ).values(),
    ].sort((a, b) => a.createdAt - b.createdAt)
    return {
      ...this.summary(row),
      revision: row.revision,
      draft: draft?.text ?? row.draft,
      draftRevision: draft?.revision ?? 0,
      messages,
      actions,
      baselineId: row.baseline_id,
      lastChatAt: row.last_chat_at,
      activeVersionId: row.active_version,
      versions: this.db
        .prepare(
          'SELECT * FROM conversation_versions WHERE conversation_id=? ORDER BY created_at,id',
        )
        .all(id)
        .map((version) => ({
          id: version.id,
          label: version.label,
          createdAt: version.created_at,
          sourceMessageId: version.source_message_id,
          parentVersionId: version.parent_version_id,
          kind: version.kind,
        })),
    }
  }
  list(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new Error('Invalid history query.')
    if (input.view !== undefined && !['active', 'archived', 'trash'].includes(input.view))
      throw new Error('Invalid history view.')
    const filters = [
        'c.deleted_at IS NULL',
        input.view === 'trash' ? 'c.trashed_at IS NOT NULL' : 'c.trashed_at IS NULL',
        ...(input.view === 'trash'
          ? []
          : [input.view === 'archived' ? 'c.archived_at IS NOT NULL' : 'c.archived_at IS NULL']),
      ],
      args = []
    if (input.workspaceOnly === true) filters.push("c.chat_kind='directory'")
    if (Object.hasOwn(input, 'folder')) {
      filters.push('c.workspace_key=?')
      args.push(workspaceKey(folderValue(input.folder)))
    }
    const query = string(input.query ?? '', 'search', 200, true).trim()
    if (query) {
      filters.push(
        "(c.title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id=c.id AND m.text LIKE ? ESCAPE '\\'))",
      )
      const pattern = `%${query.replace(/[\\%_]/g, '\\$&')}%`
      args.push(pattern, pattern)
    }
    const offset =
      Number.isInteger(input.offset) && input.offset >= 0 ? Math.min(input.offset, 1000000) : 0
    const where = filters.join(' AND ')
    const total = Number(
      this.db.prepare(`SELECT count(*) AS n FROM conversations c WHERE ${where}`).get(...args).n,
    )
    const rows = this.db
      .prepare(
        `SELECT c.*, (SELECT count(*) FROM messages m WHERE m.conversation_id=c.id) AS message_count
      FROM conversations c WHERE ${where} ORDER BY c.updated_at DESC, c.id DESC LIMIT 50 OFFSET ?`,
      )
      .all(...args, offset)
    return { conversations: rows.map((row) => this.summary(row)), total }
  }
  listFolders(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new Error('Invalid history query.')
    if (input.view !== undefined && !['active', 'archived', 'trash'].includes(input.view))
      throw new Error('Invalid history view.')
    const visibility =
      input.view === 'trash'
        ? 'trashed_at IS NOT NULL'
        : `trashed_at IS NULL AND archived_at IS ${input.view === 'archived' ? 'NOT ' : ''}NULL`
    // Return one small metadata row per folder, never hydrate/count message history.
    const folders = this.db
      .prepare(
        `SELECT folder,folder_name AS folderName FROM (
      SELECT folder,folder_name,ROW_NUMBER() OVER (
        PARTITION BY workspace_key ORDER BY updated_at DESC,id DESC
      ) AS position FROM conversations WHERE deleted_at IS NULL AND ${visibility}
        ${input.workspaceOnly === true ? "AND chat_kind='directory'" : ''}
    ) WHERE position=1 ORDER BY folder IS NOT NULL,folder_name COLLATE NOCASE,folder`,
      )
      .all()
    if (input.workspaceOnly !== true && this.hasTable('chats')) {
      const columns = new Set(
        this.db
          .prepare('PRAGMA table_info(chats)')
          .all()
          .map((column) => column.name),
      )
      const generalVisibility =
        input.view === 'trash'
          ? 'trashedAt IS NOT NULL'
          : `trashedAt IS NULL AND archivedAt IS ${input.view === 'archived' ? 'NOT ' : ''}NULL`
      const filters = columns.has('deletedAt')
        ? `deletedAt IS NULL AND ${generalVisibility}`
        : '1=1'
      const privatePrefix = path.join(
        path.dirname(this.databasePath),
        '..',
        'general-agent',
        'work',
      )
      const column = columns.has('cwdKey') ? 'cwdKey' : 'cwd'
      const prefix = columns.has('cwdKey') ? key(privatePrefix) + '/' : privatePrefix + path.sep
      for (const row of this.db
        .prepare(
          `SELECT MAX(cwd) AS cwd FROM chats WHERE ${filters} AND ${column}<>? || id GROUP BY ${column}`,
        )
        .all(prefix)) {
        if (row.cwd)
          folders.push({ folder: row.cwd, folderName: path.basename(row.cwd) || row.cwd })
      }
    }
    return [
      ...new Map(folders.map((folder) => [workspaceKey(folder.folder), folder])).values(),
    ].sort(
      (a, b) =>
        (a.folder !== null) - (b.folder !== null) ||
        a.folderName.localeCompare(b.folderName) ||
        String(a.folder).localeCompare(String(b.folder)),
    )
  }
  exportConversation(id) {
    const conversation = this.get(id)
    const versions = this.db
      .prepare('SELECT * FROM conversation_versions WHERE conversation_id=? ORDER BY created_at,id')
      .all(id)
      .map((row) => {
        const state =
          row.id === conversation.activeVersionId ? conversation : JSON.parse(row.state_json)
        return {
          id: row.id,
          label: row.label,
          createdAt: row.created_at,
          sourceMessageId: row.source_message_id,
          parentVersionId: row.parent_version_id,
          kind: row.kind,
          messages: state.messages,
          draft: state.draft,
        }
      })
    if (!versions.length)
      versions.push({
        id: conversation.activeVersionId,
        label: 'Original',
        createdAt: conversation.createdAt,
        sourceMessageId: null,
        parentVersionId: null,
        kind: 'original',
        messages: conversation.messages,
        draft: conversation.draft,
      })
    return { conversation, versions }
  }
  create(input) {
    const folder = folderValue(input.folder),
      id = randomUUID(),
      now = Date.now()
    const name = string(
      input.folderName || (folder ? path.basename(folder) : 'Workspace'),
      'folder name',
      500,
    )
    const model = string(input.modelId ?? '', 'model', 200, true)
    this.db
      .prepare(
        `INSERT INTO conversations(id,workspace_key,folder,folder_name,title,created_at,updated_at,model_id)
      VALUES(?,?,?,?,?,?,?,?)`,
      )
      .run(id, workspaceKey(folder), folder, name, 'New conversation', now, now, model)
    this.db
      .prepare('UPDATE conversations SET source_id=?,chat_kind=? WHERE id=?')
      .run(input.sourceId || null, input.chatKind === 'file' ? 'file' : 'directory', id)
    return this.get(id)
  }
  relocate(input) {
    const oldPath = absolute(input.oldPath),
      newPath = absolute(input.newPath)
    return this.transaction(() => {
      const rows = this.db
        .prepare(
          'SELECT id,folder FROM conversations WHERE deleted_at IS NULL AND folder IS NOT NULL',
        )
        .all()
      for (const row of rows) {
        if (key(row.folder) !== key(oldPath) && !(input.directory && contains(oldPath, row.folder)))
          continue
        const folder = path.resolve(newPath, path.relative(oldPath, row.folder))
        this.db
          .prepare('UPDATE conversations SET folder=?,folder_name=?,workspace_key=? WHERE id=?')
          .run(folder, path.basename(folder), workspaceKey(folder), row.id)
      }
      return { relocated: true }
    })
  }
  save(input) {
    let messages = normalizeMessages(input.messages)
    const draft = string(input.draft, 'draft', 1024 * 1024, true),
      model = string(input.modelId, 'model', 200, true)
    if (!Number.isInteger(input.revision) || input.revision < 0)
      throw new Error('Invalid conversation revision.')
    return this.transaction(() => {
      const row = this.row(input.id)
      if (row.archived_at != null)
        throw new Error('Restore this conversation before changing its history.')
      if (row.revision !== input.revision)
        throw new Error(
          'This chat was changed in another window. Your unsaved text is still here; reopen History before editing further.',
        )
      if (input.consumeDraftRevision !== undefined) {
        if (!messages.some((message) => message.role === 'user'))
          throw new Error('A submitted draft must be saved with its user message.')
        this.consumeDraft({ id: row.id, revision: input.consumeDraftRevision })
      }
      // Combined legacy edits remain supported, while new clients and backend
      // checkpoints explicitly preserve the independently saved composer state.
      if (input.preserveDraft !== undefined && typeof input.preserveDraft !== 'boolean')
        throw new Error('Invalid draft persistence option.')
      let composer = this.getDraft(row.id)
      if (
        input.preserveDraft !== true &&
        input.consumeDraftRevision === undefined &&
        draft !== composer.text
      ) {
        composer = this.writeDraft(row.id, draft, input.draftRevision ?? composer.revision)
      }
      const oldRows = this.db
        .prepare('SELECT * FROM messages WHERE conversation_id=? ORDER BY ordinal')
        .all(row.id)
      this.rememberActions(
        row.id,
        oldRows
          .filter((old) => old.metadata_json && JSON.parse(old.metadata_json).request?.action)
          .map((old) => ({
            id: old.id,
            role: old.role,
            text: old.text,
            createdAt: old.created_at,
            contextKey: old.context_key,
            ...JSON.parse(old.metadata_json),
          })),
      )
      this.rememberActions(row.id, messages)
      if (input.delta === true) {
        const removedIds = input.removedIds ?? []
        if (
          !Array.isArray(removedIds) ||
          removedIds.length > LIMITS.messages ||
          removedIds.some((id) => typeof id !== 'string' || id.length > 100)
        )
          throw new Error('Invalid removed message IDs.')
        const removed = new Set(removedIds),
          updates = new Map(messages.map((message) => [message.id, message]))
        const combined = oldRows
          .filter((old) => !removed.has(old.id))
          .map((old) => {
            const update = updates.get(old.id)
            updates.delete(old.id)
            return (
              update ?? {
                id: old.id,
                role: old.role,
                text: old.text,
                createdAt: old.created_at,
                streaming: !!old.streaming,
                error: !!old.error,
                contextKey: old.context_key,
                modelLabel: old.model_label,
                snapshotHash: old.snapshot_hash,
                activity: old.activity_json ? JSON.parse(old.activity_json) : undefined,
                ...(old.metadata_json ? JSON.parse(old.metadata_json) : {}),
              }
            )
          })
        messages = normalizeMessages([...combined, ...updates.values()])
      }
      const baselineId =
        input.baselineId == null ? null : string(input.baselineId, 'snapshot ID', 100)
      if (
        baselineId &&
        !this.db
          .prepare('SELECT 1 FROM snapshots WHERE id=? AND conversation_id=?')
          .get(baselineId, row.id)
      ) {
        throw new Error('The requested fingerprint does not belong to this conversation.')
      }
      const lastChatAt = Number.isFinite(input.lastChatAt) ? input.lastChatAt : row.last_chat_at
      const now = Date.now()
      const first = messages.find((message) => message.role === 'user' && message.text.trim())
      const title =
        row.title === 'New conversation' && first
          ? first.text.trim().replace(/\s+/g, ' ').slice(0, 100)
          : row.title
      this.db
        .prepare(
          `UPDATE conversations SET draft=?,model_id=?,title=?,updated_at=?,revision=revision+1,
        baseline_id=?,last_chat_at=? WHERE id=?`,
        )
        .run(composer.text, model, title, now, baselineId, lastChatAt, row.id)
      const ordinals = new Map(messages.map((message, i) => [message.id, i])),
        previous = new Map(oldRows.map((old) => [old.id, old]))
      for (const old of oldRows) {
        if (!ordinals.has(old.id))
          this.db
            .prepare('DELETE FROM messages WHERE conversation_id=? AND id=?')
            .run(row.id, old.id)
        else if (ordinals.get(old.id) !== old.ordinal)
          this.db
            .prepare('UPDATE messages SET ordinal=? WHERE conversation_id=? AND id=?')
            .run(-old.ordinal - 1, row.id, old.id)
      }
      const fields = [
        'ordinal',
        'role',
        'text',
        'created_at',
        'streaming',
        'error',
        'context_key',
        'model_label',
        'snapshot_hash',
        'activity_json',
        'metadata_json',
      ]
      const insert = this.db
        .prepare(`INSERT INTO messages(conversation_id,id,${fields.join(',')}) VALUES(${Array(13).fill('?').join(',')})
        ON CONFLICT(conversation_id,id) DO UPDATE SET ${fields.map((field) => `${field}=excluded.${field}`).join(',')}`)
      messages.forEach((message, ordinal) => {
        const values = [
          ordinal,
          message.role,
          message.text,
          message.createdAt,
          Number(message.streaming),
          Number(message.error),
          message.contextKey,
          message.modelLabel,
          message.snapshotHash,
          message.activity ? JSON.stringify(message.activity) : '',
          message.request || message.citations || message.scope || message.instruction
            ? JSON.stringify({
                request: message.request,
                citations: message.citations,
                instruction: message.instruction,
                scope: message.scope,
              })
            : '',
        ]
        const old = previous.get(message.id)
        if (!old || fields.some((field, i) => old[field] !== values[i]))
          insert.run(row.id, message.id, ...values)
      })
      // Keep the baseline plus recent pending captures; drafts never silently replace the baseline.
      this.db
        .prepare(
          `DELETE FROM snapshots WHERE conversation_id=? AND id<>coalesce(?, '') AND id NOT IN
        (SELECT id FROM snapshots WHERE conversation_id=? ORDER BY started_at DESC LIMIT 4)`,
        )
        .run(row.id, baselineId, row.id)
      return { revision: row.revision + 1, updatedAt: now, title }
    })
  }
  rename(id, title) {
    const row = this.row(id)
    title = string(title, 'conversation title', 200).trim()
    this.db
      .prepare('UPDATE conversations SET title=?,updated_at=?,revision=revision+1 WHERE id=?')
      .run(title, Date.now(), row.id)
  }
  delete(id) {
    this.row(id)
    this.db
      .prepare('UPDATE conversations SET trashed_at=?,revision=revision+1 WHERE id=?')
      .run(Date.now(), id)
  }
  restore(id) {
    string(id, 'conversation ID', 100)
    const result = this.db
      .prepare(
        'UPDATE conversations SET trashed_at=NULL,revision=revision+1 WHERE id=? AND deleted_at IS NULL AND trashed_at IS NOT NULL',
      )
      .run(id)
    if (!result.changes) throw new Error('Conversation is not in Trash.')
  }
  archive(id, archived) {
    this.row(id)
    if (typeof archived !== 'boolean') throw new Error('Invalid archive state.')
    this.db
      .prepare('UPDATE conversations SET archived_at=?,revision=revision+1 WHERE id=?')
      .run(archived ? Date.now() : null, id)
  }
  purge(id) {
    this.transaction(() => {
      string(id, 'conversation ID', 100)
      const row = this.db
        .prepare(
          'SELECT * FROM conversations WHERE id=? AND deleted_at IS NULL AND trashed_at IS NOT NULL',
        )
        .get(id)
      if (!row) throw new Error('Move this conversation to Trash before deleting permanently.')
      if (this.hasTable('agent_runs')) {
        if (
          this.db
            .prepare('SELECT 1 FROM agent_runs WHERE conversation_id=? AND finished_at IS NULL')
            .get(id)
        )
          throw new Error(
            'Wait for the active conversation task to finish before deleting its history.',
          )
        if (this.hasTable('agent_run_events'))
          this.db
            .prepare(
              'DELETE FROM agent_run_events WHERE run_id IN (SELECT id FROM agent_runs WHERE conversation_id=?)',
            )
            .run(id)
        this.db.prepare('DELETE FROM agent_runs WHERE conversation_id=?').run(id)
      }
      this.db.prepare('DELETE FROM conversation_drafts WHERE conversation_id=?').run(id)
      this.db.prepare('DELETE FROM messages WHERE conversation_id=?').run(id)
      this.db.prepare('DELETE FROM snapshots WHERE conversation_id=?').run(id)
      this.db.prepare('DELETE FROM conversation_versions WHERE conversation_id=?').run(id)
      this.db.prepare('DELETE FROM conversation_actions WHERE conversation_id=?').run(id)
      // Tombstone prevents queued autosaves and legacy imports from recreating deleted chats.
      this.db
        .prepare(
          `UPDATE conversations SET deleted_at=?, title='Deleted conversation',draft='',model_id='',
        folder=NULL,folder_name='',workspace_key='',baseline_id=NULL,revision=revision+1 WHERE id=?`,
        )
        .run(Date.now(), id)
    })
  }
  checkpoint(record) {
    this.rememberActions(record.id, record.messages)
    const state = JSON.stringify({
      messages: record.messages,
      draft: record.draft,
      lastChatAt: record.lastChatAt,
    })
    this.checkVersionCapacity(record.id, state, record.activeVersionId || 'main')
    this.db
      .prepare(
        `INSERT INTO conversation_versions(conversation_id,id,label,created_at,source_message_id,kind,state_json)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(conversation_id,id) DO UPDATE SET state_json=excluded.state_json`,
      )
      .run(
        record.id,
        record.activeVersionId || 'main',
        'Original',
        record.createdAt,
        null,
        'original',
        state,
      )
  }
  checkVersionCapacity(id, state, replacingId = null) {
    const { total, replaced, incoming } = this.db
      .prepare(
        `SELECT coalesce(sum(length(state_json)),0) AS total,
        coalesce(sum(CASE WHEN id=? THEN length(state_json) ELSE 0 END),0) AS replaced,
        length(?) AS incoming FROM conversation_versions WHERE conversation_id=?`,
      )
      .get(replacingId, state, id)
    const projected = total - replaced + incoming
    // Existing oversized libraries can still switch unchanged or smaller versions.
    if (projected > 32 * 1024 * 1024 && projected > total)
      throw new Error('Saved versions exceed 32 Mi characters. Branch into a new chat.')
  }
  rememberActions(id, messages) {
    const insert = this.db.prepare(
      'INSERT INTO conversation_actions(conversation_id,message_id,data_json) VALUES(?,?,?) ON CONFLICT(conversation_id,message_id) DO UPDATE SET data_json=excluded.data_json',
    )
    for (const message of messages) {
      if (!message.request?.action) continue
      const receipt = normalizeMessages([
        {
          id: message.id,
          role: 'assistant',
          text: message.text,
          createdAt: message.createdAt,
          contextKey: message.contextKey,
          request: message.request,
        },
      ])[0]
      insert.run(id, receipt.id, JSON.stringify(receipt))
    }
  }
  checkedRecord(input) {
    const record = this.get(input.id)
    if (record.archivedAt) throw new Error('Restore this conversation before changing its history.')
    if (record.revision !== input.revision)
      throw new Error('This chat changed. Reopen History before trying again.')
    if (
      this.db
        .prepare('SELECT 1 FROM messages WHERE conversation_id=? AND streaming=1')
        .get(record.id)
    )
      throw new Error('Stop the current response before changing conversation history.')
    return record
  }
  revise(input) {
    return this.transaction(() => {
      if (!['edit', 'retry', 'regenerate', 'delete'].includes(input.kind))
        throw new Error('Invalid conversation action.')
      const record = this.checkedRecord(input)
      const target = record.messages.findIndex((message) => message.id === input.messageId)
      if (target < 0) throw new Error('Message no longer exists.')
      let start = target
      while (start >= 0 && record.messages[start].role !== 'user') start--
      if (start < 0) throw new Error('This answer has no question to revise.')
      if (input.kind === 'edit') string(input.text, 'question', 1024 * 1024)
      if (record.versions.length >= 100)
        throw new Error('This chat has 100 versions. Branch into a new chat to continue.')
      this.checkpoint(record)
      const messages = record.messages.slice(0, start),
        id = randomUUID()
      const state = {
        messages,
        draft:
          input.kind === 'delete'
            ? record.draft
            : (input.text ?? record.messages[start].instruction ?? record.messages[start].text),
        lastChatAt: record.lastChatAt,
      }
      const label = `${input.kind[0].toUpperCase()}${input.kind.slice(1)} ${record.versions.length + 1}`
      const serialized = JSON.stringify(state)
      this.checkVersionCapacity(record.id, serialized)
      this.db
        .prepare(
          'INSERT INTO conversation_versions(conversation_id,id,label,created_at,source_message_id,kind,state_json,parent_version_id) VALUES(?,?,?,?,?,?,?,?)',
        )
        .run(
          record.id,
          id,
          label,
          Date.now(),
          record.messages[start].id,
          input.kind,
          serialized,
          record.activeVersionId,
        )
      this.db.prepare('UPDATE conversations SET active_version=? WHERE id=?').run(id, record.id)
      this.save({ ...record, ...state, baselineId: null })
      return this.get(record.id)
    })
  }
  switchVersion(input) {
    return this.transaction(() => {
      const record = this.checkedRecord(input)
      string(input.versionId, 'version ID', 100)
      if (record.activeVersionId === input.versionId) return record
      const version = this.db
        .prepare('SELECT * FROM conversation_versions WHERE conversation_id=? AND id=?')
        .get(record.id, input.versionId)
      if (!version) throw new Error('Conversation version no longer exists.')
      this.checkpoint(record)
      const state = JSON.parse(version.state_json)
      this.db
        .prepare('UPDATE conversations SET active_version=? WHERE id=?')
        .run(version.id, record.id)
      this.save({ ...record, ...state, baselineId: null })
      return this.get(record.id)
    })
  }
  branch(input) {
    return this.transaction(() => {
      const record = this.checkedRecord(input)
      const index = record.messages.findIndex((message) => message.id === input.messageId)
      if (index < 0) throw new Error('Message no longer exists.')
      const copy = this.create({
        folder: record.folder,
        folderName: record.folderName,
        modelId: record.modelId,
        sourceId: record.sourceId,
        chatKind: record.chatKind,
      })
      const nextQuestion = record.messages.findIndex(
        (message, position) => position > index && message.role === 'user',
      )
      this.save({
        ...copy,
        messages: record.messages.slice(
          0,
          nextQuestion < 0 ? record.messages.length : nextQuestion,
        ),
        baselineId: null,
        lastChatAt: record.lastChatAt,
      })
      this.db
        .prepare('UPDATE conversations SET title=?,source_conversation_id=? WHERE id=?')
        .run(`${record.title.slice(0, 180)} (branch)`, record.id, copy.id)
      this.rememberActions(copy.id, record.actions)
      return this.get(copy.id)
    })
  }
  importLegacy(entries) {
    if (entries == null) return 0
    if (!Array.isArray(entries) || entries.length > 500)
      throw new Error('Legacy import batch is too large.')
    let imported = 0
    for (const entry of entries) {
      string(entry.key, 'legacy key')
      if (this.db.prepare('SELECT 1 FROM legacy_imports WHERE source_key=?').get(entry.key))
        continue
      const messages = normalizeMessages(entry.messages, true)
      const draft = string(entry.draft ?? '', 'legacy draft', 1024 * 1024, true)
      if (!messages.length && !draft) continue
      this.transaction(() => {
        if (this.db.prepare('SELECT 1 FROM legacy_imports WHERE source_key=?').get(entry.key))
          return
        const record = this.create(entry)
        this.save({
          id: record.id,
          revision: 0,
          messages,
          draft,
          modelId: record.modelId,
          baselineId: null,
          lastChatAt: null,
        })
        this.db
          .prepare('INSERT INTO legacy_imports VALUES(?,?,?)')
          .run(entry.key, record.id, Date.now())
        imported++
      })
    }
    return imported
  }
  saveSnapshot(id, scan) {
    this.row(id)
    const snapshotId = randomUUID()
    this.transaction(() => {
      this.db
        .prepare('INSERT INTO snapshots VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run(
          snapshotId,
          id,
          scan.startedAt,
          scan.finishedAt,
          JSON.stringify(scan.scope),
          scan.hash,
          Number(scan.complete),
          scan.fileCount,
          scan.directoryCount,
          scan.bytesHashed,
          JSON.stringify(scan.issues),
        )
      const insert = this.db.prepare('INSERT INTO snapshot_entries VALUES(?,?,?,?,?,?,?,?)')
      for (const entry of scan.entries)
        insert.run(
          snapshotId,
          key(entry.path),
          entry.path,
          entry.kind,
          entry.hash,
          entry.status,
          entry.size ?? null,
          entry.mtimeMs ?? null,
        )
    })
    return {
      id: snapshotId,
      hash: scan.hash,
      complete: scan.complete,
      startedAt: scan.startedAt,
      finishedAt: scan.finishedAt,
      fileCount: scan.fileCount,
      directoryCount: scan.directoryCount,
      bytesHashed: scan.bytesHashed,
      issues: scan.issues,
    }
  }
  baseline(id) {
    const row = this.row(id)
    if (!row.baseline_id) return null
    const saved = this.db
      .prepare('SELECT * FROM snapshots WHERE id=? AND conversation_id=?')
      .get(row.baseline_id, id)
    if (!saved) return null
    return {
      scope: JSON.parse(saved.scope_json),
      hash: saved.tree_hash,
      complete: Boolean(saved.complete),
      startedAt: saved.started_at,
      since: saved.started_at,
      issues: JSON.parse(saved.issues_json),
      entries: this.db
        .prepare(
          'SELECT path,kind,hash,status,size,mtime_ms AS mtimeMs FROM snapshot_entries WHERE snapshot_id=?',
        )
        .all(saved.id),
    }
  }
  close() {
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    this.db.close()
  }
}

/** Full content hashing, never an mtime-only cache. Unverified is not unchanged. */
async function fingerprint(input, roots, options = {}) {
  const scope = normalizeScope(input),
    limits = { ...LIMITS, ...options.limits }
  const startedAt = Date.now(),
    issues = [],
    entries = [],
    visited = new Set()
  let bytesHashed = 0,
    fileCount = 0,
    directoryCount = 0,
    incomplete = false
  const signal = options.signal
  const problem = (text) => {
    incomplete = true
    if (issues.length < 100) issues.push(text)
  }
  const guard = () => {
    if (signal?.aborted) throw scanCancelled()
    if (Date.now() - startedAt > limits.durationMs)
      throw new Error('Fingerprint time limit reached.')
  }
  const authorizedRoots = []
  for (const value of roots) {
    try {
      const root = absolute(value)
      if (key(await fs.realpath(root)) === key(root) && (await fs.lstat(root)).isDirectory())
        authorizedRoots.push(root)
    } catch {
      /* Unavailable/detached roots do not authorize hashing. */
    }
  }
  const authorize = async (file) => {
    const root = authorizedRoots.find((root) => contains(root, file))
    if (!root) throw new Error('Folder is unavailable or no longer attached to the workspace.')
    if (key(await fs.realpath(root)) !== key(root))
      throw new Error('Workspace root has changed or become a link.')
    if (key(await fs.realpath(file)) !== key(file))
      throw new Error('Linked paths are not followed.')
    return root
  }
  const rootList = [...(scope.opened ? [scope.opened] : []), ...scope.directories, ...scope.files]
  const uniqueRoots = [...new Map(rootList.map((root) => [key(root), root])).values()]
    .filter(
      (root) =>
        !rootList.some(
          (other) =>
            key(root) !== key(other) && contains(other, root) && !scope.files.includes(other),
        ),
    )
    .sort((a, b) => (key(a) < key(b) ? -1 : 1))
  const statSignature = (stat) =>
    [stat.dev, stat.ino, stat.size, stat.mtimeNs ?? stat.mtimeMs, stat.ctimeNs ?? stat.ctimeMs]
      .map(String)
      .join(':')
  const walk = async (file, depth) => {
    guard()
    const fileKey = key(file)
    if (visited.has(fileKey)) return null
    if (entries.length >= limits.entries) {
      problem('Entry limit reached; some paths were not checked.')
      return null
    }
    visited.add(fileKey)
    const entry = {
      path: file,
      kind: 'unknown',
      hash: null,
      status: 'unverified',
      size: null,
      mtimeMs: null,
    }
    entries.push(entry)
    if (options.excludeDirectory && contains(options.excludeDirectory, file)) {
      problem('The Nawa history database directory is excluded from its own fingerprints.')
      return entry
    }
    const root = authorizedRoots.find((root) => contains(root, file))
    if (!root) {
      problem(`${file}: unavailable or detached workspace root.`)
      return entry
    }
    let before
    try {
      before = await fs.lstat(file, { bigint: true })
      entry.kind = before.isDirectory() ? 'directory' : before.isFile() ? 'file' : 'link-or-special'
      if (before.isSymbolicLink() || (!before.isDirectory() && !before.isFile())) {
        problem(`${file}: links and special files are not followed.`)
        return entry
      }
      await authorize(file)
      entry.size = Number(before.size)
      entry.mtimeMs = Number(before.mtimeMs)
      if (before.isDirectory()) {
        directoryCount++
        if (depth >= limits.depth) {
          problem(`${file}: directory depth limit reached.`)
          return entry
        }
        const names = [],
          directory = await fs.opendir(file)
        for await (const child of directory) {
          guard()
          if (names.length + entries.length >= limits.entries) {
            problem(`${file}: entry limit reached.`)
            break
          }
          names.push(child.name)
        }
        names.sort()
        const children = []
        for (const name of names) {
          const child = await walk(path.join(file, name), depth + 1)
          if (child) children.push(child)
          if (entries.length >= limits.entries) {
            problem(`${file}: entry limit reached.`)
            break
          }
        }
        await authorize(file)
        const after = await fs.lstat(file, { bigint: true })
        if (statSignature(before) !== statSignature(after)) {
          problem(`${file}: directory changed while it was being scanned.`)
          return entry
        }
        if (children.every((child) => child.status === 'ok')) {
          entry.hash = sha(
            JSON.stringify(
              children.map((child) => [path.basename(child.path), child.kind, child.hash]),
            ),
          )
          entry.status = 'ok'
        }
        return entry
      }
      fileCount++
      if (before.nlink > 1n) {
        problem(`${file}: hard-linked files are not hashed.`)
        return entry
      }
      if (
        Number(before.size) > limits.fileBytes ||
        bytesHashed + Number(before.size) > limits.totalBytes
      ) {
        problem(`${file}: fingerprint byte limit reached.`)
        return entry
      }
      const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
      try {
        const opened = await handle.stat({ bigint: true })
        if (statSignature(before) !== statSignature(opened))
          throw new Error('File changed before hashing.')
        const hash = createHash('sha256'),
          buffer = Buffer.allocUnsafe(256 * 1024)
        let count = 0
        while (true) {
          guard()
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
          if (!bytesRead) break
          bytesHashed += bytesRead
          count += bytesRead
          if (bytesHashed > limits.totalBytes || count > limits.fileBytes)
            throw new Error('Fingerprint byte limit reached.')
          hash.update(buffer.subarray(0, bytesRead))
        }
        const after = await handle.stat({ bigint: true })
        const named = await fs.lstat(file, { bigint: true })
        await authorize(file)
        if (
          statSignature(before) !== statSignature(after) ||
          statSignature(before) !== statSignature(named) ||
          BigInt(count) !== before.size
        ) {
          throw new Error('File changed while it was being hashed.')
        }
        entry.hash = hash.digest('hex')
        entry.status = 'ok'
      } finally {
        await handle.close()
      }
    } catch (error) {
      if (signal?.aborted) throw error
      if (error?.code === 'ENOENT' && key(file) !== key(root)) {
        // Missing beneath an available registered root is a verifiable deletion.
        entry.status = 'missing'
        entry.kind = before?.isDirectory() ? 'directory' : 'file'
      } else problem(`${file}: ${errorText(error)}`)
    }
    return entry
  }
  for (const root of uniqueRoots) {
    try {
      await walk(root, 0)
    } catch (error) {
      if (signal?.aborted) throw error
      problem(errorText(error))
      break
    }
  }
  // Revalidate authority after the walk. This also prevents an offline root from appearing unchanged.
  for (const root of authorizedRoots) {
    if (!uniqueRoots.some((item) => contains(root, item))) continue
    try {
      if (key(await fs.realpath(root)) !== key(root))
        problem(`${root}: workspace root changed during scan.`)
    } catch {
      problem(`${root}: workspace root became unavailable during scan.`)
    }
  }
  const complete =
    !incomplete && entries.every((entry) => entry.status === 'ok' || entry.status === 'missing')
  const hash = complete
    ? sha(
        JSON.stringify(
          entries
            .map((entry) => [key(entry.path), entry.kind, entry.hash, entry.status])
            .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
        ),
      )
    : null
  return {
    scope,
    entries,
    hash,
    complete,
    startedAt,
    finishedAt: Date.now(),
    fileCount,
    directoryCount,
    bytesHashed,
    issues,
  }
}

function compareSnapshots(before, after) {
  const result = {
    status: 'unchanged',
    since: before.since ?? before.startedAt,
    checkedAt: after.finishedAt,
    added: 0,
    removed: 0,
    modified: 0,
    unverified: 0,
    changes: [],
    issues: [...(before.issues || []), ...after.issues].slice(0, 100),
    complete: before.complete && after.complete,
    truncated: false,
  }
  const add = (kind, entry) => {
    result[kind]++
    if (result.changes.length < 100)
      result.changes.push({ kind, path: entry.path, entryType: entry.kind })
    else result.truncated = true
  }
  const old = new Map(before.entries.map((entry) => [key(entry.path), entry]))
  const current = new Map(after.entries.map((entry) => [key(entry.path), entry]))
  for (const [p, entry] of old) {
    const now = current.get(p)
    if (entry.status === 'missing') {
      if (now?.status === 'ok') add('added', now)
      else if (!now || now.status === 'unverified') add('unverified', now || entry)
    } else if (!now || now.status === 'missing') {
      add(after.complete ? 'removed' : 'unverified', entry)
    } else if (entry.status !== 'ok' || now.status !== 'ok') add('unverified', now)
    else if (
      entry.kind !== now.kind ||
      (now.kind !== 'directory' && entry.hash !== now.hash) ||
      entry.path !== now.path
    )
      add('modified', now)
  }
  for (const [p, entry] of current)
    if (!old.has(p) && entry.status !== 'missing') {
      add(entry.status === 'ok' && before.complete ? 'added' : 'unverified', entry)
    }
  if (result.added + result.removed + result.modified) result.status = 'changed'
  else if (!result.complete || result.unverified) result.status = 'incomplete'
  else if (before.hash !== after.hash) {
    // Conservative fallback for an empty-directory/layout change not represented by a leaf delta.
    result.status = 'changed'
  }
  return result
}

async function startWorker() {
  const directory = path.dirname(workerData.databasePath)
  await fs.mkdir(directory, { recursive: true, mode: 0o700 })
  const store = new HistoryStore(workerData.databasePath)
  try {
    await fs.chmod(workerData.databasePath, 0o600)
  } catch {
    /* Windows permissions are managed by the user profile. */
  }
  const scans = new Map(),
    cancelledEarly = new Set()
  let activeScans = 0
  const handleScan = async (operation, payload, roots, owner) => {
    const scanId = string(payload.scanId, 'scan ID', 100),
      token = `${owner}:${scanId}`
    if (cancelledEarly.delete(token)) throw scanCancelled()
    if (scans.size >= 16)
      throw new Error('Too many fingerprint requests. Try again after the current check finishes.')
    const controller = new AbortController()
    if (scans.has(token)) throw new Error('Duplicate fingerprint request.')
    scans.set(token, controller)
    let acquired = false
    try {
      while (activeScans >= 2) {
        if (controller.signal.aborted) throw scanCancelled()
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      if (controller.signal.aborted) throw scanCancelled()
      acquired = true
      activeScans++
      store.row(payload.id)
      const before = operation === 'compare' ? store.baseline(payload.id) : null
      if (operation === 'compare' && !before)
        return {
          status: 'no-baseline',
          since: null,
          checkedAt: Date.now(),
          added: 0,
          removed: 0,
          modified: 0,
          unverified: 0,
          changes: [],
          issues: ['This conversation has no historical fingerprint.'],
          complete: false,
          truncated: false,
        }
      const scan = await fingerprint(before ? before.scope : payload.scope, roots, {
        signal: controller.signal,
        excludeDirectory: directory,
      })
      if (controller.signal.aborted) throw scanCancelled()
      return before ? compareSnapshots(before, scan) : store.saveSnapshot(payload.id, scan)
    } finally {
      scans.delete(token)
      if (acquired) activeScans--
    }
  }
  parentPort.on('message', async (message) => {
    const { requestId, operation, payload = {}, roots = [], owner = 0 } = message
    try {
      let result
      switch (operation) {
        case 'relocate':
          result = store.relocate(payload)
          break
        case 'initialize':
          result = {
            databasePath: workerData.databasePath,
            imported: store.importLegacy(payload.legacy),
          }
          break
        case 'list':
          result = store.list(payload)
          break
        case 'listFolders':
          result = store.listFolders(payload)
          break
        case 'create':
          result = store.create(payload)
          break
        case 'artifactSelection':
          result = store.artifactSelection(payload.id, payload.messageId)
          break
        case 'get':
          result = store.get(payload.id)
          break
        case 'export':
          result = store.exportConversation(payload.id)
          break
        case 'save':
          result = store.save(payload)
          break
        case 'getDraft':
          result = store.getDraft(payload.id)
          break
        case 'saveDraft':
          result = store.saveDraft(payload)
          break
        case 'consumeDraft':
          result = store.consumeDraft(payload)
          break
        case 'rename':
          result = store.rename(payload.id, payload.title)
          break
        case 'delete':
          result = store.delete(payload.id)
          break
        case 'restore':
          result = store.restore(payload.id)
          break
        case 'purge':
          result = store.purge(payload.id)
          break
        case 'archive':
          result = store.archive(payload.id, payload.archived)
          break
        case 'branch':
          result = store.branch(payload)
          break
        case 'revise':
          result = store.revise(payload)
          break
        case 'switchVersion':
          result = store.switchVersion(payload)
          break
        case 'capture':
        case 'compare':
          result = await handleScan(operation, payload, roots, owner)
          break
        case 'cancelScan': {
          const token = `${owner}:${string(payload.scanId, 'scan ID', 100)}`
          if (scans.has(token)) scans.get(token).abort()
          else {
            if (cancelledEarly.size > 1000) cancelledEarly.clear()
            cancelledEarly.add(token)
          }
          break
        }
        case 'cancelOwner':
          for (const [token, controller] of scans)
            if (token.startsWith(`${owner}:`)) controller.abort()
          break
        case 'close':
          for (const controller of scans.values()) controller.abort()
          store.close()
          parentPort.postMessage({ requestId, result: null })
          parentPort.close()
          return
        default:
          throw new Error('Unsupported conversation operation.')
      }
      parentPort.postMessage({ requestId, result: result ?? null })
    } catch (error) {
      // Cancellation is expected when a chat closes or a newer scan replaces this one.
      if (error.code === 'HISTORY_SCAN_CANCELLED')
        parentPort.postMessage({ requestId, result: { cancelled: true } })
      else parentPort.postMessage({ requestId, error: errorText(error) })
    }
  })
  parentPort.postMessage({ ready: true })
}

module.exports = {
  HistoryStore,
  fingerprint,
  compareSnapshots,
  normalizeScope,
  normalizeMessages,
  key,
  contains,
  LIMITS,
}
if (!isMainThread)
  startWorker().catch((error) => {
    parentPort.postMessage({ startupError: errorText(error) })
    parentPort.close()
  })
