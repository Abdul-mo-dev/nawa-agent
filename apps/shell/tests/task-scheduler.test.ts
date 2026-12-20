import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GeneralAgentStore } from '../src/main/general-agent/store'
import { nextOccurrence, type ScheduleInput } from '../src/shared/task-scheduler'

let directory: string, store: GeneralAgentStore, input: ScheduleInput
const time = (date: string) => new Date(date + 'T09:00').getTime()
const idle = () => false
const start = async () => store.start(input.chatId, input.prompt, '')
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'nawa-schedule-'))
  store = new GeneralAgentStore(directory)
  input = {
    title: 'Review',
    prompt: 'Review changes',
    chatId: store.create(),
    frequency: 'daily',
    start: '2030-01-01T09:00',
  }
})
afterEach(() => {
  store.close()
  rmSync(directory, { recursive: true, force: true })
})

it('validates IPC inputs and keeps weekly repeats on the chosen weekday', () => {
  const schedule = store.scheduler
  expect(() => schedule.save({ ...input, prompt: '  ' })).toThrow()
  expect(() => schedule.save({ ...input, frequency: 'minute' })).toThrow()
  expect(() => schedule.save({ ...input, start: '2030-02-30T12:00' })).toThrow()
  expect(() => schedule.save({ ...input, frequency: 'once' }, time('2030-02-01'))).toThrow()
  expect(nextOccurrence({ ...input, frequency: 'weekly' }, time('2030-01-21'))).toBe(
    time('2030-01-22'),
  )
  expect(nextOccurrence({ ...input, frequency: 'weekly' }, time('2030-01-22'))).toBe(
    time('2030-01-29'),
  )
})

it('coalesces overdue runs after reopening, defers busy chats and reads real turn status', async () => {
  store.scheduler.save(input, time('2029-12-31'))
  store.close()
  store = new GeneralAgentStore(directory)
  const scheduler = store.scheduler
  const launch = vi.fn(start)
  const now = time('2030-01-05')
  await scheduler.tick(() => true, launch, now)
  expect(launch).not.toHaveBeenCalled()
  await Promise.all([scheduler.tick(idle, launch, now), scheduler.tick(idle, launch, now)])
  expect(launch).toHaveBeenCalledOnce()
  expect(scheduler.list()[0]).toMatchObject({
    enabled: true,
    nextRun: time('2030-01-06'),
    runs: [{ status: 'running' }],
  })
  store.finish(input.chatId, '', 'completed')
  expect(scheduler.list()[0].runs[0].status).toBe('completed')
})

it('runs a one-time task just once and retains its result after restart', async () => {
  const id = store.scheduler.save({ ...input, frequency: 'once' }, time('2029-12-31'))
  const launch = vi.fn(start)
  await store.scheduler.run(id, launch, time('2029-12-31'))
  store.finish(input.chatId, '', 'cancelled')
  store.close()
  store = new GeneralAgentStore(directory)
  await store.scheduler.tick(idle, launch, time('2030-01-05'))
  expect(launch).toHaveBeenCalledOnce()
  expect(store.scheduler.list()[0]).toMatchObject({
    enabled: false,
    nextRun: null,
    runs: [{ status: 'cancelled' }],
  })
  store.scheduler.remove(id)
  expect(store.scheduler.list()).toEqual([])
})

it('keeps paused tasks idle through editing and excludes archived, trashed and purged chats', async () => {
  const scheduler = store.scheduler
  const id = scheduler.save(input, time('2029-12-31'))
  scheduler.enable(id, false)
  scheduler.save({ ...input, id, title: 'Renamed' }, time('2030-01-02'))
  const launch = vi.fn(start)
  await scheduler.tick(idle, launch, time('2030-01-05'))
  expect(launch).not.toHaveBeenCalled()
  scheduler.enable(id, true, time('2030-01-05'))
  expect(scheduler.list()[0]).toMatchObject({
    enabled: true,
    title: 'Renamed',
    nextRun: time('2030-01-06'),
  })
  store.archive(input.chatId, true)
  expect(scheduler.list()[0]).toMatchObject({ enabled: false, unavailable: true })
  expect(() => scheduler.enable(id, true)).toThrow()
  store.archive(input.chatId, false)
  scheduler.enable(id, true, time('2030-01-05'))
  store.delete(input.chatId)
  expect(scheduler.list()[0].enabled).toBe(false)
  store.purge(input.chatId)
  expect(scheduler.list()).toEqual([])
})

it('stops dispatch after a folder is replaced or a schedule is removed during preparation', async () => {
  const scheduler = store.scheduler
  const id = scheduler.save(input, time('2029-12-31'))
  const cwd = store.summary(input.chatId).cwd
  renameSync(cwd, cwd + '-previous')
  mkdirSync(cwd)
  const launch = vi.fn(start)
  await scheduler.tick(idle, launch, time('2030-01-01'))
  expect(launch).not.toHaveBeenCalled()
  expect(scheduler.list()[0]).toMatchObject({
    enabled: false,
    runs: [{ status: 'failed', error: expect.stringContaining('folder') }],
  })
  scheduler.save({ ...input, id }, time('2030-01-01'))
  scheduler.enable(id, true, time('2030-01-01'))
  await scheduler.tick(
    idle,
    async (_, check) => {
      scheduler.remove(id)
      check()
      return launch()
    },
    time('2030-01-02'),
  )
  expect(launch).not.toHaveBeenCalled()
  expect(scheduler.list()).toEqual([])
})
