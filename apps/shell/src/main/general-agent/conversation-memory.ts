import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import {
  ConversationMemory,
  isMemoryTool,
  memoryOffset,
  memoryPageSize,
  memoryQuery,
  memoryTools,
  visibleAnswer,
  type MemoryEntry,
} from '@nawa/agent-core'
import type { AgentEntryActivity } from '../../shared/general-agent-api'
import type { PiTurn } from './pi'
import { resourcePathKey } from '../../shared/resource-selection'

const searchSchema = memoryTools.find((tool) => tool.name === 'search_conversation')!.inputSchema
export const generalMemoryDefinitions = [
  ...memoryTools.map(({ name, description, inputSchema }) => ({
    name,
    description,
    parameters: inputSchema,
  })),
  {
    name: 'search_other_conversations',
    description:
      'Only when the user asks to search other General Agent chats. Requires approval for each query. Returns snippets of matching messages from other active chats, excluding drafts, archived chats and Trash.',
    parameters: searchSchema,
  },
  {
    name: 'semantic_search_conversation',
    description:
      'Search this chat by meaning using local embeddings of message excerpts, 40 messages per batch. Follow nextOffset to scan older messages. First use can download the local model.',
    parameters: searchSchema,
  },
]

/** External content keeps entries authoritative. Changes and purges update the index atomically. */
export function installMemorySearch(db: DatabaseSync) {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='agent_memory_fts'").get()) return
  if (!db.prepare("SELECT sqlite_compileoption_used('ENABLE_FTS5') AS enabled").get()?.enabled)
    return
  db.exec(`
    CREATE VIRTUAL TABLE agent_memory_fts USING fts5(text,content='entries',content_rowid='seq',tokenize='trigram');
    CREATE TRIGGER agent_memory_insert AFTER INSERT ON entries BEGIN
      INSERT INTO agent_memory_fts(rowid,text) VALUES(new.seq,new.text);
    END;
    CREATE TRIGGER agent_memory_delete AFTER DELETE ON entries BEGIN
      INSERT INTO agent_memory_fts(agent_memory_fts,rowid,text) VALUES('delete',old.seq,old.text);
    END;
    CREATE TRIGGER agent_memory_update AFTER UPDATE OF text ON entries WHEN old.text <> new.text BEGIN
      INSERT INTO agent_memory_fts(agent_memory_fts,rowid,text) VALUES('delete',old.seq,old.text);
      INSERT INTO agent_memory_fts(rowid,text) VALUES(new.seq,new.text);
    END;
    INSERT INTO agent_memory_fts(agent_memory_fts) VALUES('rebuild');
  `)
}

const turn =
  "(SELECT u.id FROM entries u WHERE u.chatId=e.chatId AND u.seq<=e.seq AND u.role='user' ORDER BY u.seq DESC LIMIT 1)"
const visible = 'c.deletedAt IS NULL AND c.trashedAt IS NULL AND c.archivedAt IS NULL'
const searchable = "e.role IN ('user','assistant')"
function retrieval(name: string) {
  return (
    isMemoryTool(name) ||
    name === 'search_other_conversations' ||
    name === 'semantic_search_conversation'
  )
}

