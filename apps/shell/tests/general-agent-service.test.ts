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
  expect(agent.get(id).entries.at(-1)?.text).toContain('[redacted]')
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
  expect(JSON.stringify(chat).length).toBeLessThan(10_000)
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
