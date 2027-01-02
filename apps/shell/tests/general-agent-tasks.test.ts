import { mkdtempSync, rmSync, writeFileSync, existsSync, renameSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GeneralAgentStore } from '../src/main/general-agent/store'
import { GeneralAgentService } from '../src/main/general-agent/service'
import { TaskCommands, projectIdentity } from '../src/main/general-agent/commands'
import {
  decodeAgentTaskOptions,
  type ExecutionOptions,
  type AgentRuntimeContext,
} from '../src/shared/general-agent-context'
import type { PiTurn } from '../src/main/general-agent/pi'

let root: string, store: GeneralAgentStore, agent: GeneralAgentService
const model = { id: 'fixture', baseUrl: 'http://localhost', api: 'openai-completions' as const }
function setup(run: (turn: PiTurn) => Promise<void>) {
  agent = new GeneralAgentService(store, run, () => model, vi.fn())
  const id = store.create()
  agent.setFolder(id, root)
  return id
}
function send(id: string, execution: ExecutionOptions = {}) {
  const context = {
    snapshot: { cwd: root, execution },
    skills: [],
    instructions: [],
  } as AgentRuntimeContext
  agent.send(id, 'Build a report', '', undefined, undefined, { model, context })
}
async function decide(id: string, allow = true, repeat = false) {
  await vi.waitFor(() => expect(agent.get(id).approvals.length).toBe(1), { timeout: 5000 })
  const approval = agent.get(id).approvals[0]!
  agent.decide(id, approval.id, allow, repeat)
  return approval
}
async function settled(id: string) {
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false), { timeout: 12000 })
  return agent.get(id).entries
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nawa-tasks-'))
  store = new GeneralAgentStore(root)
})
afterEach(async () => {
  await agent?.stopAll()
  store.close()
  rmSync(root, { force: true, recursive: true })
})

it('keeps only the last completed Pi checkpoint and rejects invalid session chains', () => {
  const id = store.create()
  const timestamp = new Date().toISOString()
  const session = {
    scope: 'workspace',
    entries: [
      { type: 'session', id, cwd: root, timestamp, version: 3 },
      {
        type: 'message',
        id: 'first',
        parentId: null,
        timestamp,
        message: { role: 'user', content: 'Original', timestamp: Date.now() },
      },
    ] satisfies NonNullable<PiTurn['sessionEntries']>,
  }
  store.start(id, 'Original', '')
  store.finish(id, undefined, 'completed', session)
  expect(store.piSession(id, 'other workspace')).toBeUndefined()
  for (const status of ['failed', 'cancelled', 'incomplete'] as const) {
    store.start(id, 'Interrupted', '')
    store.finish(id, 'Stopped', status, { scope: 'other workspace', entries: session.entries })
    expect(store.piSession(id, session.scope)).toEqual(session.entries)
  }
  store.start(id, 'Broken', '')
  store.finish(id, undefined, 'completed', {
    scope: session.scope,
    entries: [...session.entries, ...session.entries.slice(1)],
  })
  expect(store.piSession(id, session.scope)).toBeUndefined()
})

it('validates limits and never accepts command grants as composer preferences', () => {
  for (const execution of [
    { requests: 0 },
    { minutes: 1441 },
    { tokens: -1 },
    { tokens: NaN },
    { repair: 1 },
    { verify: 42 },
    { allowAll: true },
  ]) {
    expect(() => decodeAgentTaskOptions({ execution })).toThrow()
  }
  expect(
    decodeAgentTaskOptions({ execution: { requests: 120, minutes: 60, tokens: 64000 } }).execution
      ?.requests,
  ).toBe(120)
})

