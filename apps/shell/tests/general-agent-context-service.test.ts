import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GeneralAgentStore } from '../src/main/general-agent/store'
import { GeneralAgentService } from '../src/main/general-agent/service'
import { prepareGeneralAgentContext } from '../src/main/general-agent/task-context'
import { createScopedReadTools } from '../src/main/general-agent/approval-policy'
import { RunCoordinator } from '../src/main/agents/run-coordinator'
import type { PiModel, PiApproval } from '../src/main/general-agent/pi'
import type { AgentRuntimeContext } from '../src/shared/general-agent-context'

let directory: string, store: GeneralAgentStore, ledger: RunCoordinator
const active: GeneralAgentService[] = []
const model: PiModel = {
  id: 'test',
  api: 'openai-completions',
  baseUrl: 'http://localhost/v1',
  apiKey: 'private-provider-key',
}
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'nawa-agent-policy-service-'))
  store = new GeneralAgentStore(directory)
  ledger = new RunCoordinator(join(directory, 'ledger.sqlite3'))
})
afterEach(async () => {
  for (const service of active.splice(0)) await service.stopAll()
  ledger.close()
  store.close()
  vi.restoreAllMocks()
  rmSync(directory, { recursive: true, force: true })
})

async function task(mode: 'ask' | 'scoped-read' = 'scoped-read') {
  const id = store.create()
  const cwd = store.summary(id).cwd
  writeFileSync(join(cwd, 'notes.txt'), 'Verified local text')
  const context = await prepareGeneralAgentContext(
    {
      cwd,
      model,
      profileId: 'saved-test',
      options: { projectInstructions: false, approvalMode: mode },
    },
    { skills: async () => [], connections: async () => ['documents'] },
  )
  return { id, cwd, context }
}

it('persists a policy approval and safe task metadata before the admitted host read executes', async () => {
  const { id, cwd, context } = await task()
  const tools = createScopedReadTools(context.readScope!)
  let approval: unknown,
    display: unknown,
    ledgerEvent: unknown,
    output = ''
  const agent = new GeneralAgentService(
    store,
    async (turn) => {
      const request = { id: 'read-1', name: 'read_in_scope', input: { path: 'notes.txt' } }
      if (await turn.approve(request)) {
        const receipts = new DatabaseSync(join(directory, 'chats.sqlite3'), { readOnly: true })
        const events = new DatabaseSync(join(directory, 'ledger.sqlite3'), { readOnly: true })
        try {
          approval = JSON.parse(
            String(
              receipts
                .prepare("SELECT activity FROM entries WHERE chatId=? AND role='tool'")
                .get(id)?.activity,
            ),
          )
          display = JSON.parse(
            String(
              receipts
                .prepare("SELECT activity FROM entries WHERE chatId=? AND role='user'")
                .get(id)?.activity,
            ),
          )
          ledgerEvent = events
            .prepare("SELECT type FROM agent_run_events WHERE type='approval-resolved'")
            .get()
        } finally {
          receipts.close()
          events.close()
        }
        output = await tools.execute(request, turn.signal)
        turn.onTool({ id: request.id, name: request.name, phase: 'end', text: output })
        turn.onText('Read completed.')
      }
    },
    () => {
      throw new Error('Prepared model should be used.')
    },
    vi.fn(),
    ledger,
  )
  active.push(agent)
  agent.send(id, 'Read the selected text', 'saved-test', undefined, undefined, {
    model,
    context,
    mcpServers: [
      {
        name: 'documents',
        url: 'https://example.org/mcp?private=value',
        headers: { authorization: 'private-mcp-key' },
      },
    ],
  })
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  await tools.close()
  expect(JSON.parse(output).text).toBe('Verified local text')
  expect(approval).toMatchObject({
    decision: 'approved',
    status: 'running',
    policyApproval: {
      mode: 'scoped-read',
      root: cwd,
      targets: [join(cwd, 'notes.txt')],
    },
  })
  expect(ledgerEvent).toMatchObject({ type: 'approval-resolved' })
  expect(display).toMatchObject({ context: context.snapshot })
  const persisted = JSON.stringify(store.export(id))
  expect(persisted).not.toContain('private-provider-key')
  expect(persisted).not.toContain('private-mcp-key')
  expect(persisted).not.toContain('private=value')
  expect(agent.get(id).approvals).toEqual([])
  expect(agent.get(id).entries.find((entry) => entry.role === 'tool')?.activity).toMatchObject({
    status: 'completed',
    decision: 'approved',
    policyApproval: { mode: 'scoped-read' },
  })
})

