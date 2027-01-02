import { createRequire } from 'node:module'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { GeneralAgentStore } from '../src/main/general-agent/store'
import { NativeEmbeddingClient } from '../src/main/rag/native-embedding'
import { createSelectedResourceTools } from '../src/main/agents/selected-resource-tools'
import type { DirectoryActionsApi } from '../src/shared/directory-actions-api'
import { GeneralAgentService } from '../src/main/general-agent/service'
import { rememberTool, turnMemory } from '../src/application/history/turn-memory'
import type { HistoryMessage } from '../src/shared/conversation-api'
import type { HistoryRequest } from '../src/shared/directory-evidence'
import type { PiTurn } from '../src/main/general-agent/pi'

const { HistoryStore } = createRequire(import.meta.url)('../src/main/history/history-worker.cjs')
const cleanup: (() => void)[] = []
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn()
})
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'nawa-memory-'))
  cleanup.push(() => rmSync(root, { recursive: true, force: true }))
  const store = new GeneralAgentStore(root)
  cleanup.push(() => store.close())
  return { root, store }
}
const invoke = async (
  tools: NonNullable<PiTurn['hostTools']>,
  name: string,
  input: Record<string, unknown> = {},
) =>
  JSON.parse(
    String(await tools.execute({ name, input, id: 'invoke' }, new AbortController().signal)),
  )

it('keeps private blocks in legacy replies out of search snippets and future prompts', async () => {
  const { store } = fixture()
  const id = store.create()
  const turnId = store.start(id, 'First question', 'model')
  store.append(id, 'assistant', '<think>' + 'x'.repeat(150) + ' private-note</think>Public answer')
  store.finish(id, undefined, 'completed')
  const memory = store.memory(id, store.start(id, 'Next question', 'model'))
  expect(memory.conversation(2000)[0]?.answer).toBe('Public answer')
  expect(
    (await invoke(memory.tools, 'search_conversation', { query: 'private-note' })).matches,
  ).toEqual([])
  expect(
    (await invoke(memory.tools, 'search_conversation', { query: 'Public' })).matches[0].excerpt,
  ).toBe('Public answer')
  expect((await invoke(memory.tools, 'get_conversation_turn', { turnId })).text).not.toContain(
    'private-note',
  )
})

it('recovers General Agent references, earlier pages and tool results from disk, scoped to completed history', async () => {
  const { root, store } = fixture()
  const id = store.create()
  const file = join(root, 'source.txt')
  const output = join(root, 'report.txt')
  writeFileSync(output, 'new report')
  const turnId = store.start(id, 'Summarize quarterly costs', 'model', [file], root, {
    files: [file],
    directories: [],
  })
  const receipt = store.append(id, 'tool', '', 'write', { status: 'completed' })
  store.updateTool(
    receipt,
    {
      outputs: [
        {
          id: 'artifact',
          name: 'report.txt',
          reference: output,
          tool: 'write',
          operation: 'created',
          toolEntryId: receipt,
          turnId,
          recordedAt: 1,
          checks: [],
        },
      ],
    },
    { output: 'x'.repeat(7600) + ' the detailed total' },
  )
  store.append(id, 'assistant', 'quarterly report 日本語')
  store.finish(id, undefined, 'completed')
  for (let n = 0; n < 70; n++) store.append(id, 'user', 'Later question ' + n)
  const next = store.start(id, 'Unfinished current task', 'model')
  store.finish(id, undefined, 'completed')
  const reopened = new GeneralAgentStore(root)
  cleanup.push(() => reopened.close())
  const { tools } = reopened.memory(id, next)
  expect((await invoke(tools, 'search_conversation', { query: 'QUARTERLY' })).matches).toHaveLength(
    2,
  )
  expect((await invoke(tools, 'search_conversation', { query: '日本語' })).matches[0].turnId).toBe(
    turnId,
  )
  expect((await invoke(tools, 'search_conversation', { query: 'current task' })).matches).toEqual(
    [],
  )
  expect((await invoke(tools, 'search_conversation', { query: '" OR %' })).matches).toEqual([])
  expect((await invoke(tools, 'get_conversation_turn', { turnId })).text).toContain(
    'quarterly costs',
  )
  expect((await invoke(tools, 'list_attachments')).matches[0]).toMatchObject({
    turnId,
    excerpt: file,
  })
  expect((await invoke(tools, 'list_artifacts')).matches[0]).toMatchObject({
    turnId,
    toolId: receipt,
  })
  expect(await invoke(tools, 'get_artifact', { id: 'artifact' })).toMatchObject({
    text: output,
    availability: 'available',
  })
  rmSync(output)
  expect((await invoke(tools, 'get_artifact', { id: 'artifact' })).availability).not.toBe(
    'available',
  )
  expect(
    (await invoke(tools, 'search_tool_results', { query: 'detailed total' })).matches[0].id,
  ).toBe(receipt)
  const first = await invoke(tools, 'get_tool_result', { id: receipt })
  const last = await invoke(tools, 'get_tool_result', { id: receipt, offset: first.nextOffset })
  expect(first.text + last.text).toBe('x'.repeat(7600) + ' the detailed total')
  expect(last.nextOffset).toBeNull()
  expect((await invoke(tools, 'get_conversation_summary')).nextOffset).toBe(8)
  const older = await invoke(tools, 'get_conversation_summary', { offset: 64 })
  expect(older.turns.at(-1).turnId).toBe(turnId)
  expect(older.nextOffset).toBeNull()
  await expect(invoke(tools, 'get_tool_result', { id: receipt, offset: -1 })).rejects.toThrow()
  await expect(invoke(tools, 'list_artifacts', { chatId: 'another' })).rejects.toThrow()
})

