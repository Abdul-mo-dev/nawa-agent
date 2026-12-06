// Run from the repository root with Node >=22.13 and TypeScript available.
// Tests the real backend workspace coordinator and selected-resource skill adapter.
// External model/native-editor operations are replaced with deterministic fixtures;
// unavailable XML parsing fails explicitly if invoked. No Electron or live model is required.
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const assert = require('node:assert/strict')
const { test } = require('node:test')
const ts = require(process.env.NAWA_TYPESCRIPT_PATH || 'typescript')
const root = path.resolve(__dirname, '../..')
const oldLoad = Module._load
Module._load = function (id, ...args) {
  if (id === '@xmldom/xmldom')
    return {
      DOMParser: class {
        parseFromString() {
          throw new Error('XML parsing is outside this isolated test')
        }
      },
      XMLSerializer: class {
        serializeToString() {
          throw new Error('XML serialization is outside this isolated test')
        }
      },
    }
  return oldLoad.call(this, id, ...args)
}
const oldResolve = Module._resolveFilename
Module._resolveFilename = function (id, ...args) {
  if (id.startsWith('@nawa/')) {
    const seg = id.split('/')
    const dir = path.join(root, 'packages', seg[1])
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json')))
    const entry = pkg.exports[seg.length === 2 ? '.' : './' + seg.slice(2).join('/')]
    if (entry)
      return oldResolve.call(
        this,
        path.join(
          dir,
          typeof entry === 'string' ? entry : entry.default || entry.import || entry.types,
        ),
        ...args,
      )
  }
  return oldResolve.call(this, id, ...args)
}
require.extensions['.ts'] = (module, filename) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
    filename,
  )
const shell = path.join(root, 'apps/shell/src')
const { WorkspaceRunService } = require(path.join(shell, 'main/agents/workspace-service.ts'))
const { HistoryStore } = require(path.join(shell, 'main/history/history-worker.cjs'))
const { RunCoordinator } = require(path.join(shell, 'main/agents/run-coordinator.ts'))
const { defaultAiSettings } = require(path.join(root, 'packages/ai-provider/src/providers.ts'))
const { createSelectedResourceTools, combineHostTools } = require(
  path.join(shell, 'main/agents/selected-resource-tools.ts'),
)
const { decodeResourceSelection } = require(path.join(shell, 'shared/resource-selection.ts'))
const scope = decodeResourceSelection({ opened: null, files: [], directories: [] })
const forbidden = () => {
  throw new Error('Unexpected native or file operation')
}

function fixture(t, transport, overrides = {}) {
  const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'nawa-runner-'))
  const dbPath = path.join(temp, 'history.sqlite3')
  const store = new HistoryStore(dbPath)
  const ledger = new RunCoordinator(dbPath)
  const record = store.create({ folder: null, folderName: 'Workspace' })
  let closed = 0
  const dependencies = {
    history: {
      get: async (id) => store.get(id),
      save: async (payload) => store.save(payload),
      consumeDraft: async (payload) => store.consumeDraft(payload),
    },
    createOwner: () => ({
      api: {
        begin: async () => 'private-run',
        validateEvidence: async () => ({ evidence: [], durationMs: 0, sourceCount: 0 }),
        verifyInspections: async () => ({ ok: true }),
        cancel: async () => {},
      },
      close: async () => {
        closed++
      },
    }),
    fileApi: { listWorkspaceFolder: forbidden, readFolderChatFile: forbidden },
    sourceStatuses: async () => [],
    authorize: async () => {},
    loadSettings: async () => defaultAiSettings(),
    transport: () => transport,
    notify: () => {},
    runs: ledger,
    ...overrides,
  }
  const service = new WorkspaceRunService(dependencies)
  t.after(async () => {
    await service.stopAll()
    ledger.close()
    store.close()
    fs.rmSync(temp, { recursive: true, force: true })
  })
  return { store, ledger, record, service, dependencies, closed: () => closed }
}
async function awaitState(service, id, predicate) {
  for (let i = 0; i < 100; i++) {
    const value = service.get(id)
    if (predicate(value)) return value
    await new Promise((resolve) => setTimeout(resolve, 30))
  }
  assert.fail('Workspace run did not reach the expected state')
}