export function generalMemory(
  db: DatabaseSync,
  chatId: string,
  beforeId: string,
  directory: string,
  availability: (turnId: string, id: string, signal: AbortSignal) => Promise<string>,
) {
  const bound = db
    .prepare("SELECT seq,activity FROM entries WHERE chatId=? AND id=? AND role='user'")
    .get(chatId, beforeId)
  if (!bound) throw new Error('Conversation memory boundary unavailable.')
  const before = Number(bound.seq)
  const current: AgentEntryActivity | undefined = bound.activity
    ? JSON.parse(String(bound.activity))
    : undefined
  const selected = new Set(current?.resources?.files.map(resourcePathKey))
  function records(name: string, args: Record<string, unknown>) {
    const entries: MemoryEntry[] = []
    const detail = name === 'get_tool_result' || name === 'get_conversation_turn'
    const argsSQL: (string | number)[] = [chatId, before]
    let condition = ''
    if (name === 'summary' || name === 'get_conversation_summary') {
      const start = memoryOffset(args.offset)
      const turns = db
        .prepare(
          "SELECT seq FROM entries WHERE chatId=? AND role='user' AND seq<? ORDER BY seq DESC LIMIT ? OFFSET ?",
        )
        .all(chatId, before, memoryPageSize + 1, start)
      if (!turns.length) return new ConversationMemory([], undefined, { conversationId: chatId })
      condition =
        "AND e.seq>=? AND e.seq<COALESCE((SELECT min(seq) FROM entries WHERE chatId=? AND role='user' AND seq>?),?)"
      if (name === 'summary') {
        condition += ` AND EXISTS (SELECT 1 FROM entries owner WHERE owner.chatId=e.chatId AND owner.id=${turn} AND json_extract(owner.activity,'$.status')='completed')`
      }
      argsSQL.push(Number(turns.at(-1)!.seq), chatId, Number(turns[0]!.seq), before)
    } else if (name === 'list_attachments') condition = "AND e.role='user'"
    else if (name === 'list_artifacts' || name === 'get_artifact')
      condition = "AND e.role='tool' AND json_array_length(e.activity,'$.outputs')>0"
    if (name === 'get_conversation_turn' || name === 'get_tool_result') {
      const key = name === 'get_conversation_turn' ? args.turnId : args.id
      if (typeof key !== 'string' || !key || key.length > 512) throw new Error('Invalid record ID.')
      condition =
        name === 'get_conversation_turn' ? 'AND ' + turn + '=?' : "AND e.role='tool' AND e.id=?"
      argsSQL.push(key)
    }
    // Large tool bodies are fetched only for a requested record.
    const text = detail ? 'e.text' : "CASE WHEN e.role='tool' THEN '' ELSE substr(e.text,1,240) END"
    const rows = db
      .prepare(
        `SELECT e.id,e.role,e.tool,e.activity,${text} AS body,${turn} AS turnId
        FROM entries e WHERE e.chatId=? AND e.seq<? AND e.role IN ('user','assistant','tool') ${condition} ORDER BY e.seq`,
      )
      .iterate(...argsSQL)
    for (const row of rows) {
      if (!row.turnId) continue
      const activity: AgentEntryActivity | undefined = row.activity
        ? JSON.parse(String(row.activity))
        : undefined
      const id = String(row.id),
        turnId = String(row.turnId)
      const at = activity?.startedAt
      const text = row.role === 'assistant' ? visibleAnswer(String(row.body)) : String(row.body)
      if (row.role === 'tool') {
        const tool = String(row.tool)
        if (
          retrieval(tool) ||
          activity?.decision === 'denied' ||
          activity?.decision === 'cancelled'
        )
          continue
        entries.push({
          id,
          turnId,
          kind: 'tool',
          name: tool,
          text,
          status: activity?.status ?? 'unknown',
          truncated:
            text.endsWith('[Display truncated]') || text.startsWith('[Earlier output omitted]'),
          ...(at ? { at } : {}),
        })
        for (const output of activity?.outputs ?? []) {
          if (output.toolEntryId !== id || (output.turnId && output.turnId !== turnId)) continue
          entries.push({
            kind: 'artifact',
            id: output.id,
            turnId,
            toolId: id,
            name: output.name,
            at: output.recordedAt,
            text: output.reference,
            status: output.operation,
            ...(output.fingerprint ? { version: output.fingerprint } : {}),
          })
        }
      } else {
        entries.push({
          id,
          turnId,
          kind: row.role === 'user' ? 'user' : 'assistant',
          text,
          ...(at ? { at } : {}),
        })
        if (row.role === 'user') {
          const files = activity?.resources?.files ?? activity?.targets ?? []
          for (const [index, path] of files.entries())
            entries.push({
              id: id + ':file:' + index,
              turnId,
              kind: 'attachment',
              text: path,
              name: path,
              availability: selected.has(resourcePathKey(path)) ? 'selected' : 'requires selection',
              ...(at ? { at } : {}),
            })
        }
      }
    }
    return new ConversationMemory(entries, undefined, { conversationId: chatId })
  }

  function search(name: string, args: Record<string, unknown>) {
    const tools = name === 'search_tool_results'
    const other = name === 'search_other_conversations'
    const query = tools && args.query === undefined ? '' : memoryQuery(args.query)
    const start = memoryOffset(args.offset)
    const indexed =
      [...query].length >= 3 &&
      db.prepare("SELECT 1 FROM sqlite_master WHERE name='agent_memory_fts'").get()
    const body = indexed
      ? 'e.seq IN (SELECT rowid FROM agent_memory_fts WHERE agent_memory_fts MATCH ?)'
      : 'instr(lower(e.text),lower(?))>0'
    const filter = tools ? '(' + body + ' OR instr(lower(e.tool),lower(?))>0)' : body
    const params = [indexed ? '"' + query.replaceAll('"', '""') + '"' : query]
    if (tools) params.push(query)
    const rows = db
      .prepare(
        `SELECT e.chatId,c.title,e.id,e.role,e.tool,${turn} AS turnId,
        CASE WHEN e.role='assistant' THEN e.text
          ELSE substr(e.text,max(1,instr(lower(e.text),lower(?))-90),300) END AS excerpt,
        json_extract(e.activity,'$.status') AS status
        FROM entries e JOIN chats c ON e.chatId=c.id WHERE ${visible}
        AND e.chatId${other ? '<>' : '='}? AND e.seq<? AND ${tools ? "e.role='tool' AND coalesce(json_extract(e.activity,'$.decision'),'') NOT IN ('denied','cancelled')" : searchable}
        AND ${filter} ORDER BY e.seq DESC`,
      )
      .iterate(query, chatId, before, ...params)
    let skipped = 0
    const matches = []
    for (const row of rows) {
      if (tools && retrieval(String(row.tool))) continue
      // Filter before slicing. An old match may be inside a private block
      // whose opening tag is outside the 300-character excerpt.
      if (row.role === 'assistant') {
        const answer = visibleAnswer(String(row.excerpt))
        const index = answer.toLowerCase().indexOf(query.toLowerCase())
        if (index === -1) continue
        const offset = Math.max(0, index - 90)
        row.excerpt = answer.slice(offset, offset + 300)
      }
      if (skipped++ < start) continue
      if (matches.length === memoryPageSize) return { matches, nextOffset: start + memoryPageSize }
      matches.push(row)
    }
    return { matches, nextOffset: null }
  }
  async function semantic(args: Record<string, unknown>, signal: AbortSignal) {
    const query = memoryQuery(args.query),
      start = memoryOffset(args.offset)
    const rows = db
      .prepare(
        `SELECT e.id,e.role,${turn} AS turnId,substr(e.text,1,300) AS excerpt
      FROM entries e WHERE e.chatId=? AND e.seq<? AND ${searchable} ORDER BY e.seq DESC LIMIT 41 OFFSET ?`,
      )
      .all(chatId, before, start)
    const batch = rows.slice(0, 40)
    for (const row of batch)
      if (row.role === 'assistant') row.excerpt = visibleAnswer(String(row.excerpt))
    if (!batch.length) return { matches: [], nextOffset: null }
    const client = new (await import('../rag/native-embedding')).NativeEmbeddingClient(
      join(directory, '..', 'rag'),
      signal,
    )
    const [needle, ...vectors] = await client.embed([
      'query: ' + query,
      ...batch.map((row) => 'passage: ' + String(row.excerpt)),
    ])
    signal.throwIfAborted()
    if (!needle || vectors.length !== batch.length)
      throw new Error('Local semantic search unavailable.')
    const matches = batch
      .map((row, index) => ({
        ...row,
        score: vectors[index]!.vector.reduce((sum, v, i) => sum + v * needle.vector[i]!, 0),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, memoryPageSize)
    return { matches, nextOffset: rows.length > 40 ? start + 40 : null }
  }
  const tools: NonNullable<PiTurn['hostTools']> = {
    definitions: generalMemoryDefinitions,
    async execute({ name, input }, signal) {
      signal.throwIfAborted()
      const definition = generalMemoryDefinitions.find((tool) => tool.name === name)
      if (
        !definition ||
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Object.keys(input).some(
          (key) => !Object.hasOwn(definition.parameters.properties as object, key),
        )
      )
        throw new Error('Invalid conversation memory request.')
      if (!db.prepare(`SELECT 1 FROM chats c WHERE c.id=? AND ${visible}`).get(chatId))
        throw new Error('Conversation unavailable.')
      if (name === 'semantic_search_conversation')
        return JSON.stringify(await semantic(input, signal))
      if (
        ['search_conversation', 'search_tool_results', 'search_other_conversations'].includes(name)
      )
        return JSON.stringify(search(name, input))
      const summary = name === 'get_conversation_summary'
      const result = await records(name, input).read(
        name,
        summary ? { ...input, offset: 0 } : input,
      )
      if (summary && result.nextOffset !== null) result.nextOffset += memoryOffset(input.offset)
      if (name === 'get_artifact' && 'turnId' in result)
        result.availability = await availability(result.turnId, result.id, signal)
      return JSON.stringify(result)
    },
  }
  // Nawa owns the transcript. Project only completed exchanges before this
  // accepted task. Never replay tool payloads, model thinking, grants or prompts
  // generated by earlier workers. Older turns remain available via memory tools.
  function conversation(maxChars: number) {
    const rows = db
      .prepare(
        `
      SELECT substr(u.text,1,8192) AS question,
        (SELECT substr(a.text,1,12288) FROM entries a
         WHERE a.chatId=u.chatId AND a.role='assistant' AND a.seq>u.seq AND a.seq<?
           AND a.seq < (SELECT min(n.seq) FROM entries n
             WHERE n.chatId=u.chatId AND n.role='user' AND n.seq>u.seq)
         ORDER BY a.seq DESC LIMIT 1) AS answer,
        json_extract(u.activity,'$.startedAt') AS startedAt,
        json_extract(u.activity,'$.finishedAt') AS finishedAt
      FROM entries u WHERE u.chatId=? AND u.role='user' AND u.seq<?
        AND json_extract(u.activity,'$.status')='completed'
      ORDER BY u.seq DESC LIMIT 8`,
      )
      .all(before, chatId, before)
    const exchanges: { question: string; answer: string; startedAt: number; finishedAt: number }[] =
      []
    let remaining = maxChars
    for (const row of rows) {
      if (!row.answer || !row.question) continue
      if (remaining < 256) break
      const question = String(row.question),
        answer = visibleAnswer(String(row.answer))
      if (!answer.trim()) continue
      const q = Math.min(
        question.length,
        Math.max(Math.floor(remaining / 2), remaining - answer.length),
      )
      const a = Math.min(answer.length, remaining - q)
      const excerpt = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
      exchanges.unshift({
        question: excerpt(question, q),
        answer: excerpt(answer, a),
        startedAt: Number(row.startedAt ?? 0),
        finishedAt: Number(row.finishedAt ?? 0),
      })
      remaining -= q + a
    }
    return exchanges
  }
  return { tools, conversation, brief: () => records('summary', {}).brief() }
}
