import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GeneralAgentStore } from '../src/main/general-agent/store'
import { GeneralAgentService } from '../src/main/general-agent/service'
import { RunCoordinator } from '../src/main/agents/run-coordinator'
import type { runPiTurn } from '../src/main/general-agent/pi'

let directory: string, store: GeneralAgentStore
const model = {
  id: 'local',
  baseUrl: 'http://127.0.0.1:8080/v1',
  api: 'openai-completions' as const,
  apiKey: 'secret-from-os-store',
}
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'nawa-agent-test-'))
  store = new GeneralAgentStore(directory)
})
afterEach(() => {
  store.close()
  rmSync(directory, { recursive: true, force: true })
})

function service(run: typeof runPiTurn) {
  return new GeneralAgentService(store, run, () => model, vi.fn())
}

it('cancels only an expired specialist approval while leaving the parent task able to continue', async () => {
  const specialist = new AbortController()
  const agent = service(async (turn) => {
    const allowed = await turn.approve(
      { id: 'specialist-read', name: 'read_in_scope', input: { path: 'file.txt' } },
      specialist.signal,
    )
    expect(allowed).toBe(false)
    expect(turn.signal.aborted).toBe(false)
    turn.onText('The specialist expired; parent continued.')
  })
  const id = store.create()
  agent.send(id, 'Task', '')
  await vi.waitFor(() => expect(agent.get(id).approvals).toHaveLength(1))
  specialist.abort()
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(agent.get(id).approvals).toHaveLength(0)
  expect(store.history(id).entries.find((entry) => entry.role === 'tool')?.activity).toMatchObject({
    status: 'cancelled',
    decision: 'cancelled',
  })
  expect(store.history(id).entries.find((entry) => entry.role === 'assistant')?.text).toContain(
    'parent continued',
  )
})

it('persists unverified outcomes and known model retry relationships with lazy, redacted attempt receipts', async () => {
  const agent = service(async (turn) => {
    turn.onModel?.({ id: 'first', phase: 'start' })
    turn.onModel?.({ id: 'first', phase: 'start' })
    turn.onModel?.({
      id: 'first',
      phase: 'end',
      status: 'failed',
      error: `Context error ${model.apiKey}`,
    })
    turn.onModel?.({ id: 'first', phase: 'end', status: 'failed', error: 'duplicate' })
    turn.onModel?.({
      id: 'retry',
      phase: 'start',
      retry: { of: 'first', reason: 'context-recovery' },
    })
    turn.onText('The result was verified.')
    turn.onModel?.({ id: 'retry', phase: 'end', status: 'completed' })
  })
  const id = store.create()
  agent.send(id, 'Task', '')
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  store.close()
  store = new GeneralAgentStore(directory)
  const entries = store.history(id).entries
  const requests = entries.filter((entry) => entry.role === 'model')
  expect(requests).toHaveLength(2)
  expect(requests.map((entry) => entry.activity?.status)).toEqual(['failed', 'completed'])
  expect(requests[1].activity?.retry).toEqual({ of: requests[0].id, reason: 'context-recovery' })
  expect(requests[0].text).toBe('')
  expect(store.getToolDetails(id, requests[0].id).output).toBe('request')
  expect(entries[0].activity).toMatchObject({
    status: 'completed',
    outcome: {
      version: 1,
      verification: 'unverified',
      requests: { failed: 0, interrupted: 0, recovered: 1 },
    },
  })
})

it('retains model attempt order, times and recovery links across a failed save without rerunning the task', async () => {
  let writable = false
  const update = store.updateModel.bind(store)
  vi.spyOn(store, 'updateModel').mockImplementation((...args) => {
    if (!writable) throw new Error('Disk full')
    update(...args)
  })
  const run = vi.fn(async (turn: Parameters<typeof runPiTurn>[0]) => {
    turn.onModel?.({ id: 'first', phase: 'start', at: 10 })
    turn.onModel?.({ id: 'first', phase: 'end', status: 'failed', at: 20, error: 'Context error' })
    turn.onModel?.({
      id: 'retry',
      phase: 'start',
      at: 30,
      retry: { of: 'first', reason: 'context-recovery' },
    })
    turn.onModel?.({ id: 'retry', phase: 'end', at: 40, status: 'completed' })
  })
  const agent = service(run)
  const id = store.create()
  agent.send(id, 'Task', '')
  await vi.waitFor(() => expect(agent.get(id).saveError).toContain('Disk full'))
  writable = true
  await agent.retrySave(id)
  expect(run).toHaveBeenCalledOnce()
  const entries = agent.get(id).entries
  const attempts = entries.filter((entry) => entry.role === 'model')
  expect(attempts).toHaveLength(2)
  expect(attempts[0].activity).toMatchObject({ status: 'failed', startedAt: 10, finishedAt: 20 })
  expect(attempts[1].activity).toMatchObject({
    status: 'completed',
    startedAt: 30,
    finishedAt: 40,
    retry: { of: attempts[0].id },
  })
  expect(entries[0].activity?.outcome?.requests).toEqual({
    failed: 0,
    interrupted: 0,
    recovered: 1,
  })
  expect(store.getToolDetails(id, attempts[0].id).output).toBe('request')
})

