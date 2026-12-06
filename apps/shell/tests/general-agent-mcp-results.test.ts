import { mkdtemp, readdir, readFile, rm, writeFile, mkdir, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { McpResultStore } from '../src/main/general-agent/mcp-results'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

async function fixture(limits?: ConstructorParameters<typeof McpResultStore>[1]) {
  const directory = await mkdtemp(join(tmpdir(), 'nawa-mcp-results-'))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const store = new McpResultStore(directory, limits)
  cleanup.push(() => store.close())
  return { directory, store }
}

async function save(store: McpResultStore, text: string) {
  const result = await store.save(text)
  if (!result.stored) throw new Error(`Fixture storage failed: ${result.reason}`)
  return result.resultId
}

it('pages the full result without losing Unicode and searches literal text beyond the preview', async () => {
  const { store } = await fixture()
  const text = JSON.stringify({ text: 'あ🙂'.repeat(4000) + 'FINAL [a+b]* evidence FINAL [a+b]*' })
  const resultId = await save(store, text)
  let offset = 0
  let restored = ''
  for (;;) {
    const page = await store.read({ resultId, offset, maxChars: 257 })
    expect(page.offset).toBe(offset)
    expect(page.text.length).toBeLessThanOrEqual(257)
    expect(page.text).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/)
    restored += page.text
    if (page.nextOffset === undefined) break
    expect(page.nextOffset).toBeGreaterThan(offset)
    offset = page.nextOffset
  }
  expect(restored).toBe(text)
  const first = await store.search({ resultId, query: 'final [a+b]*', maxMatches: 1 })
  expect(first.matches).toHaveLength(1)
  expect(first.matches[0]!.offset).toBeGreaterThan(6000)
  expect(first.nextOffset).toBeDefined()
  const second = await store.search({ resultId, query: 'final [a+b]*', offset: first.nextOffset })
  expect(second.matches).toHaveLength(1)
  expect(second.nextOffset).toBeUndefined()
  expect((await store.search({ resultId, query: 'final', caseSensitive: true })).matches).toEqual(
    [],
  )
})

it('keeps handles private to one task and never accepts a filesystem path', async () => {
  const { store, directory } = await fixture()
  const next = new McpResultStore(directory)
  cleanup.push(() => next.close())
  const resultId = await save(store, 'private result')
  await expect(next.read({ resultId })).rejects.toThrow(/unavailable in this task/)
  for (const input of ['../private.json', join(directory, 'mcp-results'), {}, null])
    await expect(store.read({ resultId: input })).rejects.toThrow(/opaque resultId/)
  expect(await store.read({ resultId })).toMatchObject({ text: 'private result' })
  await store.close()
  await expect(store.read({ resultId })).rejects.toThrow(/expired/)
  expect(await readdir(join(directory, 'mcp-results'))).toEqual([])
})

it('enforces byte, aggregate and result-count quotas without claiming to retain partial data', async () => {
  const { store } = await fixture({ resultBytes: 10, taskBytes: 15, results: 2 })
  expect(await store.save('🙂🙂🙂')).toEqual({ stored: false, reason: 'result-too-large' })
  expect(await store.save('1234567890')).toMatchObject({ stored: true })
  expect(await store.save('123456')).toEqual({ stored: false, reason: 'task-quota-exceeded' })
  expect(await store.save('12345')).toMatchObject({ stored: true })
  expect(await store.save('')).toEqual({ stored: false, reason: 'task-quota-exceeded' })
})

it('rejects invalid paging and search inputs instead of broadening the operation', async () => {
  const { store } = await fixture()
  const resultId = await save(store, 'A short result')
  for (const offset of [-1, 1.5, '0', Infinity, 100])
    await expect(store.read({ resultId, offset })).rejects.toThrow()
  for (const maxChars of [0, 1, 6001, '1000'])
    await expect(store.read({ resultId, maxChars })).rejects.toThrow(/maxChars/)
  for (const query of ['', 'a'.repeat(257), {}, null])
    await expect(store.search({ resultId, query })).rejects.toThrow(/query/)
  await expect(store.search({ resultId, query: 'a', maxMatches: 13 })).rejects.toThrow(/maxMatches/)
  await expect(store.search({ resultId, query: 'a', caseSensitive: 'false' })).rejects.toThrow(
    /boolean/,
  )
})

it('cancels pending operations and removes the task cache when closed', async () => {
  const { store, directory } = await fixture()
  await expect(store.save('secret', AbortSignal.abort())).rejects.toThrow()
  const resultId = await save(store, 'retained')
  await expect(store.search({ resultId, query: 'retained' }, AbortSignal.abort())).rejects.toThrow()
  const pending = store.save('not accepted after close')
  const rejected = expect(pending).rejects.toThrow(/expired/)
  await store.close()
  await rejected
  expect(await readdir(join(directory, 'mcp-results'))).toEqual([])
})

it('detects changed result bytes before returning model-visible content', async () => {
  const { store, directory } = await fixture()
  const resultId = await save(store, 'original')
  const [task] = await readdir(join(directory, 'mcp-results'))
  const [name] = await readdir(join(directory, 'mcp-results', task!))
  const path = join(directory, 'mcp-results', task!, name!)
  expect(await readFile(path, 'utf8')).toBe('original')
  await writeFile(path, 'injected')
  await expect(store.read({ resultId })).rejects.toThrow(/changed or expired/)
})

it('prunes abandoned task caches while preserving unrelated folders and live tasks', async () => {
  const { store, directory } = await fixture()
  const resultId = await save(store, 'live')
  const root = join(directory, 'mcp-results')
  const [live] = await readdir(root)
  const expired = new Date(Date.now() - 48 * 60 * 60 * 1000)
  for (const name of ['task-Abandoned', 'unrelated']) {
    await mkdir(join(root, name))
    await writeFile(join(root, name, 'keep-or-prune'), 'content')
    await utimes(join(root, name), expired, expired)
  }
  await utimes(join(root, live!), expired, expired)
  const next = new McpResultStore(directory)
  cleanup.push(() => next.close())
  await save(next, 'next task')
  const remaining = await readdir(root)
  expect(remaining).not.toContain('task-Abandoned')
  expect(remaining).toContain('unrelated')
  expect(remaining).toContain(live)
  expect(await store.read({ resultId })).toMatchObject({ text: 'live' })
})