it.each<PiApproval>([
  { id: 'write', name: 'write', input: { path: 'notes.txt', content: 'changed' } },
  { id: 'shell', name: 'bash', input: { command: 'node --version' } },
  { id: 'native-read', name: 'read', input: { path: 'notes.txt' } },
  { id: 'mcp', name: 'mcp_call_tool', input: { server: 'documents', tool: 'read', arguments: {} } },
  { id: 'outside', name: 'read_in_scope', input: { path: '../other.txt' } },
])('keeps $name under explicit review when it is not an admitted scoped read', async (request) => {
  const { id, context } = await task()
  const executed = vi.fn()
  const agent = new GeneralAgentService(
    store,
    async (turn) => {
      if (await turn.approve(request)) executed()
    },
    () => model,
    vi.fn(),
    ledger,
  )
  active.push(agent)
  agent.send(id, 'Perform a task', 'saved-test', undefined, undefined, { model, context })
  await vi.waitFor(() => expect(agent.get(id).approvals).toHaveLength(1))
  expect(executed).not.toHaveBeenCalled()
  expect(agent.get(id).approvals[0]?.tool).toBe(request.name)
  agent.decide(id, agent.get(id).approvals[0]!.id, false)
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(executed).not.toHaveBeenCalled()
  expect(
    agent.get(id).entries.find((entry) => entry.role === 'tool')?.activity?.policyApproval,
  ).toBeUndefined()
})

it('does not apply a read grant when the accepted task selected manual approvals', async () => {
  const { id, context } = await task('ask')
  const executed = vi.fn()
  const agent = new GeneralAgentService(
    store,
    async (turn) => {
      if (await turn.approve({ id: 'read', name: 'read_in_scope', input: { path: 'notes.txt' } }))
        executed()
    },
    () => model,
    vi.fn(),
    ledger,
  )
  active.push(agent)
  agent.send(id, 'Read text', '', undefined, undefined, { model, context })
  await vi.waitFor(() => expect(agent.get(id).approvals).toHaveLength(1))
  expect(executed).not.toHaveBeenCalled()
  agent.decide(id, agent.get(id).approvals[0]!.id, true)
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(executed).toHaveBeenCalledOnce()
})

it('stops without executing a scoped read if its policy approval cannot be saved', async () => {
  const { id, context } = await task()
  const original = store.updateTool.bind(store)
  vi.spyOn(store, 'updateTool').mockImplementation((entry, patch, details) => {
    if (patch.policyApproval) throw new Error('Approval disk full')
    return original(entry, patch, details)
  })
  const executed = vi.fn()
  const agent = new GeneralAgentService(
    store,
    async (turn) => {
      if (await turn.approve({ id: 'read', name: 'read_in_scope', input: { path: 'notes.txt' } }))
        executed()
    },
    () => model,
    vi.fn(),
    ledger,
  )
  active.push(agent)
  agent.send(id, 'Read text', '', undefined, undefined, { model, context })
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(executed).not.toHaveBeenCalled()
  expect(JSON.stringify(agent.get(id).entries)).toContain('Approval disk full')
})

it('keeps the accepted context in durable history after reopening the store', async () => {
  const { id, context } = await task()
  let observed: AgentRuntimeContext | undefined
  const agent = new GeneralAgentService(
    store,
    async (turn) => {
      observed = turn.context
      turn.onText('Done.')
    },
    () => model,
    vi.fn(),
  )
  active.push(agent)
  agent.send(id, 'Remember task configuration', 'saved-test', undefined, undefined, {
    model,
    context,
  })
  await vi.waitFor(() => expect(agent.get(id).running).toBe(false))
  expect(observed).toBe(context)
  const reopened = new GeneralAgentStore(directory)
  try {
    expect(
      reopened.history(id).entries.find((entry) => entry.role === 'user')?.activity?.context,
    ).toEqual(context.snapshot)
  } finally {
    reopened.close()
  }
})
