// Run after building the shell. All sources and databases are temporary fixtures.
const { Worker } = require('node:worker_threads')
const fs = require('node:fs/promises')
const { join, dirname, basename, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')

async function cleanupTemporary(temporary) {
  if (
    resolve(dirname(temporary)) !== resolve(tmpdir()) ||
    !basename(temporary).startsWith('nawa-source-runtime-')
  )
    throw new Error('Unsafe temporary cleanup target')
  await fs.rm(temporary, { recursive: true, force: true })
}

async function main() {
  const output = resolve(__dirname, '../apps/shell/out/main')
  let workerSource
  let workerName
  for (const name of await fs.readdir(output)) {
    if (!name.startsWith('worker-') || !name.endsWith('.js')) continue
    const source = await fs.readFile(join(output, name), 'utf8')
    if (source.includes('analytics_receipts')) {
      workerSource = source
      workerName = name
      break
    }
  }
  assert.ok(workerSource, 'The built analytics worker must exist')
  const temporary = await fs.mkdtemp(join(tmpdir(), 'nawa-source-runtime-'))
  const documents = join(temporary, 'documents')
  const state = join(temporary, 'state')
  await fs.mkdir(documents)
  const databasePath = join(state, 'analytics', 'data-v1.sqlite3')
  const source = join(documents, 'source.csv'),
    renamed = join(documents, 'renamed.csv')
  const settings = {
    allowAgentPreparation: true,
    allowAgentApproval: true,
    maxFileMiB: 2048,
    maxRows: 2000000,
    maxColumns: 512,
    queryTimeoutSeconds: 45,
    maxGroups: 20000,
    resultRows: 100,
    retainedResults: 500,
  }
  async function execute(job) {
    return new Promise((accept, reject) => {
      const worker = new Worker(workerSource, {
        eval: true,
        workerData: {
          databasePath,
          roots: [documents],
          settings,
          job: { ...job, sourceCatalogDirectory: state },
          cancel: new SharedArrayBuffer(4),
          deadline: Date.now() + 30000,
          storeOptions: { initialize: true, readOnly: false },
        },
      })
      let result,
        error,
        delivered = false
      worker.on('message', (message) => {
        if (Object.hasOwn(message, 'result')) {
          result = message.result
          delivered = true
        }
        if (message.error) error = new Error(message.error)
      })
      worker.once('error', reject)
      worker.once('exit', (code) =>
        error
          ? reject(error)
          : code || !delivered
            ? reject(new Error(`Worker exited ${code} without a result`))
            : accept(result),
      )
    })
  }
  try {
    await fs.writeFile(source, 'id,amount\nA,0.1\nB,0.2\n')
    const preparation = await execute({
      action: 'prepare',
      paths: [source],
      backgroundRefresh: true,
    })
    assert.equal(preparation.value.preparation.failedFiles, 0)
    const before = (await execute({ action: 'catalog', folder: documents })).datasets[0]
    assert.ok(before.profile.sourceId)
    const query = {
      action: 'query',
      paths: [source],
      payload: { datasetIds: [before.id], metrics: [{ op: 'sum', column: 'c1', as: 'total' }] },
    }
    const answer = await execute(query)
    assert.equal(answer.value.rows[0].total, '0.3')
    await fs.rename(source, renamed)
    await execute({
      action: 'relocate',
      relocation: { oldPath: source, newPath: renamed, directory: false },
    })
    const after = (await execute({ action: 'catalog', folder: documents })).datasets[0]
    assert.equal(after.id, before.id)
    assert.equal(after.generation, before.generation)
    const moved = await execute({ ...query, paths: [renamed] })
    assert.equal(moved.value.rows[0].total, '0.3')
    await fs.writeFile(renamed, 'id,amount\nA,0.3\nB,0.4\n')
    await assert.rejects(execute({ ...query, paths: [renamed] }), /changed/)
    await execute({ action: 'clear', folder: documents })
    const receipts = await execute({ action: 'receipts', payload: { paths: [source, renamed] } })
    assert.ok(receipts.some((receipt) => receipt.id === answer.value.id && receipt.historical))
    console.log(
      JSON.stringify(
        {
          worker: workerName,
          verified: [
            'bundled source catalog',
            'exact decimal query',
            'rename keeps dataset identity and generation',
            'changed source query rejected',
            'historical receipt survives current-table cleanup',
          ],
          passed: true,
        },
        null,
        2,
      ),
    )
  } finally {
    await cleanupTemporary(temporary)
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