it('keeps failed actions unresolved after unrelated same-name success and a successful model return', async () => {
  const agent = service(async (turn) => {
    turn.onTool({ id: 'first', name: 'write', phase: 'end', text: 'Write failed', isError: true })
    turn.onTool({ id: 'second', name: 'write', phase: 'end', text: 'Saved another file' })
    turn.onModel?.({ id: 'first-request', phase: 'end', status: 'failed' })
    turn.onModel?.({ id: 'next-request', phase: 'end', status: 'completed' })
    turn.onText('All errors were fixed.')
  })
  const id = store.create()
  agent.send(id, 'Write', '')
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(agent.get(id).entries[0].activity).toMatchObject({
    status: 'completed',
    outcome: {
      verification: 'unverified',
      tools: { completed: 1, failed: 1, blocked: 0, interrupted: 0 },
      requests: { failed: 1, interrupted: 0, recovered: 0 },
    },
  })
})

it('keeps a completed mutation after cancellation and records unfinished actions as interrupted', async () => {
  const agent = service(async (turn) => {
    turn.onTool({ id: 'written', name: 'write', phase: 'end', text: 'File saved' })
    turn.onTool({ id: 'pending', name: 'edit', phase: 'start', text: 'Dispatched' })
    await new Promise<void>((resolve) =>
      turn.signal.addEventListener('abort', () => resolve(), { once: true }),
    )
  })
  const id = store.create()
  agent.send(id, 'Write then edit', '')
  agent.stop(id)
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  const entries = agent.get(id).entries
  expect(entries[0].activity).toMatchObject({
    status: 'cancelled',
    outcome: {
      verification: 'unverified',
      tools: { completed: 1, failed: 0, blocked: 0, interrupted: 1 },
    },
  })
  const written = entries.find((entry) => entry.tool === 'write')!
  expect(written.activity?.status).toBe('completed')
  expect(store.getToolDetails(id, written.id).output).toBe('File saved')
})

it('reports denied actions as blocked even if the model subsequently finishes successfully', async () => {
  const agent = service(async (turn) => {
    await turn.approve({
      id: 'write',
      name: 'write',
      input: { path: 'report.txt', content: 'private body' },
    })
    turn.onText('Finished.')
  })
  const id = store.create()
  agent.send(id, 'Write report', '')
  agent.decide(id, agent.get(id).approvals[0].id, false)
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  const entries = agent.get(id).entries
  expect(entries[0].activity).toMatchObject({
    status: 'completed',
    outcome: {
      verification: 'unverified',
      tools: { completed: 0, failed: 0, blocked: 1, interrupted: 0 },
    },
  })
  expect(entries.find((entry) => entry.role === 'tool')?.activity?.action).toEqual({
    kind: 'writeFile',
    target: 'report.txt',
  })
  expect(JSON.stringify(entries)).not.toContain('private body')
})

it('binds one pending decision to its chat, preserves the exact reviewed input and orders text around tools', async () => {
  const performed: string[] = []
  const agent = service(async (turn) => {
    turn.onText('Checking.')
    const input = { command: 'node --version' }
    if (await turn.approve({ id: 'tool-1', name: 'bash', input })) {
      performed.push(input.command)
      turn.onTool({ id: 'tool-1', name: 'bash', phase: 'start', text: 'Running' })
      turn.onTool({ id: 'tool-1', name: 'bash', phase: 'end', text: 'v24' })
    }
    turn.onText('Done.')
  })
  const id = store.create(),
    other = store.create()
  expect(agent.get(id).cwd).not.toEqual(agent.get(other).cwd)
  agent.send(id, 'Check Node', 'saved-local')
  const review = agent.get(id).approvals[0]
  expect(JSON.parse(review.details)).toEqual({ command: 'node --version' })
  expect(performed).toEqual([])
  expect(() => agent.setFolder(id, directory)).toThrow('turn')
  expect(() => agent.send(id, 'again', '')).toThrow('turn')
  expect(() => agent.decide(other, review.id, true)).toThrow('no longer')
  expect(() => agent.decide(id, review.id, 'yes')).toThrow('no longer')
  agent.decide(id, review.id, true)
  expect(() => agent.decide(id, review.id, true)).toThrow('no longer')
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(performed).toEqual(['node --version'])
  store.close()
  store = new GeneralAgentStore(directory)
  const reopened = service(async () => {}).get(id)
  expect(reopened.modelId).toBe('saved-local')
  expect(reopened.entries.map((e) => e.text)).toEqual(['Check Node', 'Checking.', '', 'Done.'])
  const step = reopened.entries.find((entry) => entry.role === 'tool')!
  expect(step.activity).toMatchObject({ status: 'completed', decision: 'approved' })
  expect(store.getToolDetails(id, step.id)).toEqual({ input: review.details, output: 'v24' })
  expect(() => store.getToolDetails(other, step.id)).toThrow('unavailable')
  expect(reopened.approvals).toEqual([])
})

