import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  on: vi.fn(),
  post: vi.fn(),
  readdir: vi.fn(),
  remove: vi.fn(),
  list: vi.fn(),
}))
vi.mock('node:worker_threads', () => ({
  parentPort: { on: mock.on, postMessage: mock.post },
  workerData: { databasePath: 'test.sqlite' },
}))
vi.mock('node:fs/promises', () => ({ mkdir: vi.fn(), readdir: mock.readdir }))
vi.mock('../src/main/directory-file-index/store', () => ({
  FileIndexStore: class {
    listAll = mock.list
    remove = mock.remove
  },
}))
vi.mock('../src/main/directory-file-index/extract', () => ({ extractText: vi.fn() }))
vi.mock('../src/main/directory-actions/file-safety', () => ({
  authorizePath: vi.fn(),
  within: () => true,
}))

it('retains unseen rows after 50 warnings and a truncated walk, then prunes on a complete walk', async () => {
  await import('../src/main/directory-file-index/worker')
  const run = mock.on.mock.calls.find(([event]) => event === 'message')![1]
  const folder = tmpdir(),
    old = join(folder, 'known.md')
  mock.list.mockReturnValue(new Map([[old, {}]]))
  const links = Array.from({ length: 50 }, (_, i) => ({
    name: 'link' + i,
    isSymbolicLink: () => true,
  }))
  const child = { name: 'next', isSymbolicLink: () => false, isDirectory: () => true }
  mock.readdir.mockResolvedValueOnce([...links, child]).mockResolvedValue([child])
  const job = { id: 'scan', roots: [folder], folder, action: 'index' }
  run(job)
  await vi.waitFor(() =>
    expect(mock.post).toHaveBeenCalledWith({
      id: 'scan',
      result: expect.objectContaining({ message: expect.stringContaining('Incomplete scan') }),
    }),
  )
  expect(mock.remove).not.toHaveBeenCalledWith([old])
  mock.readdir.mockResolvedValue([])
  run(job)
  await vi.waitFor(() => expect(mock.remove).toHaveBeenCalledWith([old]))
})
