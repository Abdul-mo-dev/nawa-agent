import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ConversationBuffer } from '../src/application/history/conversation-buffer'
import { DraftBuffer } from '../src/application/history/draft-buffer'
import { GeneralAgentStore } from '../src/main/general-agent/store'
import type { ConversationDraftApi, ConversationHistoryApi } from '../src/shared/conversation-api'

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
  buffer.edit('durable despite a lost reply')
  await buffer.flush()
  expect(buffer.error).toBeNull()
  expect(buffer.dirty).toBe(false)
  expect(store.getDraft(record.id)).toMatchObject({
    text: 'durable despite a lost reply',
    revision: 1,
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
