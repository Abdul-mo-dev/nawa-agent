import { afterEach, expect, it } from 'vitest'
import { mkdtemp, writeFile, rename, rm, copyFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SourceCatalog } from '../src/source-catalog.js'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const remove of cleanup.splice(0).reverse()) await remove()
})
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'nawa-sources-'))
  const dbPath = join(dir, 'catalog.sqlite3')
  const catalog = new SourceCatalog(dbPath)
  cleanup.push(async () => {
    catalog.close()
    await rm(dir, { recursive: true, force: true })
  })
  return { dir, catalog, dbPath }
}
it('keeps identity across moves and distinguishes identical copies and recreated files', async () => {
  const { dir, catalog } = await fixture()
  const first = join(dir, 'first.md'),
    moved = join(dir, 'moved.md'),
    copied = join(dir, 'copy.md')
  await writeFile(first, 'revision one')
  const original = await catalog.observe(first)
  await rename(first, moved)
  catalog.move(first, moved, false)
  expect((await catalog.observe(moved)).sourceId).toBe(original.sourceId)
  await copyFile(moved, copied)
  expect((await catalog.observe(copied)).sourceId).not.toBe(original.sourceId)
  await rm(moved)
  catalog.deleted(moved)
  await writeFile(moved, 'another document')
  expect((await catalog.observe(moved)).sourceId).not.toBe(original.sourceId)
})
it('retains unavailable records and distinguishes them from confirmed deletion', async () => {
  const { dir, catalog } = await fixture()
  const path = join(dir, 'source.md')
  await writeFile(path, 'saved')
  const source = await catalog.observe(path)
  await rm(path)
  expect(await catalog.observe(path)).toMatchObject({
    sourceId: source.sourceId,
    availability: 'offline',
    contentHash: source.contentHash,
  })
  catalog.deleted(path)
  expect((await catalog.observe(path)).availability).toBe('missing-confirmed')
})
it('rebases directory descendants and journals idempotent consumer recovery', async () => {
  const { dir, catalog } = await fixture()
  const oldFolder = join(dir, 'before'),
    newFolder = join(dir, 'after')
  await mkdir(oldFolder)
  await writeFile(join(oldFolder, 'source.md'), 'saved')
  const before = await catalog.observe(join(oldFolder, 'source.md'))
  await rename(oldFolder, newFolder)
  const event = catalog.move(oldFolder, newFolder, true)
  expect(catalog.known(join(newFolder, 'source.md'))?.sourceId).toBe(before.sourceId)
  expect(catalog.operations('history')).toContainEqual(event)
  catalog.acknowledge('history', event.id)
  expect(catalog.operations('history')).toEqual([])
  expect(catalog.operations('analysis')).toContainEqual(event)
})
it('reconciles an unambiguous external move while retaining a separate identical copy', async () => {
  const { dir, catalog } = await fixture()
  const old = join(dir, 'old.md'),
    next = join(dir, 'next.md')
  await writeFile(old, 'unchanged')
  const original = await catalog.observe(old)
  await rename(old, next)
  expect(await catalog.observe(next, false)).toMatchObject({
    sourceId: original.sourceId,
    verificationBasis: 'metadata',
  })
  expect((await catalog.observe(next)).sourceId).toBe(original.sourceId)
  expect(catalog.operations('history')).toHaveLength(1)
})

it('makes pending operations recoverable through a separate database connection', async () => {
  const { dir, catalog, dbPath } = await fixture()
  const event = catalog.move(join(dir, 'before'), join(dir, 'after'), true)
  const recovered = new SourceCatalog(dbPath)
  try {
    expect(recovered.operations('restarted-consumer')).toContainEqual(event)
    recovered.acknowledge('restarted-consumer', event.id)
    expect(catalog.operations('restarted-consumer')).toEqual([])
  } finally {
    recovered.close()
  }
})