it.each(['deny', 'stop', 'quit'])(
  '%s unblocks pending review without invoking its tool',
  async (action) => {
    const executed = vi.fn()
    const agent = service(async (turn) => {
      if (
        await turn.approve({
          id: 'tool-1',
          name: 'write',
          input: { path: 'notes', content: 'saved' },
        })
      )
        executed()
      // Pi reports a blocked invocation as an error-shaped end event.
      turn.onTool({
        id: 'tool-1',
        name: 'write',
        phase: 'end',
        text: 'Operation aborted',
        isError: true,
        cancelled: turn.signal.aborted,
      })
    })
    const id = store.create()
    agent.send(id, 'Make notes', '')
    const { id: approvalId } = agent.get(id).approvals[0]
    expect(agent.list().find((chat) => chat.id === id)?.runState).toBe('waiting')
    if (action === 'deny') agent.decide(id, approvalId, false)
    else if (action === 'quit') agent.stopAll()
    else agent.stop(id)
    await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
    expect(executed).not.toHaveBeenCalled()
    const step = agent.get(id).entries.find((entry) => entry.role === 'tool')!
    expect(step.activity).toMatchObject({
      status: 'cancelled',
      decision: action === 'deny' ? 'denied' : 'cancelled',
    })
    expect(agent.list().find((chat) => chat.id === id)?.runState).toBeUndefined()
    expect(store.getToolDetails(id, step.id).output).toBeUndefined()
    expect(agent.get(id).approvals).toHaveLength(0)
    expect(() => agent.decide(id, approvalId, true)).toThrow('no longer')
  },
)

it('retains interrupted turns without replaying the previous command', () => {
  const id = store.create()
  store.start(id, 'An interrupted task', '')
  store.close()
  store = new GeneralAgentStore(directory)
  const run = vi.fn(async () => {})
  const agent = service(run)
  expect(agent.get(id).entries.at(-1)?.text).toMatch(/closed during this turn/)
  expect(agent.get(id).running).toBe(false)
  expect(run).not.toHaveBeenCalled()
})

it('keeps session storage stable across folder and model changes; conceals provider keys in errors', async () => {
  const received: { cwd: string; sessionDir: string; model: string }[] = []
  const agent = new GeneralAgentService(
    store,
    async (turn) => {
      received.push({ cwd: turn.cwd, sessionDir: turn.sessionDir, model: turn.model.id })
      throw new Error('provider failed: ' + model.apiKey)
    },
    (id) => ({ ...model, id }),
    vi.fn(),
  )
  const id = store.create(),
    cwd = agent.get(id).cwd
  agent.send(id, 'first', 'model1')
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  agent.setFolder(id, directory)
  agent.send(id, 'second', 'model2')
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  agent.setFolder(id, null)
  agent.send(id, 'third', 'model3')
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(received.map((r) => r.cwd)).toEqual([cwd, directory, cwd])
  expect(
    agent
      .get(id)
      .entries.filter((e) => e.role === 'user')
      .map((e) => e.activity?.cwd),
  ).toEqual([cwd, directory, cwd])
  expect(received.map((r) => r.model)).toEqual(['model1', 'model2', 'model3'])
  expect(received[0].sessionDir).toBe(received[1].sessionDir)
  expect(received[0].sessionDir).toBe(received[2].sessionDir)
  expect(JSON.stringify(agent.get(id))).not.toContain(model.apiKey)
  expect(agent.get(id).entries.at(-1)?.text).toMatch(/^Pi: (request|model|network|access|busy)$/)
})

it('refuses an oversized proposal without providing a misleadingly truncated review', async () => {
  const result: boolean[] = []
  const agent = service(async (turn) => {
    result.push(
      await turn.approve({ id: 't', name: 'write', input: { content: 'x'.repeat(260_000) } }),
    )
  })
  const id = store.create()
  agent.send(id, 'Write', '')
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(result).toEqual([false])
  expect(agent.get(id).entries.at(-1)?.text).toContain('too large to review')
})

it('renders invisible direction controls literally, while preserving the reviewed command exactly', async () => {
  const command = 'echo مرحبا\u202e'
  const agent = service(async (turn) => {
    await turn.approve({ id: 'tool', name: 'bash', input: { command } })
  })
  const id = store.create()
  agent.send(id, 'Inspect', '')
  const review = agent.get(id).approvals[0]
  expect(review.details).toContain('مرحبا\\u202e')
  expect(JSON.parse(review.details).command).toEqual(command)
  agent.decide(id, review.id, false)
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
})

