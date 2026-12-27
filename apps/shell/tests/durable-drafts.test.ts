import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ConversationBuffer } from '../src/application/history/conversation-buffer'
import { DraftBuffer } from '../src/application/history/draft-buffer'
import { GeneralAgentStore } from '../src/main/general-agent/store'
import type { ConversationDraftApi, ConversationHistoryApi } from '../src/shared/conversation-api'
import type { AgentDraftSettings } from '../src/shared/general-agent-draft'

const { HistoryStore } = createRequire(import.meta.url)('../src/main/history/history-worker.cjs')
const cleanup: Array<() => void> = []
afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close()
})

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'nawa-drafts-'))
  cleanup.push(() => rmSync(root, { recursive: true, force: true }))
  const database = join(root, 'history.sqlite3')
  const store = new HistoryStore(database)
  cleanup.push(() => store.close())
  const api: ConversationDraftApi & Pick<ConversationHistoryApi, 'save'> = {
    getDraft: async (id) => store.getDraft(id),
    saveDraft: async (input) => store.saveDraft(input),
    consumeDraft: async (input) => store.consumeDraft(input),
    save: async (input) => store.save(input),
  }
  return {
    root,
    database,
    store,
    api,
    record: store.create({ folder: null, folderName: 'Workspace' }),
  }
}

it('persists next-message drafts while a remote run owns the transcript and restores them after reload', async () => {
  const { store, api, record } = fixture()
  const submitted = store.saveDraft({ id: record.id, revision: 0, text: 'first request' })
  const buffer = new ConversationBuffer(store.get(record.id), api)
  await buffer.beginRemote(async () => {})
  buffer.edit((value) => ({ ...value, draft: 'next request' }))
  await buffer.flush()
  expect(store.get(record.id).revision).toBe(0)
  expect(store.getDraft(record.id).text).toBe('next request')
  expect(store.consumeDraft({ id: record.id, revision: submitted.revision }).consumed).toBe(false)
  const saved = store.save({
    ...record,
    draft: '',
    preserveDraft: true,
    messages: [{ id: 'answer', role: 'assistant', text: 'done', createdAt: 1 }],
  })
  buffer.adoptRemote({ ...record, ...saved, draft: '', messages: [] }, true, null, async () => {})
  await buffer.flush()
  const reloaded = new ConversationBuffer(store.get(record.id), api)
  expect(reloaded.getSnapshot().draft).toBe('next request')
  expect(reloaded.getSnapshot().messages[0].text).toBe('done')
})

it('captures the submitted text and revision before later typing during an asynchronous start', async () => {
  const { store, api, record } = fixture()
  const buffer = new ConversationBuffer(record, api)
  buffer.edit((value) => ({ ...value, draft: 'submit this' }))
  const starting = buffer.beginRemote(async () => {})
  buffer.edit((value) => ({ ...value, draft: 'save this for later' }))
  await starting
  expect(buffer.submittedDraft?.text).toBe('submit this')
  expect(buffer.submittedDraft?.revision).toBeGreaterThan(0)
  await buffer.flush()
  await buffer.consumeDraft(buffer.submittedDraft!.revision!)
  expect(store.getDraft(record.id).text).toBe('save this for later')
})

it('rebases new typing over a consumed version without overwriting a competing edit', async () => {
  const { store, api, record } = fixture()
  store.saveDraft({ id: record.id, revision: 0, text: 'sent' })
  const buffer = await DraftBuffer.load(record.id, api)
  store.consumeDraft({ id: record.id, revision: 1 })
  buffer.edit('next message')
  await buffer.flush()
  expect(store.getDraft(record.id).text).toBe('next message')
  const stale = await DraftBuffer.load(record.id, api)
  const current = store.getDraft(record.id)
  store.saveDraft({ id: record.id, revision: current.revision, text: 'other window' })
  stale.edit('local unsaved text')
  await expect(stale.flush()).rejects.toThrow('draft changed')
  expect(stale.getSnapshot().text).toBe('local unsaved text')
  expect(store.getDraft(record.id).text).toBe('other window')
})

it('rejects stale draft writes independently of transcript revisions and supports Pi/new-chat drafts', async () => {
  const { root, database, store, record } = fixture()
  store.saveDraft({ id: record.id, revision: 0, text: 'saved' })
  expect(() => store.saveDraft({ id: record.id, revision: 0, text: 'stale' })).toThrow(
    'draft changed',
  )
  expect(store.get(record.id).revision).toBe(0)
  const general = new GeneralAgentStore(join(root, 'general-agent'), database)
  cleanup.push(() => general.close())
  const id = general.create()
  store.saveDraft({ id, revision: 0, text: 'general draft' })
  store.saveDraft({ id: 'general:new', revision: 0, text: 'before creating a chat' })
  expect(store.getDraft(id).text).toBe('general draft')
  expect(store.getDraft('general:new').text).toBe('before creating a chat')
  general.archive(id, true)
  expect(store.getDraft(id).text).toBe('general draft')
  expect(() => store.saveDraft({ id, revision: 1, text: 'late' })).toThrow('Restore')
  general.archive(id, false)
  general.delete(id)
  expect(() => store.saveDraft({ id, revision: 1, text: 'late' })).toThrow('no longer exists')
})

