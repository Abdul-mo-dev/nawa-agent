import { afterEach, expect, it } from 'vitest'
import { mkdtemp, writeFile, rename, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { statSync } from 'node:fs'
import { scanFiles } from '../src/main/file-index/scan'
import { AnalyticsEngine } from '../src/main/analytics/engine'
import {
  DEFAULT_ANALYTICS_SETTINGS,
  type AnalyticsEnvelope,
  type AnalyticsResult,
} from '../src/shared/analytics-api'
import { readKnowledgeFilePage } from '../src/main/knowledge-base'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const remove of cleanup.splice(0).reverse()) await remove()
})
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'nawa-consistency-'))
  cleanup.push(() => rm(dir, { recursive: true, force: true }))
  return dir
}
it('marks an inaccessible scan incomplete instead of claiming a complete empty tree', async () => {
  const dir = await fixture()
  expect(scanFiles(join(dir, 'unavailable'))).toMatchObject({ files: [], truncated: true })
})
it('detects changed bytes even when modification time and size are preserved', async () => {
  const dir = await fixture(),
    path = join(dir, 'source.md')
  await writeFile(path, 'first version')
  const first = scanFiles(dir).files[0]!,
    stamp = statSync(path)
  const oldText = await readKnowledgeFilePage(path, 0)
  await writeFile(path, 'other version')
  await utimes(path, stamp.atime, stamp.mtime)
  const second = scanFiles(dir).files[0]!
  expect(first.sizeBytes).toBe(second.sizeBytes)
  expect(first.sourceHash).not.toBe(second.sourceHash)
  const current = await readKnowledgeFilePage(path, 0)
  expect(current.text).toContain('other version')
  expect(current.sourceHash).not.toBe(oldText.sourceHash)
})
it('preserves dataset identity after rename and historical receipts after current tables are cleared', async () => {
  const dir = await fixture(),
    path = join(dir, 'source.csv'),
    next = join(dir, 'renamed.csv')
  await writeFile(path, 'id,amount\nA,0.1\nB,0.2\n')
  const engine = new AnalyticsEngine(
    join(dir, 'analytics.sqlite3'),
    [dir],
    { ...DEFAULT_ANALYTICS_SETTINGS, allowAgentPreparation: true, allowAgentApproval: true },
    () => {},
  )
  cleanup.push(async () => engine.close())
  await engine.execute({ action: 'prepare', paths: [path], backgroundRefresh: true })
  const before = engine.store.datasets([path])[0]!.data
  const result = (
    (await engine.execute({
      action: 'query',
      paths: [path],
      payload: { datasetIds: [before.id], metrics: [{ as: 'total', column: 'c1', op: 'sum' }] },
    })) as AnalyticsEnvelope
  ).value as AnalyticsResult
  await rename(path, next)
  await engine.execute({
    action: 'relocate',
    relocation: { oldPath: path, newPath: next, directory: false },
  })
  expect(engine.store.datasets([next])[0]!.data).toMatchObject({
    id: before.id,
    generation: before.generation,
    path: next,
  })
  await writeFile(next, 'id,amount\nA,0.3\nB,0.4\n')
  await engine.execute({ action: 'prepare', paths: [next], backgroundRefresh: true })
  expect(engine.store.datasets([next])[0]!.data.id).toBe(before.id)
  engine.store.clear([next])
  expect(engine.store.receipts([path])[0]).toMatchObject({
    id: result.id,
    historical: true,
    rows: [{ total: '0.3' }],
  })
})

it('rejects an identical replacement source and does not inherit its previous analytical meaning', async () => {
  const dir = await fixture(),
    path = join(dir, 'source.csv')
  await writeFile(path, 'id,amount\nA,0.1\nB,0.2\n')
  const engine = new AnalyticsEngine(
    join(dir, 'analytics.sqlite3'),
    [dir],
    { ...DEFAULT_ANALYTICS_SETTINGS, allowAgentPreparation: true, allowAgentApproval: true },
    () => {},
  )
  cleanup.push(async () => engine.close())
  await engine.execute({
    action: 'prepare',
    paths: [path],
    sourceIds: { [path]: 'original-source' },
    backgroundRefresh: true,
  })
  const record = engine.store.datasets([path])[0]!
  record.data.policy.grain = 'One original business contract'
  engine.store.putDataset(record)
  await expect(
    engine.execute({
      action: 'query',
      paths: [path],
      sourceIds: { [path]: 'replacement-source' },
      payload: {
        datasetIds: [record.data.id],
        metrics: [{ as: 'total', column: 'c1', op: 'sum' }],
      },
    }),
  ).rejects.toThrow('replaced')
  await engine.execute({
    action: 'prepare',
    paths: [path],
    sourceIds: { [path]: 'replacement-source' },
    backgroundRefresh: true,
  })
  const replaced = engine.store.datasets([path])[0]!.data
  expect(replaced.id).not.toBe(record.data.id)
  expect(replaced.policy.grain).not.toBe('One original business contract')
})

it('recovers compatible reviewed policy after an absent source is relocated and rebuilt', async () => {
  const dir = await fixture(),
    path = join(dir, 'before.csv'),
    next = join(dir, 'after.csv')
  await writeFile(path, 'id,amount\nA,0.1\nB,0.2\n')
  const engine = new AnalyticsEngine(
    join(dir, 'analytics.sqlite3'),
    [dir],
    { ...DEFAULT_ANALYTICS_SETTINGS, allowAgentPreparation: true, allowAgentApproval: true },
    () => {},
  )
  cleanup.push(async () => engine.close())
  await engine.execute({
    action: 'prepare',
    paths: [path],
    sourceIds: { [path]: 'same-source' },
    backgroundRefresh: true,
  })
  const original = engine.store.datasets([path])[0]!
  original.data.policy.grain = 'One verified transaction'
  engine.store.putDataset(original)
  engine.store.clear([path])
  await rename(path, next)
  await engine.execute({
    action: 'relocate',
    relocation: { oldPath: path, newPath: next, directory: false },
  })
  await engine.execute({
    action: 'prepare',
    paths: [next],
    sourceIds: { [next]: 'same-source' },
    backgroundRefresh: true,
  })
  expect(engine.store.datasets([next])[0]!.data).toMatchObject({
    id: original.data.id,
    policy: { grain: 'One verified transaction' },
  })
})