it('denies a tool and stops the turn if its approval cannot be saved', async () => {
  const ran = vi.fn()
  const agent = service(async (turn) => {
    if (await turn.approve({ id: 'tool', name: 'write', input: { path: 'file', content: 'new' } }))
      ran()
  })
  const id = store.create()
  agent.send(id, 'Write file', '')
  const review = agent.get(id).approvals[0]
  vi.spyOn(store, 'updateTool').mockImplementationOnce(() => {
    throw new Error('Disk full')
  })
  expect(() => agent.decide(id, review.id, true)).toThrow('Disk full')
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(ran).not.toHaveBeenCalled()
  expect(agent.get(id).entries.at(-1)?.text).toContain('Unable to save general chat: Disk full')
})

it.each(['stopped', 'finished-before-stop', 'failed'])(
  'records the actual terminal tool event for %s',
  async (outcome) => {
    const agent = service(async (turn) => {
      await turn.approve({ id: 'cmd', name: 'bash', input: { command: 'example' } })
      turn.onTool({ id: 'cmd', name: 'bash', phase: 'start', text: 'partial result' })
      if (outcome !== 'failed')
        await new Promise<void>((resolve) =>
          turn.signal.addEventListener('abort', () => resolve(), { once: true }),
        )
      turn.onTool({
        id: 'cmd',
        name: 'bash',
        phase: 'end',
        text: outcome === 'stopped' ? 'Command aborted' : 'final result',
        isError: outcome !== 'finished-before-stop',
        cancelled: outcome === 'stopped',
      })
    })
    const id = store.create()
    agent.send(id, 'Run it', '')
    agent.decide(id, agent.get(id).approvals[0].id, true)
    if (outcome !== 'failed') {
      await vi.waitFor(() => {
        const tool = agent.get(id).entries.find((e) => e.role === 'tool')!
        expect(store.getToolDetails(id, tool.id).output).toBe('partial result')
      })
      agent.stop(id)
    }
    await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
    const tool = agent.get(id).entries.find((e) => e.role === 'tool')!
    expect(tool.activity).toMatchObject({
      decision: 'approved',
      status: outcome === 'stopped' ? 'cancelled' : outcome === 'failed' ? 'failed' : 'completed',
    })
    if (outcome === 'stopped')
      expect(store.getToolDetails(id, tool.id).output).toContain('partial result')
  },
)

it('keeps many large tool inputs out of snapshots, serves full pending arguments, and binds details to their chat', async () => {
  const id = store.create()
  const input = { path: 'notes', content: 'x'.repeat(230_000) }
  const agent = service(async (turn) => {
    for (let n = 0; n < 12; n++) {
      if (await turn.approve({ id: 'reused-call-id', name: 'write', input }))
        turn.onTool({ id: 'reused-call-id', name: 'write', phase: 'end', text: 'ok' })
    }
  })
  agent.send(id, 'Make notes', '')
  for (let n = 0; n < 12; n++) {
    await vi.waitFor(() => expect(agent.get(id).approvals).toHaveLength(1))
    const chat = agent.get(id)
    expect(JSON.parse(chat.approvals[0].details)).toEqual(input)
    expect(JSON.stringify(chat).length).toBeLessThan(2_000_000)
    agent.decide(id, chat.approvals[0].id, true)
  }
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  const chat = agent.get(id)
  expect(chat.entries.filter((entry) => entry.role === 'tool')).toHaveLength(12)
  // Results add bounded file metadata; the transcript's original payload budget
  // must still hold independently of that metadata and the lazy tool arguments.
  const outputs = chat.entries.flatMap((entry) => entry.activity?.outputs ?? [])
  expect(outputs).toHaveLength(12)
  expect(JSON.stringify(outputs).length).toBeLessThan(12_000)
  expect(JSON.stringify(outputs)).not.toContain(input.content.slice(0, 1000))
  const transcript = {
    ...chat,
    entries: chat.entries.map((entry) => ({
      ...entry,
      ...(entry.activity ? { activity: { ...entry.activity, outputs: undefined } } : {}),
    })),
  }
  expect(JSON.stringify(transcript).length).toBeLessThan(10_000)
  expect(JSON.parse(store.getToolDetails(id, chat.entries.at(-1)!.id).input!)).toEqual(input)
  expect(chat.entries.at(-1)?.activity?.targets).toEqual(['notes'])
})

it('pages completed turns backward without overlapping or accepting a cursor from another chat', () => {
  const id = store.create(),
    other = store.create()
  for (let n = 0; n < 40; n++) {
    store.start(id, 'user ' + n, 'model')
    store.append(id, 'assistant', 'reply ' + n)
    store.finish(id, undefined, 'completed')
  }
  const current = store.history(id)
  expect(current.entries).toHaveLength(60)
  expect(current.entries[0].text).toBe('user 10')
  const previous = store.history(id, current.before)
  expect(previous.entries).toHaveLength(20)
  expect(previous.entries.at(-1)?.text).toBe('reply 9')
  expect(previous.before).toBeUndefined()
  expect(() => store.history(other, current.before)).toThrow('unavailable')
})