it('restores checkpoints after interruption and scopes recovery to the original active chat', () => {
  const id = store.create()
  const taskId = store.start(id, 'Build report', 'test')
  store.updateTask(id, taskId, {
    checkpoint: { steps: ['Build', 'Test'], completed: 1, note: 'Run tests', at: 123 },
  })
  const receipt = store.append(id, 'tool', 'private raw contents', 'write', {
    status: 'completed',
    decision: 'approved',
  })
  store.append(id, 'tool', '', 'edit', { status: 'running' })
  store.close()
  store = new GeneralAgentStore(root)
  expect(store.tasks()[0]).toMatchObject({
    id: taskId,
    status: 'incomplete',
    checkpoint: { completed: 1 },
  })
  const recovery = store.recovery(id, taskId)
  expect(recovery.text).toContain('Run tests')
  expect(recovery.text).toContain(receipt)
  expect(recovery.text).toContain('incomplete')
  expect(recovery.text).not.toContain('private raw contents')
  expect(() => store.recovery(store.create(), taskId)).toThrow()
  store.archive(id, true)
  expect(store.tasks()).toEqual([])
  expect(() => store.recovery(id, taskId)).toThrow()
})

it('reuses approvals only for the exact tool, input, folder and current task', async () => {
  const calls: boolean[] = []
  const id = setup(async (turn) => {
    for (const [i, command] of ['echo a', 'echo a', 'echo b'].entries()) {
      const request = { id: String(i), name: 'powershell', input: { command } }
      const ok = await turn.approve(request)
      calls.push(ok)
      turn.onTool({ ...request, phase: 'end', text: 'receipt' })
    }
  })
  send(id)
  expect((await decide(id, true, true)).repeatable).toBe(true)
  expect((await decide(id, false)).details).toContain('echo b')
  const entries = await settled(id)
  expect(calls).toEqual([true, true, false])
  expect(entries.filter((entry) => entry.activity?.commandGrant === 'reused')).toHaveLength(1)
  send(id)
  expect(agent.get(id).approvals[0]?.details).toContain('echo a')
  agent.stop(id)
  await settled(id)
})

it('rejects a repeated command after replacement of the working directory', async () => {
  const folder = join(root, 'project')
  mkdirSync(folder)
  const calls: boolean[] = []
  const id = setup(async (turn) => {
    const request = { id: 'one', name: 'start_command', input: { command: 'echo first' } }
    calls.push(await turn.approve(request))
    turn.onTool({ ...request, phase: 'end', text: 'done' })
    renameSync(folder, join(root, 'old'))
    mkdirSync(folder)
    calls.push(await turn.approve({ ...request, id: 'two' }))
  })
  agent.setFolder(id, folder)
  agent.send(id, 'Run the same command twice', '')
  await decide(id, true, true)
  const entries = await settled(id)
  expect(calls).toEqual([true, false])
  expect(entries.some((entry) => entry.text.includes('grant has expired'))).toBe(true)
})

it('records a plan and checkpoint through the approved task tool', async () => {
  const input = { steps: ['Read files', 'Build report'], completed: 1, note: 'Ready to build' }
  const id = setup(async (turn) => {
    const request = { id: 'plan', name: 'save_task_checkpoint', input }
    if (await turn.approve(request)) {
      const text = await turn.hostTools!.execute(request, turn.signal)
      turn.onTool({ ...request, phase: 'end', text: String(text) })
    }
  })
  send(id)
  await decide(id)
  await settled(id)
  expect(store.tasks()[0]?.checkpoint).toMatchObject(input)
})

it('saves only explicitly approved notes and filters by project identity and chat lifecycle', async () => {
  const id = setup(async (turn) => {
    const request = {
      id: 'note',
      name: 'save_project_note',
      input: { note: 'Use the shared parser' },
    }
    if (!(await turn.approve(request))) return
    const text = await turn.hostTools!.execute(request, turn.signal)
    turn.onTool({ ...request, phase: 'end', text: String(text) })
  })
  send(id)
  expect(() => agent.decide(id, agent.get(id).approvals[0]!.id, true, true)).toThrow()
  await decide(id)
  await settled(id)
  const notes = () => store.projectNotes(projectIdentity(root), 'parser', 0).notes
  expect(notes()).toHaveLength(1)
  expect(store.projectNotes(projectIdentity(tmpdir()), '', 0).notes).toEqual([])
  store.archive(id, true)
  expect(notes()).toEqual([])
  store.archive(id, false)
  store.delete(id)
  store.purge(id)
  expect(notes()).toEqual([])
})

