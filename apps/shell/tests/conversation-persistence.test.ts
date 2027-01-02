import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { RunCoordinator } from '../src/main/agents/run-coordinator'
import { GeneralAgentStore } from '../src/main/general-agent/store'
import { COMPUTER_SPECIALIST_ID } from '../src/shared/computer-specialist'
const { HistoryStore } = createRequire(import.meta.url)('../src/main/history/history-worker.cjs')
const close: Array<() => void> = []
afterEach(() => {
  for (const cleanup of close.splice(0).reverse()) cleanup()
})
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'nawa-history-persistence-'))
  close.push(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'history'))
  const file = join(root, 'history', 'conversations.sqlite3')
  const store = new HistoryStore(file)
  const ledger = new RunCoordinator(file)
  const general = new GeneralAgentStore(join(root, 'general-agent'), file)
  close.push(
    () => store.close(),
    () => ledger.close(),
    () => general.close(),
  )
  return { root, file, store, ledger, general }
}

it('filters older assistant messages for display and export without changing user examples', () => {
  const { general } = fixture()
  const id = general.create()
  general.append(id, 'user', '<think>example</think>')
  general.append(id, 'assistant', '<think>private</think>Visible')
  for (const { entries } of [general.history(id), general.export(id)])
    expect(entries.map((entry) => entry.text)).toEqual(['<think>example</think>', 'Visible'])
})

it('permanently deletes workspace transcripts, drafts and run records in one transaction while retaining a tombstone', () => {
  const { store, ledger } = fixture()
  const record = store.create({ folder: null, folderName: 'Workspace' })
  store.saveDraft({ id: record.id, revision: 0, text: 'private draft' })
  const run = ledger.begin(record.id, 'workspace')
  run.event('status', 'waiting', 'private reference')
  run.finish('completed')
  store.delete(record.id)
  store.db.exec(
    "CREATE TRIGGER fail_draft_purge BEFORE DELETE ON conversation_drafts BEGIN SELECT RAISE(ABORT,'fixture failure'); END",
  )
  expect(() => store.purge(record.id)).toThrow('fixture failure')
  expect(ledger.events(run.id)).toHaveLength(3)
  expect(
    store.db.prepare('SELECT text FROM conversation_drafts WHERE conversation_id=?').get(record.id)
      .text,
  ).toBe('private draft')
  store.db.exec('DROP TRIGGER fail_draft_purge')
  store.purge(record.id)
  expect(ledger.events(run.id)).toEqual([])
  expect(
    store.db.prepare('SELECT 1 FROM agent_runs WHERE conversation_id=?').get(record.id),
  ).toBeUndefined()
  expect(
    store.db.prepare('SELECT 1 FROM conversation_drafts WHERE conversation_id=?').get(record.id),
  ).toBeUndefined()
  expect(
    store.db.prepare('SELECT deleted_at FROM conversations WHERE id=?').get(record.id).deleted_at,
  ).toBeGreaterThan(0)
  expect(() => store.saveDraft({ id: record.id, revision: 1, text: 'late autosave' })).toThrow(
    'no longer exists',
  )
  expect(() => store.save({ ...record, draft: 'late transcript' })).toThrow('no longer exists')
})

it('returns distinct folder metadata across both modes without paging through transcripts', () => {
  const { root, store, general } = fixture()
  for (let i = 0; i < 65; i++)
    store.create({ folder: join(root, `folder-${i}`), folderName: `Folder ${i}` })
  store.create({ folder: join(root, 'folder-1'), folderName: 'Folder 1' })
  const archived = store.create({ folder: join(root, 'archived'), folderName: 'Archived' })
  store.archive(archived.id, true)
  const trash = store.create({ folder: join(root, 'trash'), folderName: 'Trash' })
  store.delete(trash.id)
  const agent = general.create()
  general.create() // Default private work directories should not appear as folder filters.
  general.setFolder(agent, join(root, 'general-folder'))
  expect(store.list({}).conversations).toHaveLength(50)
  expect(store.listFolders()).toHaveLength(66)
  expect(store.listFolders()).toContainEqual({
    folder: join(root, 'general-folder'),
    folderName: 'general-folder',
  })
  expect(store.listFolders({ view: 'archived' })).toEqual([
    { folder: join(root, 'archived'), folderName: 'Archived' },
  ])
  expect(store.listFolders({ view: 'trash' })).toEqual([
    { folder: join(root, 'trash'), folderName: 'Trash' },
  ])
})

