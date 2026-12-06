import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'

const fixture = vi.hoisted(() => ({
  workers: [] as Array<
    EventEmitter & { postMessage: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn> }
  >,
}))
vi.mock('node:worker_threads', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    Worker: class extends EventEmitter {
      postMessage = vi.fn()
      terminate = vi.fn(async () => 0)
      constructor() {
        super()
        fixture.workers.push(this)
      }
    },
  }
})
vi.mock('../src/main/general-agent/pi-worker.mjs?asset', () => ({ default: 'fixture-worker' }))

import { runPiTurn } from '../src/main/general-agent/pi'
import { nativeAgentTools } from '../src/main/tools/native-agent-tools'
import { GeneralAgentService } from '../src/main/general-agent/service'
import { GeneralAgentStore } from '../src/main/general-agent/store'
import { RunCoordinator } from '../src/main/agents/run-coordinator'
import {
  createSelectedResourceTools,
  type ScopedHostTools,
} from '../src/main/agents/selected-resource-tools'
import type { DirectoryActionsApi } from '../src/shared/directory-actions-api'
import type { DirectoryRead } from '../src/shared/directory-evidence'

const cleanup: Array<() => void | Promise<unknown>> = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
  fixture.workers.length = 0
})

it.each(['worker failure', 'user stop', 'application quit'])(
  'drains a dispatched native mutation after %s and retains its actual receipt',
  async (reason) => {
    const directory = mkdtempSync(join(tmpdir(), 'nawa-native-lifecycle-'))
    cleanup.push(() => rmSync(directory, { force: true, recursive: true }))
    const store = new GeneralAgentStore(join(directory, 'agent'))
    const ledger = new RunCoordinator(join(directory, 'ledger.sqlite3'))
    cleanup.push(() => {
      ledger.close()
      store.close()
    })
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const output = join(directory, 'created.docx')
    const handler = vi.fn(async () => {
      await held
      writeFileSync(output, 'native document')
      return { path: output }
    })
    const native = nativeAgentTools([
      {
        name: 'create_docx',
        description: 'Native fixture',
        inputSchema: { path: z.string() },
        handler,
      },
    ])
    let hostSignal: AbortSignal | undefined
    const agent = new GeneralAgentService(
      store,
      (turn) =>
        runPiTurn({
          ...turn,
          hostTools: {
            definitions: native.definitions,
            execute: (request, signal) => {
              hostSignal = signal
              return native.execute(request, signal)
            },
          },
        }),
      () => ({ id: 'fixture', api: 'openai-completions', baseUrl: 'http://localhost' }),
      () => {},
      ledger,
    )
    cleanup.push(async () => {
      release()
      await agent.stopAll()
    })
    const id = agent.create().id
    agent.send(id, 'Create the document', 'fixture')
    const worker = fixture.workers[0]
    worker.emit('message', {
      kind: 'approve',
      request: { id: 'call', name: 'create_docx', input: { path: output } },
    })
    await vi.waitFor(() => expect(agent.get(id).approvals).toHaveLength(1))
    agent.decide(id, agent.get(id).approvals[0].id, true)
    await vi.waitFor(() =>
      expect(worker.postMessage).toHaveBeenCalledWith({
        kind: 'decision',
        id: 'call',
        allowed: true,
      }),
    )
    worker.emit('message', { kind: 'invoke', id: 'call', name: 'create_docx' })
    expect(handler).toHaveBeenCalledOnce()
    let quitting: Promise<PromiseSettledResult<void | undefined>[]> | undefined
    let quitSettled = false
    if (reason === 'worker failure') worker.emit('error', new Error('Worker crashed'))
    else {
      if (reason === 'application quit') {
        quitting = agent.stopAll()
        void quitting?.then(() => {
          quitSettled = true
        })
      } else agent.stop(id)
      worker.emit('message', { kind: 'error', message: 'Stopped' })
    }
    // Pi can publish cancellation while the native editor RPC is still completing.
    worker.emit('message', {
      kind: 'tool',
      event: {
        id: 'call',
        name: 'create_docx',
        phase: 'end',
        text: 'Aborted',
        isError: true,
        cancelled: true,
      },
    })
    await vi.waitFor(() => expect(hostSignal?.aborted).toBe(true))
    expect(agent.get(id).running).toBe(true)
    expect(ledger.busy(id)).toBe(true)
    expect(quitSettled).toBe(false)
    expect(() => agent.send(id, 'Another task', 'fixture')).toThrow('turn')
    expect(agent.get(id).entries.find((entry) => entry.role === 'tool')?.activity?.status).toBe(
      'running',
    )
    release()
    await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
    await quitting
    if (reason === 'application quit') expect(quitSettled).toBe(true)
    expect(ledger.busy(id)).toBe(false)
    expect(readFileSync(output, 'utf8')).toBe('native document')
    const receipts = agent.get(id).entries.filter((entry) => entry.role === 'tool')
    expect(receipts).toHaveLength(1)
    expect(receipts[0].activity).toMatchObject({ status: 'completed', decision: 'approved' })
    expect(store.getToolDetails(id, receipts[0].id).output).toContain(
      output.replaceAll('\\', '\\\\'),
    )
  },
)

