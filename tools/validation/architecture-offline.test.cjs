// Run with Node >=22.13 and TypeScript available (or set NAWA_TYPESCRIPT_PATH).
// Exercises the actual dependency-light backend modules without Electron or network.
const ts = require(process.env.NAWA_TYPESCRIPT_PATH || 'typescript')
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { pathToFileURL } = require('node:url')
require.extensions['.ts'] = (module, filename) => {
  // TypeScript leaves import.meta.url in CommonJS output. Resolve it against
  // the real source path before Node classifies the output as an ES module.
  const source = fs
    .readFileSync(filename, 'utf8')
    .replaceAll('import.meta.url', JSON.stringify(pathToFileURL(filename).href))
  module._compile(
    ts.transpileModule(source, {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
    filename,
  )
}
const shell = '../../apps/shell/src/'
const { decodeResourceSelection, snapshotSelection, resourceSelectionKey, resourcePaths } = require(
  shell + 'shared/resource-selection.ts',
)
const { ToolRegistry } = require(shell + 'main/tools/registry.ts')
const { GeneralAgentStore } = require(shell + 'main/general-agent/store.ts')
const { GeneralAgentService } = require(shell + 'main/general-agent/service.ts')
const { authorizePath } = require(shell + 'main/directory-actions/file-safety.ts')
function temp(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'nawa-architecture-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}
test('resource snapshots deduplicate Windows paths and cannot be changed after capture', () => {
  const snapshot = snapshotSelection('C:\\Work', ['C:\\Work\\A.txt', 'c:/work/a.txt'], ['C:\\Work'])
  assert.equal(snapshot.files.length, 1)
  assert.equal(resourcePaths(snapshot).length, 2)
  assert.ok(Object.isFrozen(snapshot) && Object.isFrozen(snapshot.files))
  assert.throws(() => snapshot.files.push('C:/Work/B.txt'), TypeError)
})
test('resource identity is order independent and preserves case-sensitive POSIX paths', () => {
  const a = snapshotSelection('/work', ['/work/B', '/work/b'], ['/work/dir'])
  const b = snapshotSelection('/work/', ['/work/b', '/work/B'], ['/work/dir'])
  assert.equal(a.files.length, 2)
  assert.equal(resourceSelectionKey(a), resourceSelectionKey(b))
})
test('strict resource decoding rejects relative paths, traversal, malformed and oversized input', () => {
  for (const input of [
    null,
    {},
    { opened: 'relative', files: [], directories: [] },
    { opened: null, files: ['/a/../b'], directories: [] },
    { opened: null, files: [null], directories: [] },
    { opened: null, files: Array(257).fill('/a'), directories: [] },
  ]) {
    assert.throws(() => decodeResourceSelection(input))
  }
  assert.deepEqual(decodeResourceSelection({ opened: null, files: ['/a'], directories: [] }), {
    opened: null,
    files: ['/a'],
    directories: [],
  })
})
test('host tool registry rejects duplicates and unknown tools', () => {
  const registry = new ToolRegistry([{ name: 'read_docx', value: 1 }])
  assert.equal(registry.get('read_docx').value, 1)
  assert.throws(() => registry.register({ name: 'read_docx', value: 2 }), /duplicate/)
  assert.throws(() => registry.get('missing'), /Unknown/)
  assert.throws(() => registry.register({ name: 'bad name' }), /Invalid/)
  assert.equal(registry.list().length, 1)
})
test('workspace filesystem boundary denies outside files and linked entries', async (t) => {
  const root = temp(t),
    workspace = join(root, 'workspace'),
    outside = join(root, 'outside.txt')
  fs.mkdirSync(workspace)
  const file = join(workspace, 'document.txt')
  fs.writeFileSync(file, 'data')
  fs.writeFileSync(outside, 'secret')
  await authorizePath([workspace], file)
  await assert.rejects(authorizePath([workspace], outside), /outside/)
  if (process.platform !== 'win32') {
    fs.symlinkSync(outside, join(workspace, 'link'))
    await assert.rejects(authorizePath([workspace], join(workspace, 'link')), /Linked/)
    fs.linkSync(file, join(workspace, 'hardlink'))
    await assert.rejects(authorizePath([workspace], file), /Linked/)
  }
})
test('failed model resolution does not mutate conversation working folder or history', (t) => {
  const root = temp(t),
    store = new GeneralAgentStore(join(root, 'agent'))
  try {
    const id = store.create(),
      original = store.summary(id).cwd
    const service = new GeneralAgentService(
      store,
      async () => assert.fail('must not run'),
      () => {
        throw new Error('Invalid model')
      },
      () => {},
    )
    assert.throws(
      () => service.send(id, 'test', 'invalid', { opened: root, files: [], directories: [] }, root),
      /Invalid model/,
    )
    assert.equal(store.summary(id).cwd, original)
    assert.deepEqual(store.history(id).entries, [])
  } finally {
    store.close()
  }
})
test('accepted task atomically persists resources and cwd, and active task cannot change cwd', async (t) => {
  const root = temp(t),
    store = new GeneralAgentStore(join(root, 'agent'))
  const folder = join(root, 'workspace'),
    next = join(folder, 'next'),
    selected = join(folder, 'report.txt')
  fs.mkdirSync(next, { recursive: true })
  fs.writeFileSync(selected, 'hello')
  let turn, finish
  const hold = new Promise((resolve) => {
    finish = resolve
  })
  const service = new GeneralAgentService(
    store,
    async (request) => {
      turn = request
      await hold
    },
    () => ({ id: 'test', api: 'openai-completions', baseUrl: 'http://localhost' }),
    () => {},
  )
  try {
    const id = store.create()
    const snapshot = decodeResourceSelection({
      opened: folder,
      files: [selected],
      directories: [next],
    })
    service.send(id, 'Inspect report', 'test', snapshot, folder)
    assert.equal(store.summary(id).cwd, folder)
    const entry = store.history(id).entries.find((item) => item.role === 'user')
    assert.equal(entry.text, 'Inspect report')
    assert.deepEqual(entry.activity.resources, snapshot)
    assert.equal(entry.activity.cwd, folder)
    assert.equal(turn.cwd, folder)
    // The prompt serializes the selection as JSON, including escaped Windows separators.
    assert.deepEqual(JSON.parse(turn.prompt.split('\n').at(-1)), {
      files: [selected],
      directories: [next],
    })
    assert.throws(() => service.setFolder(id, next), /finish or stop/)
    assert.throws(
      () => service.send(id, 'Second', 'test', { ...snapshot, opened: next }, next),
      /finish or stop/,
    )
    assert.equal(store.summary(id).cwd, folder)
    service.stop(id)
    finish()
    await service.stopAll()
    assert.equal(service.get(id).running, false)
    assert.deepEqual(
      store.history(id).entries.find((item) => item.role === 'user').activity.resources,
      snapshot,
    )
  } finally {
    finish()
    await service.stopAll()
    store.close()
  }
})

const { RunCoordinator } = require(shell + 'main/agents/run-coordinator.ts')
const { conversationDatabasePath, openConversationDatabase } = require(
  shell + 'main/conversations/database.ts',
)
const { ConversationBuffer } = require(shell + 'application/history/conversation-buffer.ts')

test('legacy Pi history migration keeps original receipts, native sessions and stable IDs', (t) => {
  const root = temp(t),
    directory = join(root, 'general-agent'),
    path = conversationDatabasePath(root)
  const old = new GeneralAgentStore(directory)
  const id = old.create()
  old.start(id, 'Legacy request', 'model', [], old.summary(id).cwd)
  const receipt = old.append(id, 'tool', '', 'read', { status: 'running' })
  old.updateTool(
    receipt,
    { decision: 'approved', status: 'completed' },
    { input: '{"path":"example"}', output: 'evidence' },
  )
  old.finish(id, undefined, 'completed')
  old.close()
  const session = join(directory, 'sessions', id, 'history.jsonl')
  fs.mkdirSync(join(directory, 'sessions', id), { recursive: true })
  fs.writeFileSync(session, 'native session')
  const migrated = new GeneralAgentStore(directory, path)
  try {
    assert.equal(migrated.summary(id).id, id)
    assert.equal(migrated.history(id).entries[0].text, 'Legacy request')
    assert.deepEqual(migrated.getToolDetails(id, receipt), {
      input: '{"path":"example"}',
      output: 'evidence',
    })
    assert.equal(fs.readFileSync(session, 'utf8'), 'native session')
  } finally {
    migrated.close()
  }
  const reopened = new GeneralAgentStore(directory, path)
  try {
    assert.equal(reopened.list().length, 1)
    assert.equal(reopened.history(id).entries.filter((e) => e.role === 'user').length, 1)
  } finally {
    reopened.close()
  }
  const original = new GeneralAgentStore(directory)
  try {
    assert.equal(original.getToolDetails(id, receipt).output, 'evidence')
  } finally {
    original.close()
  }
})

test('shared run ledger rejects concurrent runtime ownership and preserves ordered lifecycle', (t) => {
  const coordinator = new RunCoordinator(conversationDatabasePath(temp(t)))
  try {
    const observed = []
    coordinator.subscribe((event) => observed.push(event))
    const lease = coordinator.begin(
      'thread',
      'workspace',
      decodeResourceSelection({ opened: null, files: [], directories: [] }),
      'model',
    )
    assert.ok(coordinator.busy('thread'))
    assert.throws(() => coordinator.begin('thread', 'general'), /already active/)
    lease.event('approval-requested', 'waiting', 'receipt')
    lease.event('approval-resolved', 'running', 'receipt')
    lease.finish('completed')
    lease.finish('failed')
    assert.deepEqual(
      observed.map((e) => e.sequence),
      [1, 2, 3, 4],
    )
    assert.deepEqual(
      coordinator.events(lease.id).map((e) => e.status),
      ['running', 'waiting', 'running', 'completed'],
    )
    assert.equal(coordinator.busy('thread'), false)
    coordinator.begin('thread', 'general').finish('cancelled')
  } finally {
    coordinator.close()
  }
})

test('interrupted ledger tasks are marked incomplete without replaying any tools', (t) => {
  const path = conversationDatabasePath(temp(t)),
    first = new RunCoordinator(path)
  const lease = first.begin('thread', 'general')
  lease.event('tool-started', 'running', 'receipt')
  first.close()
  const restored = new RunCoordinator(path)
  try {
    assert.equal(restored.busy('thread'), false)
    assert.equal(restored.events(lease.id).at(-1).status, 'incomplete')
    assert.equal(restored.events(lease.id).length, 3)
    restored.begin('thread', 'workspace').finish('completed')
  } finally {
    restored.close()
  }
})

test('real Pi service registers lifecycle and approval before side effects', async (t) => {
  const root = temp(t),
    path = conversationDatabasePath(root),
    ledger = new RunCoordinator(path),
    store = new GeneralAgentStore(join(root, 'agent'), path)
  let release,
    reviewed = false
  const held = new Promise((resolve) => {
    release = resolve
  })
  const service = new GeneralAgentService(
    store,
    async (turn) => {
      const allowed = await turn.approve({ id: 'call', name: 'read', input: { path: 'a.txt' } })
      reviewed = allowed
      await held
    },
    () => ({ id: 'model', baseUrl: 'http://localhost', api: 'openai-completions' }),
    () => {},
    ledger,
  )
  try {
    const id = store.create()
    service.send(id, 'Inspect', 'model')
    const approval = service.get(id).approvals[0]
    assert.ok(approval && ledger.busy(id))
    assert.equal(reviewed, false)
    assert.throws(() => ledger.begin(id, 'workspace'), /already active/)
    service.decide(id, approval.id, true)
    // Approval policy evaluation may be asynchronous; wait for the released continuation.
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(reviewed, true)
    assert.throws(() => service.decide(id, approval.id, true), /no longer pending/)
    release()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(ledger.busy(id), false)
  } finally {
    release()
    await service.stopAll()
    store.close()
    ledger.close()
  }
})

test('remote conversation projection preserves user draft and never writes leased transcript', async () => {
  const record = {
    id: 'thread',
    revision: 1,
    updatedAt: 1,
    title: 'test',
    draft: 'request',
    modelId: '',
    messages: [],
  }
  let writes = []
  const buffer = new ConversationBuffer(record, {
    save: async (value) => {
      writes.push(value)
      return { revision: value.revision + 1, updatedAt: 2, title: 'test' }
    },
  })
  assert.equal(await buffer.beginRemote(async () => {}), 1)
  buffer.adoptRemote(
    {
      ...record,
      revision: 2,
      draft: '',
      messages: [{ id: 'a', role: 'assistant', text: 'partial' }],
    },
    false,
    null,
    async () => {},
  )
  buffer.edit((value) => ({ ...value, draft: 'next request', messages: [] }))
  await buffer.saveOnce()
  assert.equal(writes.length, 0)
  assert.equal(buffer.getSnapshot().messages[0].text, 'partial')
  buffer.adoptRemote(
    {
      ...record,
      revision: 3,
      draft: '',
      messages: [{ id: 'a', role: 'assistant', text: 'completed' }],
    },
    true,
    null,
    async () => {},
  )
  assert.equal(buffer.getSnapshot().draft, 'next request')
  await buffer.flush()
  assert.equal(writes[0].revision, 3)
  assert.equal(writes[0].draft, 'next request')
  assert.equal(writes[0].messages.length, 0)
})

test('newer conversation database is refused without changing the user version', (t) => {
  const path = conversationDatabasePath(temp(t)),
    db = openConversationDatabase(path)
  db.exec('PRAGMA user_version=999')
  db.close()
  assert.throws(() => openConversationDatabase(path), /newer Nawa/)
  const { DatabaseSync } = require('node:sqlite')
  const check = new DatabaseSync(path, { readOnly: true })
  try {
    assert.equal(check.prepare('PRAGMA user_version').get().user_version, 999)
  } finally {
    check.close()
  }
})