it('retries an unacknowledged consume even when no local text is dirty', async () => {
  const { store, api, record } = fixture()
  store.saveDraft({ id: record.id, revision: 0, text: 'submitted' })
  let fail = true
  const buffer = await DraftBuffer.load(record.id, {
    ...api,
    consumeDraft: async (input) => {
      const result = await api.consumeDraft(input)
      if (fail) {
        fail = false
        throw new Error('Lost consume acknowledgement')
      }
      return result
    },
  })
  await expect(buffer.consume(1)).rejects.toThrow('Lost consume')
  expect(buffer.dirty).toBe(false)
  expect(buffer.error).toContain('Lost consume')
  await buffer.flush()
  expect(buffer.getSnapshot().text).toBe('')
  expect(buffer.error).toBeNull()
})

it('recognizes a committed draft when its acknowledgement is lost', async () => {
  const { store, api, record } = fixture()
  let fail = true
  const buffer = await DraftBuffer.load(record.id, {
    ...api,
    saveDraft: async (input) => {
      const result = await api.saveDraft(input)
      if (fail) {
        fail = false
        throw new Error('Lost save acknowledgement')
      }
      return result
    },
  })
  buffer.replace('durable despite a lost reply', agentSettings())
  await buffer.flush()
  expect(buffer.error).toBeNull()
  expect(buffer.dirty).toBe(false)
  expect(store.getDraft(record.id)).toMatchObject({
    text: 'durable despite a lost reply',
    revision: 1,
    agent: agentSettings(),
  })
})

it('consumes a submitted draft in the same transaction as its first persisted user message', () => {
  const { store, record } = fixture()
  store.saveDraft({ id: record.id, revision: 0, text: 'submitted request' })
  const checkpoint = {
    ...record,
    preserveDraft: true,
    consumeDraftRevision: 1,
    messages: [{ id: 'user', role: 'user', text: 'submitted request', createdAt: 1 }],
  }
  store.db.exec(
    "CREATE TRIGGER fail_request_checkpoint BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT,'checkpoint failure'); END",
  )
  expect(() => store.save(checkpoint)).toThrow('checkpoint failure')
  expect(store.getDraft(record.id)).toMatchObject({ text: 'submitted request', revision: 1 })
  expect(store.get(record.id).messages).toEqual([])
  store.db.exec('DROP TRIGGER fail_request_checkpoint')
  store.save(checkpoint)
  expect(store.getDraft(record.id)).toMatchObject({ text: '', revision: 2, consumedRevision: 1 })
  expect(store.get(record.id).messages[0].text).toBe('submitted request')
})

it('migrates legacy workspace draft text once without resetting schema or draft revisions', () => {
  const { database, store, record } = fixture()
  store.save({ ...record, draft: 'legacy text' })
  store.db.exec('DROP TABLE conversation_drafts')
  const reopened = new HistoryStore(database)
  cleanup.push(() => reopened.close())
  expect(reopened.getDraft(record.id).text).toBe('legacy text')
  reopened.saveDraft({ id: record.id, revision: 0, text: 'new text' })
  const again = new HistoryStore(database)
  cleanup.push(() => again.close())
  expect(again.getDraft(record.id)).toMatchObject({ text: 'new text', revision: 1 })
  expect(again.db.prepare('PRAGMA user_version').get().user_version).toBe(4)
})

const agentSettings = (): AgentDraftSettings => ({
  version: 1,
  modelId: 'local-model',
  options: {
    reasoning: 'high',
    skillIds: ['research'],
    projectInstructions: false,
    approvalMode: 'ask',
    execution: { requests: 120, minutes: 60, tokens: 64000, verify: 'npm test', repair: true },
  },
  resources: { opened: '/project', files: ['/project/report.txt'], directories: [] },
})

it('stores and reloads the complete agent draft atomically and keeps text-only clients compatible', async () => {
  const { store, database, api, record } = fixture()
  const buffer = await DraftBuffer.load(record.id, api)
  buffer.replace('Review this report', agentSettings())
  await buffer.flush()
  const reopened = new HistoryStore(database)
  cleanup.push(() => reopened.close())
  expect(reopened.getDraft(record.id)).toMatchObject({
    text: 'Review this report',
    agent: agentSettings(),
  })
  const revision = reopened.getDraft(record.id).revision
  store.saveDraft({ id: record.id, revision, text: 'Updated text from an older client' })
  expect(store.getDraft(record.id).agent).toEqual(agentSettings())
  store.consumeDraft({ id: record.id, revision: revision + 1 })
  expect(store.getDraft(record.id)).toMatchObject({ text: '', consumedRevision: revision + 1 })
  expect(store.getDraft(record.id).agent).toBeUndefined()
})