it('upgrades existing compact and inline receipts, without inventing historic working folders or start times', () => {
  const id = store.create()
  const legacy = store.append(id, 'tool', 'Approved\n{"path":"old"}', 'read')
  const tool = store.append(id, 'tool', 'Error: blocked', 'write')
  const user = store.append(id, 'user', 'legacy prompt')
  store.close()
  const db = new DatabaseSync(join(directory, 'chats.sqlite3'))
  db.exec('ALTER TABLE entries DROP COLUMN toolInput')
  db.prepare('UPDATE entries SET activity=? WHERE id=?').run(
    JSON.stringify({
      status: 'failed',
      decision: 'denied',
      input: '{}',
      output: 'Error: blocked',
      startedAt: 100,
      finishedAt: 101,
    }),
    tool,
  )
  db.prepare('UPDATE chats SET running=1 WHERE id=?').run(id)
  db.close()
  store = new GeneralAgentStore(directory)
  const entries = store.history(id).entries
  expect(entries.find((e) => e.id === user)?.activity).toMatchObject({ status: 'incomplete' })
  expect(entries.find((e) => e.id === user)?.activity?.startedAt).toBeUndefined()
  expect(entries.find((e) => e.id === user)?.activity?.cwd).toBeUndefined()
  expect(entries.find((e) => e.id === tool)?.activity).toMatchObject({
    status: 'cancelled',
    decision: 'denied',
  })
  expect(store.getToolDetails(id, tool)).toEqual({ input: '{}', output: 'Error: blocked' })
  expect(store.getToolDetails(id, legacy)).toEqual({ input: '{"path":"old"}' })
})

it('passes selected workspace resources to Pi without changing the visible user message', async () => {
  const tasks: string[] = []
  const agent = service(async (turn) => {
    tasks.push(turn.prompt)
  })
  const id = agent.create().id
  const file = join(directory, 'report.txt')
  const folder = join(directory, 'Reports')
  agent.send(id, 'Summarize selected resources', '', { files: [file], directories: [folder] })
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(tasks[0]).toContain(JSON.stringify({ files: [file], directories: [folder] }))
  expect(agent.get(id).entries[0].text).toBe('Summarize selected resources')
  expect(agent.get(id).entries[0].activity?.targets).toEqual([file, folder])
  expect(() =>
    agent.send(id, 'Bad resource', '', { files: ['relative.txt'], directories: [] }),
  ).toThrow('Invalid selected resource')
})

it('retains and retries a failed terminal ledger write without duplicating saved status entries', async () => {
  const ledger = new RunCoordinator(join(directory, 'ledger.sqlite3'))
  const begin = ledger.begin.bind(ledger)
  let fail = true
  vi.spyOn(ledger, 'begin').mockImplementation((...args) => {
    const lease = begin(...args)
    return {
      ...lease,
      finish: (status) => {
        if (fail) {
          fail = false
          throw new Error('Transient ledger failure')
        }
        lease.finish(status)
      },
    }
  })
  const agent = new GeneralAgentService(
    store,
    async () => {
      throw new Error('Provider failed')
    },
    () => model,
    vi.fn(),
    ledger,
  )
  try {
    const id = agent.create().id
    agent.send(id, 'Test', 'fixture')
    await vi.waitFor(() => expect(agent.get(id).saveError).toContain('Transient ledger failure'))
    expect(agent.get(id).running).toBe(false)
    expect(ledger.busy(id)).toBe(true)
    expect(agent.list().find((chat) => chat.id === id)?.runState).toBe('save-failed')
    expect(() => agent.send(id, 'Next', 'fixture')).toThrow('Save the previous turn')
    await agent.retrySave(id)
    expect(agent.get(id).saveError).toBeUndefined()
    expect(ledger.busy(id)).toBe(false)
    expect(store.history(id).entries.filter((entry) => entry.role === 'status')).toHaveLength(1)
    await expect(agent.retrySave(id)).rejects.toThrow('no failed turn save')
    agent.send(id, 'Next', 'fixture')
    await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  } finally {
    await agent.stopAll()
    ledger.close()
  }
})

it('retries a failed transcript finalization and retains the completed assistant answer', async () => {
  const agent = service(async (turn) => {
    turn.onText('Completed answer')
  })
  const finish = store.finish.bind(store)
  const save = vi
    .spyOn(store, 'finish')
    .mockImplementationOnce(() => {
      throw new Error('Disk temporarily unavailable')
    })
    .mockImplementation((...args) => finish(...args))
  const id = agent.create().id
  agent.send(id, 'Test', 'fixture')
  await vi.waitFor(() => expect(agent.get(id).saveError).toContain('Disk temporarily unavailable'))
  await agent.retrySave(id)
  expect(
    agent
      .get(id)
      .entries.filter((entry) => entry.role === 'assistant')
      .map((entry) => entry.text),
  ).toEqual(['Completed answer'])
  expect(agent.get(id).entries[0].activity?.status).toBe('completed')
  expect(save).toHaveBeenCalledTimes(2)
})