it('keeps file and agent results out of workspace-only history and its folder choices', () => {
  const { general, store, root } = fixture()
  general.setFolder(general.create(), join(root, 'agent'))
  const workspace = store.create({ folder: join(root, 'project'), folderName: 'Project' })
  store.create({ folder: join(root, 'file.md'), folderName: 'file.md', chatKind: 'file' })
  expect(store.list({}).total).toBe(2)
  expect(store.list({ workspaceOnly: true })).toMatchObject({
    total: 1,
    conversations: [{ id: workspace.id }],
  })
  expect(store.listFolders({ workspaceOnly: true })).toEqual([
    { folder: workspace.folder, folderName: 'Project' },
  ])
})

it('matches older specialist chats only to unambiguous saved names', () => {
  const { root, store, general, file } = fixture()
  const role = { name: 'Writer', instructions: 'Write copy.' }
  const writer = general.saveSpecialist(role)
  const writerChat = general.create(writer.id)
  const editor = general.saveSpecialist({ ...role, name: 'Editor' })
  general.create(editor.id)
  general.saveSpecialist({ ...role, name: 'Editor' })
  store.db.exec('ALTER TABLE chats DROP COLUMN specialistId')
  const upgraded = new GeneralAgentStore(join(root, 'general-agent'), file)
  close.push(() => upgraded.close())
  expect(upgraded.summary(writerChat).specialistId).toBe(writer.id)
  expect(
    upgraded.query({ agent: { kind: 'specialist', id: editor.id, name: 'Editor' } }).total,
  ).toBe(0)
  expect(upgraded.query({ agent: { kind: 'specialist', name: 'Editor' } }).total).toBe(1)
})

it('scopes agent history before paging, search, folder filters and archive actions', () => {
  const { general, root } = fixture()
  const draft = { name: 'Reviewer', instructions: 'Review copy.' }
  const reviewer = general.saveSpecialist(draft)
  const first = general.create(reviewer.id)
  const folder = join(root, 'review')
  general.setFolder(first, folder)
  general.saveSpecialist({ ...draft, name: 'Editor' }, reviewer.id)
  general.create(reviewer.id)
  general.create(general.saveSpecialist(draft).id)
  const computer = general.create(COMPUTER_SPECIALIST_ID)
  const plain = general.create()
  const agent = { kind: 'specialist', id: reviewer.id, name: 'Editor' } as const
  expect(general.query({ agent, limit: 1, offset: 1 })).toMatchObject({
    total: 2,
    conversations: [{}],
  })
  expect(general.query({ agent, query: 'Reviewer' }).conversations.map((row) => row.id)).toEqual([
    first,
  ])
  expect(general.query({ agent: { kind: 'general' } }).conversations.map((row) => row.id)).toEqual([
    plain,
  ])
  expect(general.query({ agent: { kind: 'computer' } }).conversations.map((row) => row.id)).toEqual(
    [computer],
  )
  expect(general.listFolders({ agent })).toEqual([folder])
  expect(general.listFolders({ agent: { kind: 'general' } })).toEqual([])
  general.archive(first, true)
  expect(general.query({ agent, view: 'archived' }).total).toBe(1)
  expect(general.query({ agent }).total).toBe(1)
  expect(general.query().total).toBe(4)
})

it('gives General Agent history bounded paging, literal text search, archive/trash/restore, and full exports', () => {
  const { root, general } = fixture()
  for (let i = 0; i < 55; i++) general.create()
  const id = general.create()
  general.rename(id, 'Searchable conversation')
  general.setFolder(id, join(root, 'selected'))
  for (let i = 0; i < 70; i++) general.append(id, 'assistant', `Message ${i}`)
  const receipt = general.append(id, 'tool', '', 'inspect_file', { status: 'completed' })
  general.updateTool(receipt, {}, { input: '{"path":"selected"}', output: 'Only 100% complete' })
  expect(general.list()).toHaveLength(50)
  expect(general.query({ limit: 20, offset: 40 }).conversations).toHaveLength(16)
  expect(general.query({ query: '100%' }).conversations.map((chat) => chat.id)).toEqual([id])
  expect(general.query({ query: '100_' }).total).toBe(0)
  expect(general.query({ folder: join(root, 'selected') }).total).toBe(1)
  expect(general.query({ folder: null }).total).toBe(55)
  const exported = general.export(id)
  expect(exported.entries).toHaveLength(71)
  expect(exported.entries.at(-1)).toMatchObject({
    text: 'Only 100% complete',
    input: '{"path":"selected"}',
  })
  general.archive(id, true)
  expect(general.listFolders({ view: 'archived' })).toEqual([join(root, 'selected')])
  expect(general.query({ query: 'Searchable' }).total).toBe(0)
  expect(general.query({ view: 'archived' }).conversations.map((chat) => chat.id)).toEqual([id])
  expect(() => general.start(id, 'cannot send', 'model')).toThrow('Restore')
  general.delete(id)
  expect(general.listFolders({ view: 'trash' })).toEqual([join(root, 'selected')])
  expect(general.query({ view: 'trash' }).total).toBe(1)
  general.restore(id)
  expect(general.query({ view: 'archived' }).total).toBe(1)
  general.archive(id, false)
  expect(general.summary(id).title).toBe('Searchable conversation')
})

