import { expect, it, vi } from 'vitest'
import type { DirectoryActivity } from '../src/shared/directory-activity'
import {
  activitySteps,
  diagnosticText,
  finishActivity,
  finishActivityStep,
  startActivityStep,
  TextFrameBuffer,
} from '../src/application/directory-actions/activity'

const trace = (): DirectoryActivity => ({
  id: 'run',
  model: 'model',
  selectedFiles: 2,
  startedAt: 1,
  status: 'running',
  steps: [],
  omitted: 0,
})
it('retains skipped preparation in diagnostics and keeps failures in the visible timeline', () => {
  let value = trace()
  for (const status of ['skipped', 'failed', 'completed'] as const)
    value = startActivityStep(value, {
      id: status,
      tool: 'prepare',
      kind: 'preparation',
      status,
      startedAt: 1,
      summary: status,
      targets: [],
    })
  value = startActivityStep(value, {
    id: 'read',
    tool: 'read',
    kind: 'tool',
    status: 'completed',
    startedAt: 1,
    summary: 'read',
    targets: [],
  })
  expect(activitySteps(value).visible.map((step) => step.status)).toEqual(['failed', 'completed'])
  expect(activitySteps(value).skipped.map((step) => step.status)).toEqual(['skipped'])
  expect(activitySteps(value).diagnostic.map((step) => step.id)).toEqual(['completed'])
  expect(value.steps).toHaveLength(4)
})
it('keeps a bounded timeline and records failed, completed and interrupted steps', () => {
  let value = trace()
  for (let i = 0; i < 110; i++)
    value = startActivityStep(value, {
      id: `tool-${i}`,
      tool: 'read',
      kind: 'tool',
      status: 'running',
      startedAt: 1,
      summary: 'Read',
      targets: [],
    })
  value = finishActivityStep(value, 'tool-108', 'failed', 'Source changed', 'Refresh the source')
  value = finishActivityStep(value, 'tool-109', 'completed', 'Done')
  value = finishActivity(value, 'cancelled')
  expect(value.omitted).toBe(10)
  expect(value.steps).toHaveLength(100)
  expect(value.steps.at(-2)).toMatchObject({ status: 'failed', output: 'Refresh the source' })
  expect(value.steps.at(-1)?.status).toBe('completed')
  expect(value.steps[0].status).toBe('cancelled')
})
it('redacts credential fields, bearer tokens, URL credentials and embedded binary data before truncation', () => {
  const result = diagnosticText({
    nested: { apiKey: 'dont-store-me', password: 'private-password' },
    headers: { Authorization: 'secret-header' },
    content: JSON.stringify({ apiKey: 'nested-json-secret', rows: [99] }),
    error: 'Bearer my-token at https://user:pass@example.com/?api_key=my-key',
    image: 'data:image/png;base64,abcdeFGH123==',
  })
  for (const secret of [
    'dont-store-me',
    'private-password',
    'secret-header',
    'nested-json-secret',
    'my-token',
    'user:pass',
    'my-key',
    'abcdeFGH123',
  ])
    expect(result).not.toContain(secret)
  expect(diagnosticText('x'.repeat(5000))).toHaveLength(2420)
})
it('batches streamed text and flushes exactly once at a turn boundary', () => {
  const publish = vi.fn(),
    schedule = vi.fn(() => 1),
    unschedule = vi.fn()
  const buffer = new TextFrameBuffer(publish, schedule, unschedule)
  buffer.push('a')
  buffer.push('ab')
  buffer.push('abc')
  expect(schedule).toHaveBeenCalledOnce()
  expect(publish).not.toHaveBeenCalled()
  buffer.flush()
  buffer.flush()
  expect(publish).toHaveBeenCalledExactlyOnceWith('abc')
  buffer.push('late')
  buffer.discard()
  buffer.flush()
  expect(publish).toHaveBeenCalledOnce()
})