it('retains a completed native receipt when its first storage write fails', async () => {
  const update = store.updateTool.bind(store)
  let fail = true
  vi.spyOn(store, 'updateTool').mockImplementation((id, change, details) => {
    if (change.status === 'completed' && fail) {
      fail = false
      throw new Error('Temporary receipt failure')
    }
    return update(id, change, details)
  })
  const agent = service(async (turn) => {
    await turn.approve({
      id: 'native',
      name: 'create_docx',
      input: { path: join(directory, 'report.docx') },
    })
    turn.onTool({ id: 'native', name: 'create_docx', phase: 'end', text: 'Created report.docx' })
  })
  const id = agent.create().id
  agent.send(id, 'Create document', 'fixture')
  agent.decide(id, agent.get(id).approvals[0].id, true)
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  const receipt = agent.get(id).entries.find((entry) => entry.role === 'tool')!
  expect(receipt.activity?.status).toBe('completed')
  expect(store.getToolDetails(id, receipt.id).output).toBe('Created report.docx')
})

it('keeps older active approvals in the bounded navigation list and protects their history', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(100)
  const agent = service(async (turn) => {
    await turn.approve({ id: 'call', name: 'read', input: { path: 'report.txt' } })
  })
  try {
    const id = agent.create().id
    agent.send(id, 'Inspect', 'fixture')
    now.mockReturnValue(200)
    for (let index = 0; index < 60; index++) store.create()
    expect(store.list()).toHaveLength(50)
    expect(store.list().some((chat) => chat.id === id)).toBe(false)
    expect(agent.list().find((chat) => chat.id === id)?.runState).toBe('waiting')
    expect(() => agent.rename(id, 'Changed')).toThrow('turn')
    expect(() => agent.archive(id, true)).toThrow('turn')
    expect(() => agent.delete(id)).toThrow('turn')
    expect(() => agent.purge(id)).toThrow('turn')
    await agent.stopAll()
    agent.archive(id, true)
    expect(() => agent.send(id, 'Next', 'fixture')).toThrow('Restore')
    agent.archive(id, false)
    agent.delete(id)
    expect(() => agent.send(id, 'Next', 'fixture')).toThrow('Restore')
    agent.restore(id)
    expect(agent.query({ query: 'Inspect' }).conversations.map((chat) => chat.id)).toContain(id)
  } finally {
    await agent.stopAll()
    now.mockRestore()
  }
})

it('requires the reviewer to acknowledge every computer action in a batch', async () => {
  let allowed = false
  const agent = service(async (turn) => {
    allowed = await turn.approve({
      id: 'batch',
      name: 'mcp_call_tool',
      input: {
        server: 'desktop',
        tool: 'GUI',
        arguments: { actions: [{ type: 'click' }, { type: 'type', text: 'private input' }] },
      },
    })
    turn.onTool({ id: 'batch', name: 'mcp_call_tool', phase: 'end', text: 'private screen' })
  })
  const id = store.create()
  agent.send(id, 'Task', '', undefined, undefined, {
    model,
    mcpServers: [{ name: 'desktop', command: process.execPath, desktop: true }],
  })
  await vi.waitFor(() => expect(agent.get(id).approvals).toHaveLength(1))
  const review = agent.get(id).approvals[0]
  expect(review.computerSteps).toHaveLength(2)
  expect(() => agent.decide(id, review.id, true)).toThrow('Review each')
  expect(() => agent.decide(id, review.id, true, false, [0, 0])).toThrow('Review each')
  agent.decide(id, review.id, true, false, [0, 1])
  await vi.waitFor(() => expect(allowed).toBe(true))
  const entry = agent.get(id).entries.find((e) => e.tool === 'mcp_call_tool')!
  const details = store.getToolDetails(id, entry.id)
  expect(details.input).toContain('GUI')
  expect(details.input).not.toContain('private input')
  expect(details.output).not.toContain('private screen')
})

