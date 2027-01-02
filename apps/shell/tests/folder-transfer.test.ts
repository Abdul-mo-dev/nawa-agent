import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { trashBatch } from '../src/main/folder-tree'
import {
  copyWorkspacePaths,
  publishFile,
  transferVerified,
} from '../src/main/directory-actions/file-safety'

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return { ...fs, unlink: vi.fn(fs.unlink) }
})

let root: string, source: string, target: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nawa-transfer-'))
  source = join(root, 'source')
  target = join(root, 'target')
  await mkdir(source)
  await writeFile(join(source, 'first.txt'), 'original')
})
afterEach(async () => {
  vi.mocked(unlink).mockReset()
  await rm(root, { recursive: true, force: true })
})

it('reports exactly the failed subset and never removes a parked folder when trash fails', async () => {
  const file = join(root, 'locked.txt')
  await writeFile(file, 'previous version')
  const trash = vi.fn(async (path: string) => {
    if (path !== target) throw new Error('locked')
  })
  const receipt = await trashBatch([target, file, source, file], trash)
  expect(receipt.removed).toEqual([target])
  expect(receipt.failed.map((item) => item.path)).toEqual([file, source])
  expect(await readFile(file, 'utf8')).toBe('previous version')
  expect(await readFile(join(source, 'first.txt'), 'utf8')).toBe('original')
  expect(trash).toHaveBeenCalledTimes(3)
})

it('verifies a nested transfer and cleans up the owned staging folder', async () => {
  await mkdir(join(source, 'nested'))
  await writeFile(join(source, 'nested', 'second.txt'), 'second')
  await transferVerified(source, target, true)
  expect(await readdir(root)).toEqual(['target'])
  expect(await readFile(join(target, 'nested', 'second.txt'), 'utf8')).toBe('second')
})

it('preserves a concurrent destination when a staged transfer fails', async () => {
  await expect(
    transferVerified(source, target, true, async (path) => {
      if (path === source) return
      await mkdir(target)
      await writeFile(join(target, 'unrelated'), 'keep')
      throw new Error('disk full')
    }),
  ).rejects.toThrow('disk full')
  expect(await readFile(join(target, 'unrelated'), 'utf8')).toBe('keep')
  expect(await readFile(join(source, 'first.txt'), 'utf8')).toBe('original')
  expect((await readdir(root)).sort()).toEqual(['source', 'target'])
})

it('returns a partial receipt on cancellation after publication', async () => {
  const warning = await transferVerified(source, target, true, undefined, () => existsSync(target))
  expect(warning).toMatch(/Source removal incomplete/)
  for (const dir of [target, source])
    expect(await readFile(join(dir, 'first.txt'), 'utf8')).toBe('original')
})

it('keeps children created after inventory and reports the incomplete removal', async () => {
  const warning = await transferVerified(source, target, true, async (path) => {
    if (path !== source) await writeFile(join(source, 'late.txt'), 'late')
  })
  expect(warning).toMatch(/Source removal incomplete/)
  expect(await readFile(join(source, 'late.txt'), 'utf8')).toBe('late')
  expect(await readFile(join(target, 'first.txt'), 'utf8')).toBe('original')
})

it('clipboard copies keep both names and leave no staged links', async () => {
  const first = join(source, 'first.txt')
  const result = await copyWorkspacePaths([root], [first], source)
  expect(result.failed).toEqual([])
  expect(await readFile(join(source, 'first - Copy.txt'), 'utf8')).toBe('original')
  expect(await readdir(root)).toEqual(['source'])
})

it('does not reject publication if temporary link cleanup needs a retry', async () => {
  vi.mocked(unlink).mockRejectedValueOnce(new Error('temporary lock'))
  await publishFile(join(source, 'first.txt'), target, false, async () => {})
  expect(await readFile(target, 'utf8')).toBe('original')
  expect((await readdir(root)).sort()).toEqual(['source', 'target'])
})