it('reads a current attachment in pages and rejects an old selection before touching its contents', async () => {
  const { root } = fixture()
  const path = join(root, 'current.txt')
  const readFile = vi.fn(async () => ({
    path,
    start: 2,
    end: 6,
    untrustedDocumentText: 'data',
    sourceHash: 'b'.repeat(64),
  }))
  const tools = createSelectedResourceTools(
    {
      createOwner: () => ({
        api: {
          begin: async () => 'turn',
          readFile,
          cancel: vi.fn(async () => {}),
        } as unknown as DirectoryActionsApi,
        close: async () => {},
      }),
      fileApi: { listWorkspaceFolder: vi.fn(), readFolderChatFile: vi.fn() },
      sourceStatuses: vi.fn(),
    },
    { opened: root, files: [path], directories: [] },
    new AbortController().signal,
  )
  try {
    await expect(invoke(tools, 'read_attachment', { path: join(root, 'old.txt') })).rejects.toThrow(
      /access denied/,
    )
    expect(readFile).not.toHaveBeenCalled()
    expect(await invoke(tools, 'read_attachment', { path, offset: 2, maxChars: 4 })).toMatchObject({
      untrustedDocumentText: 'data',
    })
    expect(readFile).toHaveBeenCalledWith('turn', path, 2, 4, undefined)
  } finally {
    await tools.close()
  }
})

it('ranks local semantic results in batches without embedding other chats or tool output', async () => {
  const { store } = fixture()
  const id = store.create()
  store.append(store.create(), 'user', 'unrelated private text')
  store.append(id, 'tool', 'sensitive body', 'read')
  for (let i = 0; i < 41; i++) store.append(id, 'user', 'older message ' + i)
  store.append(id, 'assistant', 'budget')
  const { tools } = store.memory(id, store.append(id, 'user', 'upcoming request'))
  const embed = vi
    .spyOn(NativeEmbeddingClient.prototype, 'embed')
    .mockImplementation(async (inputs) =>
      inputs.map((value) => ({
        dimensions: 2,
        vector: new Float32Array(/finance|budget/.test(value) ? [1, 0] : [0, 1]),
      })),
    )
  cleanup.push(() => embed.mockRestore())
  const result = await invoke(tools, 'semantic_search_conversation', { query: 'finance' })
  expect(result.nextOffset).toBe(40)
  expect(result.matches[0].excerpt).toBe('budget')
  expect(
    (await invoke(tools, 'semantic_search_conversation', { query: 'finance', offset: 40 })).matches,
  ).toHaveLength(2)
  expect(JSON.stringify(embed.mock.calls)).not.toMatch(/private|sensitive|upcoming/)
})