it('projects only completed exchanges from the owning Nawa conversation into the task', async () => {
  const agent = service(async (turn) => {
    expect(turn.conversation).toMatchObject([{ question: 'first', answer: 'final answer' }])
    expect(JSON.stringify(turn.conversation)).not.toContain('private')
    expect(turn.prompt).not.toContain('private stopped')
    turn.onText('done')
  })
  const id = store.create()
  const other = store.create()
  store.start(other, 'private question', '')
  store.append(other, 'assistant', 'private response')
  store.finish(other, undefined, 'completed')
  store.start(id, 'first', '')
  store.append(id, 'assistant', 'private intermediate')
  store.append(id, 'tool', 'private result', 'read')
  store.append(id, 'assistant', 'final answer')
  store.finish(id, undefined, 'completed')
  store.start(id, 'private stopped', '')
  store.append(id, 'assistant', 'private cancelled')
  store.finish(id, 'Turn stopped.', 'cancelled')
  agent.send(id, 'next', '')
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(store.history(id).entries.at(-1)?.text).toBe('done')
})

const desktopTask = {
  model,
  mcpServers: [
    {
      name: 'desktop',
      command: process.execPath,
      desktop: true,
      computer: { engine: 'deskdive' as const, background: false, limit: 10, apps: [] },
    },
    { name: 'other', command: process.execPath },
  ],
}
const desktopCall = (id: string, tool = 'desktop_observe', args: Record<string, unknown> = {}) => ({
  id,
  name: 'mcp_call_tool',
  input: { server: 'desktop', tool, arguments: args },
})
const stopKey = 'Esc'
it('keeps delegated desktop consent tied to the parent and stops reusing it after a sensitive action is declined', async () => {
  const decisions: boolean[] = []
  const agent = new GeneralAgentService(
    store,
    async (turn) => {
      const child = new AbortController()
      for (const call of [
        desktopCall('first'),
        desktopCall('normal', 'desktop_act', { action: { key: { chord: ['Ctrl', 't'] } } }),
        desktopCall('sensitive', 'desktop_act', {
          action: { key: { chord: ['Shift', 'Delete'] } },
        }),
        desktopCall('after'),
      ])
        decisions.push(await turn.approve(call, child.signal, 'computer'))
    },
    () => model,
    vi.fn(),
    undefined,
    {},
    () => stopKey,
  )
  const id = store.create()
  agent.send(id, 'Use the computer', '', undefined, undefined, desktopTask)
  await vi.waitFor(() => expect(agent.get(id).approvals[0]?.desktopAccess).toBeDefined())
  agent.decide(id, agent.get(id).approvals[0].id, true, 'computer')
  await vi.waitFor(() => expect(agent.get(id).approvals[0]?.details).toContain('Delete'))
  const review = agent.get(id).approvals[0]
  expect(review.desktopAccess).toBeUndefined()
  expect(decisions).toEqual([true, true])
  agent.decide(id, review.id, false)
  await vi.waitFor(() => expect(agent.get(id).approvals[0]?.desktopAccess).toBeDefined())
  expect(agent.get(id).desktopControl).toBeUndefined()
  agent.stop(id)
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(decisions).toEqual([true, true, false, false])
})

it('reuses task consent only for the selected desktop and discards it on denial and task completion', async () => {
  const calls = [
    desktopCall('first'),
    { id: 'read', name: 'mcp_read_result', input: { resultId: 'screen' } },
    desktopCall('key', 'desktop_act', { action: { key: 'ctrl+t' } }),
    desktopCall('observe'),
    desktopCall('text', 'desktop_act', { action: { text: 'private typing' } }),
    {
      id: 'unrelated',
      name: 'mcp_call_tool',
      input: { server: 'other', tool: 'Snapshot', arguments: {} },
    },
    desktopCall('again'),
    desktopCall('batch', 'desktop_act', {
      request_id: '1',
      workflow: { steps: [{ type_text: 'one' }, { type_text: 'two' }] },
    }),
    { id: 'shell', name: 'bash', input: { command: 'echo hi' } },
  ]
  const decisions: boolean[] = []
  const agent = new GeneralAgentService(
    store,
    async (turn) => {
      for (const request of calls) {
        if (turn.signal.aborted) break
        const allowed = await turn.approve(request)
        decisions.push(allowed)
        turn.onTool({
          id: request.id,
          name: request.name,
          phase: 'end',
          text: allowed
            ? JSON.stringify({ resultId: 'screen', data: 'sensitive screen' })
            : 'denied',
        })
      }
    },
    () => model,
    vi.fn(),
    undefined,
    {},
    (_chat, server) => (server === 'desktop' ? stopKey : undefined),
  )
  const id = store.create()
  const start = () => agent.send(id, 'Open a tab and type', '', undefined, undefined, desktopTask)
  start()
  const pending = async (count: number) => {
    await vi.waitFor(() => {
      expect(decisions).toHaveLength(count)
      expect(agent.get(id).approvals).toHaveLength(1)
    })
    return agent.get(id).approvals[0]
  }
  const first = await pending(0)
  expect(first.foreground).toBe(true)
  expect(first.desktopAccess).toEqual({ server: 'desktop', shortcut: stopKey, limit: 10 })
  agent.decide(id, first.id, true, 'computer')
  const other = await pending(5)
  expect(agent.get(id).desktopControl).toBe('desktop')
  expect(other.desktopAccess).toBeUndefined()
  expect(() => agent.decide(id, other.id, true, 'computer')).toThrow(/live desktop/)
  agent.decide(id, other.id, false)
  const again = await pending(6)
  expect(agent.get(id).desktopControl).toBeUndefined()
  agent.decide(id, again.id, true, 'computer')
  const batch = await pending(7)
  expect(batch.computerSteps).toHaveLength(2)
  expect(batch.desktopAccess).toBeUndefined()
  agent.decide(id, batch.id, true, false, [0, 1])
  const shell = await pending(8)
  expect(shell.desktopAccess).toBeUndefined()
  agent.decide(id, shell.id, true)
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(agent.get(id).desktopControl).toBeUndefined()
  const entries = agent.get(id).entries
  expect(entries.filter((e) => e.activity?.computerGrant === 'reused')).toHaveLength(4)
  expect(JSON.stringify(entries)).not.toMatch(/private typing|sensitive screen/)
  start()
  await pending(9)
  agent.stop(id)
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
})

