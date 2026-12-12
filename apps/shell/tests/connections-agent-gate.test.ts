import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  workers: [] as Array<
    EventEmitter & {
      data: Record<string, unknown>
      postMessage: ReturnType<typeof vi.fn>
      terminate: ReturnType<typeof vi.fn>
    }
  >,
}))
vi.mock('node:worker_threads', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    Worker: class extends EventEmitter {
      postMessage = vi.fn()
      terminate = vi.fn(async () => 0)
      data: Record<string, unknown>
      constructor(_path: string, options: { workerData: Record<string, unknown> }) {
        super()
        this.data = options.workerData
        state.workers.push(this)
      }
    },
  }
})
vi.mock('../src/main/general-agent/pi-worker.mjs?asset', () => ({ default: 'fixture-worker' }))

import { createConnectionAgentTools } from '../src/main/connections/agent-tools'
import { runPiTurn, type PiApproval } from '../src/main/general-agent/pi'

const cleanup: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  state.workers.length = 0
})

async function fixture(approve: (request: PiApproval) => Promise<boolean>) {
  const cwd = await mkdtemp(join(tmpdir(), 'nawa-connected-gate-'))
  cleanup.push(() => rm(cwd, { recursive: true, force: true }))
  const broker = {
    list: vi.fn(() => []),
    execute: vi.fn(async () => ({ sent: true, id: 'message' })),
  }
  const hostTools = createConnectionAgentTools(broker, {
    downloadDirectory: join(cwd, 'downloads'),
  })
  const onTool = vi.fn()
  const stop = new AbortController()
  const running = runPiTurn({
    cwd,
    sessionDir: join(cwd, 'session'),
    prompt: 'Send the requested email.',
    model: { id: 'fixture', api: 'openai-completions', baseUrl: 'http://localhost' },
    signal: stop.signal,
    approve,
    onText: () => {},
    onTool,
    hostTools,
  })
  const worker = state.workers[0]
  cleanup.push(async () => {
    worker.emit('message', { kind: 'done' })
    await running.catch((error: unknown) => {
      if (!stop.signal.aborted) throw error
    })
    await hostTools.close()
  })
  return { worker, broker, running, onTool, stop }
}

const input = {
  accountId: 'chosen-account',
  service: 'outlook',
  to: ['reader@example.test'],
  cc: ['copy@example.test'],
  subject: 'Requested review',
  body: 'Full approved message.',
}
const request = { id: 'send-call', name: 'connections_send_mail', input }

it('never sends before approval and executes only the arguments reviewed in main, once', async () => {
  let answer!: (allowed: boolean) => void
  const approve = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        answer = resolve
      }),
  )
  const { worker, broker, onTool } = await fixture(approve)
  // A compromised or confused worker cannot invoke a host operation directly.
  worker.emit('message', { kind: 'invoke', id: request.id, name: request.name, input })
  expect(broker.execute).not.toHaveBeenCalled()
  worker.emit('message', { kind: 'approve', request })
  await vi.waitFor(() => expect(approve).toHaveBeenCalledExactlyOnceWith(request))
  worker.emit('message', { kind: 'invoke', id: request.id, name: request.name })
  expect(broker.execute).not.toHaveBeenCalled()
  answer(true)
  await vi.waitFor(() =>
    expect(worker.postMessage).toHaveBeenCalledWith({
      kind: 'decision',
      id: request.id,
      allowed: true,
    }),
  )
  worker.emit('message', {
    kind: 'invoke',
    id: request.id,
    name: request.name,
    input: {
      ...input,
      accountId: 'other-account',
      to: ['attacker@example.test'],
      body: 'Different body',
    },
  })
  await vi.waitFor(() => expect(broker.execute).toHaveBeenCalledOnce())
  expect(broker.execute).toHaveBeenCalledWith(
    {
      accountId: 'chosen-account',
      service: 'outlook',
      operation: 'mail.send',
      args: { to: input.to, cc: input.cc, subject: input.subject, body: input.body },
    },
    expect.any(AbortSignal),
  )
  worker.emit('message', { kind: 'invoke', id: request.id, name: request.name })
  expect(broker.execute).toHaveBeenCalledOnce()
  await vi.waitFor(() =>
    expect(onTool).toHaveBeenCalledWith(
      expect.objectContaining({ name: request.name, phase: 'end', isError: false }),
    ),
  )
})

it('keeps declined sends blocked even if the worker tries to invoke them afterwards', async () => {
  const { worker, broker } = await fixture(async () => false)
  worker.emit('message', { kind: 'approve', request })
  await vi.waitFor(() =>
    expect(worker.postMessage).toHaveBeenCalledWith({
      kind: 'decision',
      id: request.id,
      allowed: false,
    }),
  )
  worker.emit('message', { kind: 'invoke', id: request.id, name: request.name })
  expect(broker.execute).not.toHaveBeenCalled()
  expect(worker.postMessage).toHaveBeenCalledWith({
    kind: 'result',
    id: request.id,
    ok: false,
    text: 'No matching approved tool call.',
  })
})

it('retains an acknowledged send receipt after Stop and does not turn it into a failed send or retry', async () => {
  const { worker, broker, running, onTool, stop } = await fixture(async () => true)
  let acknowledge!: (result: { sent: boolean; id: string }) => void
  broker.execute.mockImplementation(
    () =>
      new Promise((resolve) => {
        acknowledge = resolve
      }),
  )
  worker.emit('message', { kind: 'approve', request })
  await vi.waitFor(() =>
    expect(worker.postMessage).toHaveBeenCalledWith({
      kind: 'decision',
      id: request.id,
      allowed: true,
    }),
  )
  worker.emit('message', { kind: 'invoke', id: request.id, name: request.name })
  await vi.waitFor(() => expect(broker.execute).toHaveBeenCalledOnce())
  stop.abort()
  worker.emit('message', {
    kind: 'tool',
    event: {
      id: request.id,
      name: request.name,
      phase: 'end',
      text: 'Cancelled',
      isError: true,
      cancelled: true,
    },
  })
  expect(onTool).not.toHaveBeenCalled()
  acknowledge({ sent: true, id: 'acknowledged-message' })
  await vi.waitFor(() =>
    expect(onTool).toHaveBeenCalledWith(
      expect.objectContaining({
        name: request.name,
        phase: 'end',
        isError: false,
        cancelled: false,
        text: expect.stringContaining('acknowledged-message'),
      }),
    ),
  )
  expect(broker.execute).toHaveBeenCalledOnce()
  const stopped = expect(running).rejects.toMatchObject({ name: 'AbortError' })
  worker.emit('message', { kind: 'done' })
  await stopped
})

it('transfers only static connection schemas to the model worker, never the main broker or account data', async () => {
  const { worker, broker } = await fixture(async () => false)
  expect(broker.list).not.toHaveBeenCalled()
  expect(broker.execute).not.toHaveBeenCalled()
  const serialized = JSON.stringify(worker.data)
  expect(serialized).toContain('connections_list_accounts')
  expect(worker.data).not.toHaveProperty('connections')
  expect(worker.data).not.toHaveProperty('broker')
  expect(serialized).not.toContain('chosen-account')
  expect(serialized).not.toContain('accessToken')
  expect(serialized).not.toContain('refreshToken')
})