test('backend workspace coordinator persists a completed response and releases ownership', async (t) => {
  let calls = 0
  const { service, record, store, ledger, closed } = fixture(t, {
    stream(_request, cb) {
      calls++
      queueMicrotask(() => {
        cb.onDelta('Hello from backend')
        cb.onDone()
      })
      return { cancel() {} }
    },
  })
  const start = await service.start({
    id: record.id,
    revision: record.revision,
    scope,
    language: 'en',
    options: { question: 'Say hello' },
  })
  const final = await awaitState(service, record.id, (value) => value?.terminal)
  assert.equal(final.view.phase, 'completed')
  assert.equal(closed(), 1)
  assert.equal(ledger.busy(record.id), false)
  assert.equal(ledger.events(start.token).at(-1).status, 'completed')
  assert.ok(calls > 0)
  assert.ok(
    store
      .get(record.id)
      .messages.some(
        (message) => message.role === 'assistant' && message.text.includes('Hello from backend'),
      ),
  )
})

test('workspace backend cancels an active model and retains its partial answer', async (t) => {
  let cancelled = false,
    started = false
  const { service, record, store, ledger, closed } = fixture(t, {
    stream(_request, cb) {
      started = true
      cb.onDelta('Partial response')
      return {
        cancel() {
          cancelled = true
          cb.onDone()
        },
      }
    },
  })
  const start = await service.start({
    id: record.id,
    revision: record.revision,
    scope,
    language: 'en',
    options: { question: 'Say hello' },
  })
  await awaitState(service, record.id, () => started)
  await assert.rejects(
    service.start({
      id: record.id,
      revision: record.revision,
      scope,
      language: 'en',
      options: { question: 'Duplicate' },
    }),
    /already has a task/,
  )
  await service.stop(record.id, start.token)
  const final = await awaitState(service, record.id, (value) => value?.terminal)
  assert.equal(final.view.phase, 'cancelled')
  assert.ok(cancelled)
  assert.equal(ledger.busy(record.id), false)
  assert.equal(closed(), 1)
  assert.ok(
    store
      .get(record.id)
      .messages.some(
        (message) => message.role === 'assistant' && message.text.includes('Partial response'),
      ),
  )
})

test('lost start replies recover one accepted request during authorization and after completion', async (t) => {
  let release,
    entered = false,
    calls = 0
  const authorized = new Promise((resolve) => {
    release = resolve
  })
  const { service, record, ledger, dependencies } = fixture(
    t,
    {
      stream(_request, cb) {
        calls++
        queueMicrotask(() => {
          cb.onDelta('Saved exactly once')
          cb.onDone()
        })
        return { cancel() {} }
      },
    },
    {
      authorize: async () => {
        entered = true
        await authorized
      },
    },
  )
  const input = {
    id: record.id,
    requestId: require('node:crypto').randomUUID(),
    revision: record.revision,
    scope: decodeResourceSelection({ opened: '/work', files: [], directories: [] }),
    language: 'en',
    options: { question: 'Run once' },
  }
  const first = service.start(input)
  await awaitState(service, record.id, () => entered)
  const duplicate = service.start(input)
  let recovered = false
  const lookup = service.getRequest(record.id, input.requestId).then((value) => {
    recovered = true
    return value
  })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(
    recovered,
    false,
    'Lookup must not report no run while the same start is authorizing',
  )
  release()
  const [a, b, c] = await Promise.all([first, duplicate, lookup])
  assert.equal(a.token, b.token)
  assert.equal(a.token, c.token)
  const final = await awaitState(service, record.id, (value) => value?.terminal)
  assert.equal(calls, 1)
  assert.equal((await service.start(input)).token, a.token)
  // Simulate losing the in-memory completed snapshot after a host restart/cache eviction.
  const reconnected = new WorkspaceRunService(dependencies)
  const restored = await reconnected.getRequest(record.id, input.requestId)
  assert.equal(restored.token, a.token)
  assert.equal(restored.terminal, true)
  assert.equal(restored.submitted, true)
  assert.equal(restored.record.revision, final.record.revision)
  assert.equal((await reconnected.start(input)).token, a.token)
  assert.equal(calls, 1, 'Reconnection must never replay a completed model/tool turn')
  assert.equal(ledger.events(a.token).filter((event) => event.type === 'started').length, 1)
  await assert.rejects(
    service.start({ ...input, options: { question: 'A different action' } }),
    /cannot be reused/,
  )
  assert.equal(await service.getRequest(record.id, require('node:crypto').randomUUID()), null)
})