it('persists and clears a delegated computer model profile independently of the chat model', async () => {
  const { store, api, record } = fixture()
  const buffer = await DraftBuffer.load(record.id, api)
  const draft = agentSettings()
  buffer.replace('Desktop request', {
    ...draft,
    options: { ...draft.options, computerModelId: 'eyes' },
  })
  await buffer.flush()
  expect(store.getDraft(record.id).agent.options.computerModelId).toBe('eyes')
  buffer.replace('Desktop request', draft)
  await buffer.flush()
  expect(store.getDraft(record.id).agent).toEqual(draft)
})

it('preserves newer metadata-only edits when an accepted task consumes its original draft', async () => {
  const { store, api, record } = fixture()
  const buffer = await DraftBuffer.load(record.id, api)
  buffer.replace('The same text', agentSettings())
  const submitted = await buffer.capture()
  const next = { ...agentSettings(), modelId: 'other-model' }
  buffer.replace('The same text', next)
  await buffer.consume(submitted.revision)
  await buffer.flush()
  expect(buffer.getSnapshot()).toMatchObject({ text: 'The same text', agent: next })
  expect(store.getDraft(record.id).agent).toEqual(next)
})

it('captures complete settings before caller mutations and later draft edits', async () => {
  const { store, api, record } = fixture()
  const buffer = await DraftBuffer.load(record.id, api)
  const original = agentSettings()
  buffer.replace('Request', original)
  const pending = buffer.capture()
  original.modelId = 'mutated outside the buffer'
  buffer.replace('Request', { ...agentSettings(), modelId: 'next-model' })
  expect((await pending).agent?.modelId).toBe('local-model')
  await buffer.flush()
  expect(store.getDraft(record.id).agent.modelId).toBe('next-model')
})

it('rejects unbounded or credential-bearing draft metadata at the storage boundary', () => {
  const { store, record } = fixture()
  const save = (agent: unknown) =>
    store.saveDraft({ id: record.id, revision: 0, text: 'draft', agent })
  expect(() => save({ ...agentSettings(), apiKey: 'must-not-be-stored' })).toThrow('draft settings')
  expect(() =>
    save({ ...agentSettings(), options: { ...agentSettings().options, skillIds: ['../escape'] } }),
  ).toThrow('draft choices')
  expect(() =>
    save({
      ...agentSettings(),
      resources: { opened: '/project', files: ['/project/../secret'], directories: [] },
    }),
  ).toThrow('draft resources')
  expect(() => save({ ...agentSettings(), modelId: 'm'.repeat(121) })).toThrow('draft model')
  expect(store.getDraft(record.id).revision).toBe(0)
})

it('adds draft metadata to an existing database without resetting old text or revisions', () => {
  const { store, database, record } = fixture()
  store.saveDraft({ id: record.id, revision: 0, text: 'legacy draft' })
  store.db.exec('ALTER TABLE conversation_drafts DROP COLUMN agent_json')
  const reopened = new HistoryStore(database)
  cleanup.push(() => reopened.close())
  expect(reopened.getDraft(record.id)).toMatchObject({ text: 'legacy draft', revision: 1 })
  reopened.saveDraft({ id: record.id, revision: 1, text: 'legacy draft', agent: agentSettings() })
  expect(reopened.getDraft(record.id).agent).toEqual(agentSettings())
})

it.each(['text', 'settings'] as const)(
  'keeps a competing window draft intact when rejected consume meets dirty local %s',
  async (change) => {
    const { store, api, record } = fixture()
    const submitted = store.saveDraft({
      id: record.id,
      revision: 0,
      text: 'Submitted task',
      agent: agentSettings(),
    })
    const buffer = await DraftBuffer.load(record.id, api)
    const remote = { ...agentSettings(), modelId: 'other-window-model' }
    store.saveDraft({
      id: record.id,
      revision: submitted.revision,
      text: 'Newer text saved by another window',
      agent: remote,
    })
    const local = { ...agentSettings(), modelId: 'next-local-model' }
    const localText = change === 'text' ? 'Next draft typed in this window' : submitted.text
    buffer.replace(localText, change === 'settings' ? local : agentSettings())
    await expect(buffer.consume(submitted.revision)).rejects.toThrow(
      'draft changed in another window',
    )
    await expect(buffer.flush()).rejects.toThrow('draft changed in another window')
    expect(buffer.getSnapshot()).toMatchObject({
      text: localText,
      agent: change === 'settings' ? local : agentSettings(),
    })
    expect(buffer.error).toContain('draft changed in another window')
    expect(store.getDraft(record.id)).toMatchObject({
      revision: submitted.revision + 1,
      text: 'Newer text saved by another window',
      agent: remote,
    })
  },
)