it('filters cross-chat search by lifecycle, updates the index on edit and purge, and excludes tool bodies', async () => {
  const { store } = fixture()
  const other = store.create(),
    id = store.create()
  const question = store.append(other, 'user', 'private older words')
  const receipt = store.append(other, 'tool', 'private tool data', 'read')
  store.setText(question, 'private replacement')
  const marker = store.append(id, 'user', 'my current question')
  const { tools } = store.memory(id, marker)
  const search = async () =>
    (await invoke(tools, 'search_other_conversations', { query: 'private' })).matches
  expect(await search()).toEqual([
    expect.objectContaining({ id: question, excerpt: 'private replacement' }),
  ])
  expect((await invoke(tools, 'search_conversation', { query: 'private' })).matches).toEqual([])
  await expect(invoke(tools, 'get_tool_result', { id: receipt })).rejects.toThrow()
  store.archive(other, true)
  expect(await search()).toEqual([])
  store.archive(other, false)
  store.delete(other)
  expect(await search()).toEqual([])
  store.purge(other)
  expect(await search()).toEqual([])
  store.delete(id)
  await expect(search()).rejects.toThrow()
})

it('makes memory tools available to the real General Agent service with an approval for other chats', async () => {
  const { store } = fixture()
  const other = store.create()
  store.append(other, 'user', 'target phrase')
  const seen = vi.fn()
  const agent = new GeneralAgentService(
    store,
    async (turn) => {
      const request = {
        name: 'search_other_conversations',
        id: 'request',
        input: { query: 'target' },
      }
      if (await turn.approve(request))
        seen(await invoke(turn.hostTools!, request.name, request.input))
    },
    () => ({ id: 'local', api: 'openai-completions', baseUrl: 'http://localhost' }),
    () => {},
  )
  const id = agent.create().id
  agent.send(id, 'Search my other chats', '')
  await vi.waitFor(() => expect(agent.get(id).approvals).toHaveLength(1))
  expect(seen).not.toHaveBeenCalled()
  agent.decide(id, agent.get(id).approvals[0]!.id, true)
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(seen).toHaveBeenCalledWith(
    expect.objectContaining({ matches: [expect.objectContaining({ chatId: other })] }),
  )
})

it('round trips separate workspace results, validates evidence on demand and isolates file previews', async () => {
  const store = new HistoryStore(':memory:')
  cleanup.push(() => store.close())
  const record = store.create({ folder: null, folderName: 'Workspace' })
  const results: NonNullable<HistoryRequest['results']> = []
  rememberTool(results, 'read_file', {
    summary: 'read',
    output: JSON.stringify({ value: 'valuable result', password: 'secret' }),
  })
  rememberTool(results, 'search_conversation', { summary: 'memory', output: 'recursive data' })
  const source = { path: join(process.cwd(), 'report.csv'), hash: 'b'.repeat(64) }
  const messages: HistoryMessage[] = [
    {
      id: 'u',
      role: 'user',
      text: 'question',
      createdAt: 1,
      contextKey: 'selected',
      request: { id: 'turn', phase: 'user', outcome: 'completed' },
    },
    {
      id: 'a',
      role: 'assistant',
      text: 'answer',
      createdAt: 2,
      contextKey: 'selected',
      request: { id: 'turn', phase: 'final', outcome: 'completed', evidence: [source], results },
    },
  ]
  store.save({ ...record, messages })
  const saved = store.get(record.id).messages
  const verify = vi.fn(async () => ['turn'])
  const memory = turnMemory(saved, { contextKey: 'selected', verify })
  const found = await memory.execute('search_tool_results', { query: 'valuable' })
  expect(verify).toHaveBeenCalledWith([{ id: 'turn', evidence: [source] }])
  expect(found.output).toContain('valuable result')
  expect(found.output).not.toContain('secret')
  expect(memory.entries.filter((e) => e.kind === 'tool')).toHaveLength(1)
  verify.mockResolvedValue([])
  expect((await memory.execute('get_tool_result', { id: 'a:tool:0' })).isError).toBe(true)
  expect(turnMemory(saved, { contextKey: 'different', verify }).entries).toEqual([])
  expect(turnMemory(saved, { snapshotHash: 'new' }).entries).toEqual([])
  expect(
    turnMemory(
      messages.map((m) => ({ ...m, snapshotHash: 'same' })),
      { snapshotHash: 'same' },
    ).entries,
  ).toHaveLength(3)
})