test('workspace submission consumes only its captured draft, preserving the next typed message', async (t) => {
  let finish
  const { service, record, store } = fixture(t, {
    stream(_request, cb) {
      finish = () => {
        cb.onDelta('Finished')
        cb.onDone()
      }
      return {
        cancel() {
          cb.onDone()
        },
      }
    },
  })
  const original = store.getDraft(record.id)
  const submitted = store.saveDraft({
    id: record.id,
    revision: original.revision,
    text: 'First message',
  })
  const next = store.saveDraft({
    id: record.id,
    revision: submitted.revision,
    text: 'Next message while starting',
  })
  const started = await service.start({
    id: record.id,
    requestId: require('node:crypto').randomUUID(),
    revision: record.revision,
    draftRevision: submitted.revision,
    scope,
    language: 'en',
    options: { question: submitted.text },
  })
  await awaitState(service, record.id, () => !!finish)
  assert.equal(store.getDraft(record.id).text, next.text)
  assert.equal(service.list()[0].token, started.token)
  finish()
  await awaitState(service, record.id, (value) => value?.terminal)
  assert.equal(store.getDraft(record.id).text, next.text)
  assert.equal(service.list().length, 0)
  store.delete(record.id)
  store.purge(record.id)
  service.forget(record.id)
  assert.equal(service.get(record.id), null)
  assert.equal(await service.getRequest(record.id, started.requestId), null)
})

test('failed workspace setup retains the submitted draft until a user request is durably saved', async (t) => {
  const { service, record, store } = fixture(
    t,
    { stream: forbidden },
    {
      createOwner() {
        throw new Error('Injected owner setup failure')
      },
    },
  )
  const draft = store.saveDraft({
    id: record.id,
    revision: store.getDraft(record.id).revision,
    text: 'Keep my unsent request',
  })
  const input = {
    id: record.id,
    requestId: require('node:crypto').randomUUID(),
    revision: record.revision,
    draftRevision: draft.revision,
    scope,
    language: 'en',
    options: { question: draft.text },
  }
  await assert.rejects(service.start(input), /owner setup failure/)
  const recovered = await service.getRequest(record.id, input.requestId)
  assert.equal(recovered.terminal, true)
  assert.equal(recovered.submitted, false)
  assert.equal(store.getDraft(record.id).text, draft.text)
  assert.equal(store.get(record.id).messages.length, 0)
})

test('Stop and shutdown join the same native drain before releasing the workspace lease', async (t) => {
  let release,
    ready = false,
    closes = 0
  const drain = new Promise((resolve) => {
    release = resolve
  })
  const { service, record, ledger } = fixture(
    t,
    {
      stream(_request, cb) {
        ready = true
        return {
          cancel() {
            cb.onDone()
          },
        }
      },
    },
    {
      createOwner: () => ({
        api: {
          begin: async () => 'private-run',
          validateEvidence: async () => ({ evidence: [], durationMs: 0, sourceCount: 0 }),
          verifyInspections: async () => ({ ok: true }),
          cancel: async () => {},
        },
        close: async () => {
          closes++
          await drain
        },
      }),
    },
  )
  const started = await service.start({
    id: record.id,
    requestId: require('node:crypto').randomUUID(),
    revision: record.revision,
    scope,
    language: 'en',
    options: { question: 'Hold this turn' },
  })
  await awaitState(service, record.id, () => ready)
  let stopped = false,
    closed = false
  const stop = service.stop(record.id, started.token).then(() => {
    stopped = true
  })
  const quit = service.stopAll().then(() => {
    closed = true
  })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(stopped, false)
  assert.equal(closed, false)
  assert.equal(closes, 1)
  assert.equal(ledger.busy(record.id), true)
  release()
  await Promise.all([stop, quit])
  assert.equal(ledger.busy(record.id), false)
  assert.equal(closes, 1)
})