it('cancels selected-resource work on worker failure and joins the private owner drain', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'nawa-resource-lifecycle-'))
  cleanup.push(() => rmSync(directory, { force: true, recursive: true }))
  const store = new GeneralAgentStore(join(directory, 'agent'))
  const ledger = new RunCoordinator(join(directory, 'ledger.sqlite3'))
  cleanup.push(() => {
    ledger.close()
    store.close()
  })
  let rejectRead!: (error: Error) => void
  const reading = new Promise<DirectoryRead>((_resolve, reject) => {
    rejectRead = reject
  })
  void reading.catch(() => undefined)
  let releaseOwner!: () => void
  const draining = new Promise<void>((resolve) => {
    releaseOwner = resolve
  })
  const readFile = vi.fn(() => reading)
  const cancel = vi.fn(async () => {})
  const owner = {
    api: {
      begin: vi.fn(async () => 'selected-run'),
      readFile,
      cancel,
    } as unknown as DirectoryActionsApi,
    close: vi.fn(async () => {
      rejectRead(new Error('Selected resource operation cancelled'))
      // Teardown still owns native resources after the read has been interrupted.
      await draining
    }),
  }
  let outerSignal!: AbortSignal
  let scoped!: ScopedHostTools
  const selectedFile = join(directory, 'selected.txt')
  const agent = new GeneralAgentService(
    store,
    async (turn) => {
      outerSignal = turn.signal
      scoped = createSelectedResourceTools(
        {
          createOwner: () => owner,
          fileApi: {
            listWorkspaceFolder: vi.fn(),
            readFolderChatFile: vi.fn(),
          },
          sourceStatuses: vi.fn(),
        },
        { opened: directory, files: [selectedFile], directories: [] },
        turn.signal,
      )
      try {
        await runPiTurn({ ...turn, hostTools: scoped })
      } finally {
        await scoped.close()
      }
    },
    () => ({ id: 'fixture', api: 'openai-completions', baseUrl: 'http://localhost' }),
    () => {},
    ledger,
  )
  cleanup.push(async () => {
    rejectRead(new Error('Test cleanup'))
    releaseOwner()
    await agent.stopAll()
  })
  const id = agent.create().id
  agent.send(id, 'Read the selected file', 'fixture')
  const worker = fixture.workers[0]
  worker.emit('message', {
    kind: 'approve',
    request: { id: 'selected-call', name: 'read_file', input: { path: selectedFile } },
  })
  await vi.waitFor(() => expect(agent.get(id).approvals).toHaveLength(1))
  agent.decide(id, agent.get(id).approvals[0].id, true)
  await vi.waitFor(() =>
    expect(worker.postMessage).toHaveBeenCalledWith({
      kind: 'decision',
      id: 'selected-call',
      allowed: true,
    }),
  )
  worker.emit('message', { kind: 'invoke', id: 'selected-call', name: 'read_file' })
  await vi.waitFor(() => expect(readFile).toHaveBeenCalledOnce())
  worker.emit('error', new Error('Worker crashed during selected-resource read'))
  await vi.waitFor(() => expect(owner.close).toHaveBeenCalledOnce())
  expect(outerSignal.aborted).toBe(false)
  expect(cancel).toHaveBeenCalledWith('selected-run')
  let anotherCloseSettled = false
  const anotherClose = scoped.close().then(() => {
    anotherCloseSettled = true
  })
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(anotherCloseSettled).toBe(false)
  expect(agent.get(id).running).toBe(true)
  expect(ledger.busy(id)).toBe(true)
  expect(() => agent.send(id, 'Another task', 'fixture')).toThrow('turn')
  releaseOwner()
  await anotherClose
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(ledger.busy(id)).toBe(false)
  expect(owner.close).toHaveBeenCalledOnce()
  const receipts = agent.get(id).entries.filter((entry) => entry.role === 'tool')
  expect(receipts).toHaveLength(1)
  expect(receipts[0].activity).toMatchObject({ status: 'cancelled', decision: 'approved' })
  expect(store.getToolDetails(id, receipts[0].id).output).toContain('Stopped.')
})

it('does not execute an approved host invocation twice', async () => {
  const execute = vi.fn(async () => 'done')
  const done = runPiTurn({
    cwd: tmpdir(),
    sessionDir: tmpdir(),
    prompt: 'Test',
    signal: new AbortController().signal,
    model: { id: 'fixture', api: 'openai-completions', baseUrl: 'http://localhost' },
    approve: async () => true,
    onText: () => {},
    onTool: () => {},
    hostTools: {
      definitions: [{ name: 'test_tool', description: 'Fixture', parameters: {} }],
      execute,
    },
  })
  const worker = fixture.workers[0]
  worker.emit('message', { kind: 'approve', request: { id: 'call', name: 'test_tool', input: {} } })
  await vi.waitFor(() =>
    expect(worker.postMessage).toHaveBeenCalledWith({
      kind: 'decision',
      id: 'call',
      allowed: true,
    }),
  )
  worker.emit('message', { kind: 'invoke', id: 'call', name: 'test_tool' })
  worker.emit('message', { kind: 'invoke', id: 'call', name: 'test_tool' })
  expect(execute).toHaveBeenCalledOnce()
  worker.emit('message', { kind: 'done' })
  await done
})