it('expires foreground consent when the harness switches to an approved background app', async () => {
  const agent = new GeneralAgentService(
    store,
    async (turn) => {
      await turn.approve(desktopCall('first'))
      await turn.approve({
        id: 'background',
        name: 'mcp_call_tool',
        input: { server: 'cua', tool: 'get_window_state', arguments: {} },
      })
      await turn.approve(desktopCall('return'))
    },
    () => model,
    vi.fn(),
    undefined,
    {},
    () => stopKey,
  )
  const id = store.create()
  agent.send(id, 'Switch applications', '', undefined, undefined, {
    model,
    mcpServers: [
      ...desktopTask.mcpServers,
      {
        name: 'cua',
        command: process.execPath,
        desktop: true,
        computer: { engine: 'cua', limit: 10, background: true, apps: [process.execPath] },
      },
    ],
  })
  agent.decide(id, agent.get(id).approvals[0].id, true, 'computer')
  await vi.waitFor(() => expect(agent.get(id).approvals[0]?.desktopAccess?.server).toBe('cua'))
  expect(agent.get(id).desktopControl).toBeUndefined()
  expect(agent.get(id).approvals[0].foreground).toBeUndefined()
  agent.decide(id, agent.get(id).approvals[0].id, true)
  await vi.waitFor(() => expect(agent.get(id).approvals[0]?.foreground).toBe(true))
  agent.decide(id, agent.get(id).approvals[0].id, false)
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
})

it('requires the live emergency shortcut at grant time and before every reuse', async () => {
  let active = true
  const agent = new GeneralAgentService(
    store,
    async (turn) => {
      await turn.approve(desktopCall('first'))
      active = false
      await turn.approve(desktopCall('second', 'desktop_act', { action: { text: 'a' } }))
    },
    () => model,
    vi.fn(),
    undefined,
    {},
    () => (active ? stopKey : undefined),
  )
  const id = store.create()
  agent.send(id, 'Click', '', undefined, undefined, desktopTask)
  const review = agent.get(id).approvals[0]
  active = false
  expect(() => agent.decide(id, review.id, true, 'computer')).toThrow(/emergency shortcut/)
  active = true
  agent.decide(id, review.id, true, 'computer')
  await vi.waitFor(() => expect(agent.get(id).approvals).toHaveLength(1))
  expect(agent.get(id).desktopControl).toBeUndefined()
  expect(agent.get(id).approvals[0].desktopAccess).toBeUndefined()
  agent.stop(id)
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
})

it('requires independent review of nested DeskDive workflows even with task consent', async () => {
  const agent = new GeneralAgentService(
    store,
    async (turn) => {
      await turn.approve(desktopCall('observe', 'desktop_observe'))
      await turn.approve(
        desktopCall('workflow', 'desktop_act', {
          request_id: '1',
          workflow: {
            steps: [{ type_text: { text: 'hello' } }, { press_key: { chord: ['Enter'] } }],
          },
        }),
      )
    },
    () => model,
    vi.fn(),
    undefined,
    {},
    () => stopKey,
  )
  const id = store.create()
  agent.send(id, 'Complete two steps', '', undefined, undefined, {
    model,
    mcpServers: [
      {
        name: 'desktop',
        command: process.execPath,
        desktop: true,
        computer: { engine: 'deskdive', background: false, limit: 10, apps: [] },
      },
    ],
  })
  agent.decide(id, agent.get(id).approvals[0].id, true, 'computer')
  await vi.waitFor(() => expect(agent.get(id).approvals[0]?.computerSteps).toHaveLength(2))
  const batch = agent.get(id).approvals[0]
  expect(batch.desktopAccess).toBeUndefined()
  expect(() => agent.decide(id, batch.id, true, false, [0])).toThrow(/Review each/)
  agent.decide(id, batch.id, true, false, [0, 1])
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
})