test('workspace final ledger failure remains discoverable and retry saves without replaying the turn', async (t) => {
  let calls = 0
  const { service, record, ledger } = fixture(t, {
    stream(_request, cb) {
      calls++
      queueMicrotask(() => {
        cb.onDelta('Complete result')
        cb.onDone()
      })
      return { cancel() {} }
    },
  })
  const realBegin = ledger.begin.bind(ledger)
  let diskFailure = true
  ledger.begin = (...args) => {
    const lease = realBegin(...args)
    return {
      ...lease,
      finish(status) {
        if (diskFailure) throw new Error('Injected ledger write failure')
        lease.finish(status)
      },
    }
  }
  const started = await service.start({
    id: record.id,
    requestId: require('node:crypto').randomUUID(),
    revision: record.revision,
    scope,
    language: 'en',
    options: { question: 'Finish this' },
  })
  await awaitState(service, record.id, (value) => !!value?.saveError && !value.saving)
  assert.equal(service.list()[0].status, 'save-failed')
  assert.equal(ledger.busy(record.id), true)
  await assert.rejects(
    service.start({
      id: record.id,
      requestId: require('node:crypto').randomUUID(),
      revision: record.revision,
      scope,
      language: 'en',
      options: { question: 'Overlapping turn' },
    }),
    /task in progress/,
  )
  diskFailure = false
  await service.retrySave(record.id, started.token)
  assert.equal(service.get(record.id).terminal, true)
  assert.equal(service.get(record.id).view.phase, 'completed')
  assert.equal(ledger.busy(record.id), false)
  assert.equal(service.list().length, 0)
  assert.equal(calls, 1)
})

test('workspace response save failure retains a retry action and restores the real terminal outcome', async (t) => {
  let calls = 0,
    rejectSave = true
  const { service, record, dependencies, ledger } = fixture(t, {
    stream(_request, cb) {
      calls++
      queueMicrotask(() => {
        cb.onDelta('Retained answer')
        cb.onDone()
      })
      return { cancel() {} }
    },
  })
  const realSave = dependencies.history.save
  dependencies.history.save = async (input) => {
    if (rejectSave && input.messages.some((message) => message.request?.phase === 'final'))
      throw new Error('Injected transcript write failure')
    return realSave(input)
  }
  const started = await service.start({
    id: record.id,
    requestId: require('node:crypto').randomUUID(),
    revision: record.revision,
    scope,
    language: 'en',
    options: { question: 'Retain the response' },
  })
  await awaitState(service, record.id, (value) => value?.view.phase === 'save-failed')
  assert.equal(service.get(record.id).terminal, false)
  assert.equal(service.list()[0].status, 'save-failed')
  assert.equal(ledger.busy(record.id), true)
  rejectSave = false
  await service.retrySave(record.id, started.token)
  assert.equal(service.get(record.id).terminal, true)
  assert.equal(service.get(record.id).view.phase, 'completed')
  assert.equal(ledger.busy(record.id), false)
  assert.equal(calls, 1)
})

test('Pi selected-resource adapter exposes shared read skills and denies unselected paths', async () => {
  let ownerClosed = false,
    begins = 0
  const selection = decodeResourceSelection({
    opened: '/work',
    files: ['/work/a.txt'],
    directories: [],
  })
  const signal = new AbortController().signal
  const host = createSelectedResourceTools(
    {
      createOwner: () => ({
        api: {
          begin: async () => {
            begins++
            return 'run'
          },
          cancel: async () => {},
        },
        close: async () => {
          ownerClosed = true
        },
      }),
      fileApi: { listWorkspaceFolder: forbidden, readFolderChatFile: forbidden },
      sourceStatuses: async () => [],
    },
    selection,
    signal,
  )
  try {
    const names = host.definitions.map((tool) => tool.name)
    for (const name of [
      'list_files',
      'search_contents',
      'inspect_file',
      'query_sql',
      'discover_knowledge_tools',
    ])
      assert.ok(names.includes(name), name)
    for (const name of ['prepare_data', 'propose_table_policy', 'export_sqlite', 'update_file'])
      assert.ok(!names.includes(name), name)
    assert.throws(() => combineHostTools([host, host]), /duplicate/)
    await assert.rejects(
      host.execute(
        { id: 'test', name: 'inspect_file', input: { path: '/work/other.txt' } },
        signal,
      ),
      /Select the individual file/,
    )
    const result = await host.execute({ id: 'list', name: 'list_files', input: {} }, signal)
    assert.ok(result.includes('a.txt'))
    assert.ok(!result.includes('other.txt'))
    assert.equal(begins, 0)
  } finally {
    await host.close()
  }
  assert.equal(ownerClosed, true)
})