it('purges General Agent receipts, draft, ledger and native sessions while late writes stay rejected', () => {
  const { root, store, ledger, general } = fixture()
  const id = general.create()
  const task = ledger.begin(id, 'general')
  general.start(id, 'private question', 'model')
  general.append(id, 'assistant', 'private reply')
  expect(() => general.delete(id)).toThrow('active conversation')
  general.finish(id, undefined, 'completed')
  task.finish('completed')
  store.saveDraft({ id, revision: 0, text: 'private next draft' })
  const session = join(root, 'general-agent', 'sessions', id, 'session.jsonl')
  mkdirSync(join(session, '..'), { recursive: true })
  writeFileSync(session, 'native context')
  general.delete(id)
  general.purge(id)
  expect(existsSync(session)).toBe(false)
  expect(ledger.events(task.id)).toEqual([])
  expect(store.db.prepare('SELECT 1 FROM entries WHERE chatId=?').get(id)).toBeUndefined()
  expect(
    store.db.prepare('SELECT 1 FROM conversation_drafts WHERE conversation_id=?').get(id),
  ).toBeUndefined()
  expect(() => general.append(id, 'assistant', 'late write')).toThrow('not found')
  expect(() => store.saveDraft({ id, revision: 1, text: 'late draft' })).toThrow('no longer exists')
  expect(() => general.purge(id)).not.toThrow() // Idempotent native-session cleanup retry.
})

it('uses portable folder identity and rejects malformed history queries', () => {
  const { general, store } = fixture()
  const windows = general.create()
  general.setFolder(windows, 'C:\\Work\\Reports')
  const upper = general.create(),
    lower = general.create()
  general.setFolder(upper, '/case/Reports')
  general.setFolder(lower, '/case/reports')
  expect(
    general.query({ folder: 'c:/work/reports/' }).conversations.map((chat) => chat.id),
  ).toEqual([windows])
  expect(general.query({ folder: '/case/Reports' }).conversations.map((chat) => chat.id)).toEqual([
    upper,
  ])
  expect(general.query({ folder: '/case/reports' }).conversations.map((chat) => chat.id)).toEqual([
    lower,
  ])
  for (const input of [null, [], { view: '' }, { view: 1 }, { view: 'invalid' }]) {
    expect(() => general.query(input as never)).toThrow('Invalid history')
    expect(() => general.listFolders(input as never)).toThrow('Invalid history')
    expect(() => store.list(input)).toThrow('Invalid history')
    expect(() => store.listFolders(input)).toThrow('Invalid history')
  }
})

it('keeps a user-supplied General conversation title when the first turn starts', () => {
  const { general } = fixture()
  const id = general.create()
  general.rename(id, 'My named conversation')
  general.start(id, 'The first question', 'model')
  general.finish(id, undefined, 'completed')
  expect(general.summary(id).title).toBe('My named conversation')
})

it('preserves archived, trashed, and deleted identities when importing a newer legacy General store', () => {
  const root = mkdtempSync(join(tmpdir(), 'nawa-general-state-migration-'))
  close.push(() => rmSync(root, { recursive: true, force: true }))
  const directory = join(root, 'general-agent')
  const legacy = new GeneralAgentStore(directory)
  const specialist = legacy.saveSpecialist({ name: 'Legacy editor', instructions: 'Edit text.' })
  const specialistChat = legacy.create(specialist.id)
  const archived = legacy.create(),
    trashed = legacy.create(),
    deleted = legacy.create()
  legacy.archive(archived, true)
  legacy.delete(trashed)
  legacy.delete(deleted)
  legacy.purge(deleted)
  legacy.close()
  const migrated = new GeneralAgentStore(directory, join(root, 'history', 'conversations.sqlite3'))
  close.push(() => migrated.close())
  expect(
    migrated
      .query({ agent: { kind: 'specialist', ...specialist } })
      .conversations.map((row) => row.id),
  ).toEqual([specialistChat])
  expect(migrated.query({ view: 'archived' }).conversations.map((chat) => chat.id)).toEqual([
    archived,
  ])
  expect(migrated.query({ view: 'trash' }).conversations.map((chat) => chat.id)).toEqual([trashed])
  expect(() => migrated.summary(deleted)).toThrow('not found')
})
