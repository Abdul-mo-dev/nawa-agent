import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getSourceCatalog } from '@nawa/project-store'

const desktop = vi.hoisted(() => ({ directory: '', onQuit: [] as Array<() => void> }))
vi.mock('electron', () => ({
  app: {
    getPath: () => desktop.directory,
    once: (_event: string, callback: () => void) => desktop.onQuit.push(callback),
  },
  ipcMain: { handle: vi.fn() },
  BrowserWindow: {},
  dialog: {},
}))
import { registerSourceManagement } from '../src/main/source-management'

beforeEach(async () => {
  desktop.directory = await mkdtemp(join(tmpdir(), 'nawa-source-management-'))
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(async () => {
  desktop.onQuit.splice(0).forEach((callback) => callback())
  getSourceCatalog(desktop.directory).close()
  vi.useRealTimers()
  vi.restoreAllMocks()
  await rm(desktop.directory, { recursive: true, force: true })
})

it('retries editor moves in journal order without blocking readable conversation bindings', async () => {
  const catalog = getSourceCatalog(desktop.directory)
  const first = join(desktop.directory, 'first'),
    second = join(desktop.directory, 'second'),
    third = join(desktop.directory, 'third')
  const events = [catalog.move(first, second, true), catalog.move(second, third, true)]
  let broken = true
  const moved = vi.fn(() => {
    if (broken) throw new Error('Temporary project-store failure')
  })
  const history = { relocate: vi.fn(async () => {}) }
  const preparation = {
    holdRelocations: vi.fn(),
    relocate: vi.fn(async () => {}),
  }
  const manager = registerSourceManagement({
    roots: async () => [],
    isHomeSender: () => true,
    history,
    preparation,
    moved,
    changed: vi.fn(),
  } as unknown as Parameters<typeof registerSourceManagement>[0])
  await manager.ready()
  expect(moved.mock.calls).toHaveLength(1)
  expect(catalog.operations('workspace-editors')).toEqual(events)
  expect(history.relocate.mock.calls).toEqual([
    [first, second, true],
    [second, third, true],
  ])
  expect(catalog.operations('workspace-history')).toEqual([])
  broken = false
  await vi.advanceTimersByTimeAsync(30000)
  await manager.ready()
  expect(moved.mock.calls.slice(1)).toEqual([
    [first, second, true, events[0]!.token],
    [second, third, true, events[1]!.token],
  ])
  expect(catalog.operations('workspace-editors')).toEqual([])
  expect(catalog.operations('workspace-preparation')).toEqual([])
})

it('holds automatic preparation until every store has recovered a pending relocation', async () => {
  const catalog = getSourceCatalog(desktop.directory)
  const event = catalog.move(
    join(desktop.directory, 'before'),
    join(desktop.directory, 'after'),
    true,
  )
  const relocate = vi
    .fn()
    .mockRejectedValueOnce(new Error('Busy backend'))
    .mockResolvedValue(undefined)
  const preparation = { holdRelocations: vi.fn(), relocate }
  const manager = registerSourceManagement({
    roots: async () => [],
    isHomeSender: () => true,
    history: { relocate: vi.fn(async () => {}) },
    preparation,
    changed: vi.fn(),
  } as unknown as Parameters<typeof registerSourceManagement>[0])
  await manager.ready()
  await vi.advanceTimersByTimeAsync(0)
  expect(preparation.holdRelocations).toHaveBeenCalledWith([event])
  expect(catalog.operations('workspace-preparation')).toEqual([event])
  await vi.advanceTimersByTimeAsync(30000)
  expect(relocate).toHaveBeenCalledTimes(2)
  expect(catalog.operations('workspace-preparation')).toEqual([])
})