it('runs a real background shell, streams output, and drains it on cancellation', async () => {
  const command =
    process.platform === 'win32'
      ? 'Write-Output ready; Start-Sleep -Seconds 15'
      : 'echo ready; sleep 15'
  const id = setup(async (turn) => {
    const request = { id: 'start', name: 'start_command', input: { command } }
    if (!(await turn.approve(request))) return
    const response = await turn.hostTools!.execute(request, turn.signal)
    turn.onTool({ ...request, phase: 'end', text: String(response) })
  })
  send(id)
  expect(agent.get(id).jobs).toEqual([])
  await decide(id)
  await vi.waitFor(() => expect(agent.get(id).jobs?.[0]?.tail).toContain('ready'), {
    timeout: 8000,
  })
  expect(() => agent.stopCommand(id, 'wrong-job')).toThrow()
  agent.stopCommand(id, agent.get(id).jobs![0]!.id)
  const log = (await settled(id)).find((entry) => entry.tool === 'command_log')!
  expect(log.activity?.status).toBe('cancelled')
  expect(store.getToolDetails(id, log.id).output).toContain('ready')
}, 20000)

it('checks the exit status, continues the same budgeted session for repair, then verifies again', async () => {
  const command =
    process.platform === 'win32'
      ? "if (!(Test-Path 'fixed.txt')) { Write-Output missing; exit 1 } else { exit 0 }"
      : 'test -f fixed.txt || { echo missing; exit 1; }'
  const turns: PiTurn[] = []
  const id = setup(async (turn) => {
    turns.push(turn)
    turn.onUsage?.(125)
    const repair = await turn.requestRepair!(new AbortController().signal)
    expect(repair).toContain('missing')
    turn.onUsage?.(125)
    writeFileSync(join(root, 'fixed.txt'), 'done')
  })
  send(id, { requests: 4, tokens: 1000, verify: command, repair: true })
  expect(existsSync(join(root, 'fixed.txt'))).toBe(false)
  expect((await decide(id, true, true)).tool).toBe('verify_project')
  const entries = await settled(id)
  expect(turns).toHaveLength(1)
  expect(turns[0]!.model).toMatchObject({ requestLimit: 4, outputBudget: 1000 })
  expect(entries[0]?.activity).toMatchObject({
    verification: { status: 'passed', attempts: 2 },
    usage: { tokens: 250, requests: 2 },
  })
  expect(
    entries
      .filter((entry) => entry.tool === 'command_log')
      .map((entry) => entry.activity?.job?.exitCode),
  ).toEqual([1, 0])
}, 20000)

it('honors declined verification and stops on task deadline', async () => {
  const id = setup(async () => {})
  send(id, { verify: 'echo check', repair: true })
  await decide(id, false)
  expect((await settled(id))[0]?.activity?.verification?.status).toBe('declined')
  vi.useFakeTimers()
  try {
    const second = setup(async (turn) => {
      await turn.approve({ name: 'write', id: 'w', input: { path: 'x' } })
    })
    send(second, { minutes: 1 })
    await vi.advanceTimersByTimeAsync(60000)
    expect(agent.get(second).entries[0]?.activity?.status).toBe('incomplete')
    expect(agent.get(second).approvals).toHaveLength(0)
  } finally {
    vi.useRealTimers()
  }
})

it('rejects invalid command timeouts and aborts before launching a process', () => {
  const abort = new AbortController()
  const commands = new TaskCommands(root, abort.signal, vi.fn(), vi.fn())
  expect(() => commands.start('echo hello', -1)).toThrow()
  abort.abort()
  expect(() => commands.start('echo hello')).toThrow()
  expect(commands.live()).toEqual([])
})
