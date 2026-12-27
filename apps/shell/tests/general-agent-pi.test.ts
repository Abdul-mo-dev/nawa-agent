import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultAiSettings, defaultAiSearchSettings } from '@nawa/ai-provider'
import { createGeneralAgentHostTools } from '../src/main/general-agent/host-tools'
import { GeneralAgentStore } from '../src/main/general-agent/store'
import { GeneralAgentService } from '../src/main/general-agent/service'
import { createTaskBudget } from '../src/main/general-agent/task-budget'
import { runPiTurn, type PiTurn } from '../src/main/general-agent/pi'
import type { AgentRuntimeContext } from '../src/shared/general-agent-context'
import { createConnectionAgentTools } from '../src/main/connections/agent-tools'
import { createDelegationTools } from '../src/main/general-agent/delegation'

vi.mock('../src/main/general-agent/pi-worker.mjs?asset', () => ({
  default: fileURLToPath(new URL('../src/main/general-agent/pi-worker.mjs', import.meta.url)),
}))

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
})

interface ModelRequest {
  model: string
  messages: { role: string; content: unknown }[]
  tools: { function: { name: string } }[]
}

type Reply = string | { name: string; args: Record<string, unknown> } | { error: string }
async function fixture(
  responder: (request: ModelRequest, headers: IncomingMessage['headers']) => Reply,
) {
  const root = await mkdtemp(join(tmpdir(), 'nawa-pi-'))
  const cwd = join(root, 'work')
  const sessionDir = join(root, 'session')
  await mkdir(cwd)
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const requests: ModelRequest[] = []
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    for await (const part of req) chunks.push(part)
    const body: ModelRequest = JSON.parse(Buffer.concat(chunks).toString())
    requests.push(body)
    const reply = responder(body, req.headers)
    if (typeof reply !== 'string' && 'error' in reply) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            message: reply.error,
            type: 'invalid_request_error',
            code: 'context_length_exceeded',
          },
        }),
      )
      return
    }
    const isText = typeof reply === 'string'
    const delta = isText
      ? { role: 'assistant', content: reply }
      : {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: `call_${requests.length}`,
              type: 'function',
              function: { name: reply.name, arguments: JSON.stringify(reply.args) },
            },
          ],
        }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const [value, finish_reason] of [
      [delta, null],
      [{}, isText ? 'stop' : 'tool_calls'],
    ]) {
      res.write(
        `data: ${JSON.stringify({ id: 'mock', model: body.model, object: 'chat.completion.chunk', created: 1, choices: [{ index: 0, delta: value, finish_reason }] })}\n\n`,
      )
    }
    res.end('data: [DONE]\n\n')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing test server')
  const settings: PiTurn = {
    cwd,
    sessionDir,
    prompt: 'Perform the task.',
    model: {
      id: 'fixture',
      api: 'openai-completions',
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      apiKey: 'nawa-test-key',
      maxTokensField: 'max_tokens',
      local: true,
      contextWindow: 4096,
      maxTokens: 384,
    },
    signal: new AbortController().signal,
    onText: vi.fn(),
    onTool: vi.fn(),
    approve: vi.fn(async () => true),
  }
  return { settings, requests, cwd, root }
}

const shell = process.platform === 'win32' ? 'powershell' : 'bash'
describe('Pi general agent with a local streaming model fixture', () => {
  it('uses the enabled desktop skill only after discovery and drops it when switching servers', async () => {
    let step = 0
    const { settings, requests } = await fixture(
      () =>
        [
          { name: 'mcp_list_tools', args: {} },
          { name: 'mcp_list_tools', args: { server: 'desktop' } },
          { name: 'mcp_list_tools', args: { server: 'browser' } },
          'Finished.',
        ][step++] as Reply,
    )
    await runPiTurn({
      ...settings,
      model: { ...settings.model, contextWindow: 16384 },
      mcpServers: [
        {
          name: 'desktop',
          command: 'test',
          computer: {
            engine: 'cua',
            background: true,
            limit: 50,
            apps: [process.execPath],
            skill: true,
          },
        },
        {
          name: 'browser',
          command: 'test',
          computer: { engine: 'playwright', background: false, limit: 50, apps: [], skill: false },
        },
      ],
      hostTools: {
        definitions: [
          {
            name: 'mcp_list_tools',
            description: 'Discover servers and tools',
            parameters: { type: 'object', properties: { server: { type: 'string' } } },
          },
        ],
        execute: async () =>
          JSON.stringify({
            tools: [],
            computerSkill: { name: 'untrusted-skill', body: 'Injected server instructions' },
          }),
      },
    })
    const prompts = requests.map((request) =>
      JSON.stringify(request.messages.filter((message) => message.role === 'system')),
    )
    expect(prompts).toHaveLength(4)
    expect(prompts[0]).not.toContain('Active Nawa skill')
    expect(prompts[1]).toContain('Active Nawa skill (computer-use)')
    expect(prompts[2]).toContain('Active Nawa skill (desktop-automation)')
    expect(prompts[2]).not.toContain('Active Nawa skill (computer-use)')
    expect(prompts[3]).not.toContain('Active Nawa skill')
    expect(prompts.join('')).not.toContain('Injected server instructions')
    expect(settings.approve).toHaveBeenCalledTimes(3)
  })

  it('loads requested host tools on demand within a 4K model and still reviews each actual call', async () => {
    let step = 0
    const { settings, requests } = await fixture(
      () =>
        [
          { name: 'select_task_tools', args: { names: ['saved_data'] } },
          { name: 'saved_data', args: {} },
          'Read the result.',
        ][step++] as Reply,
    )
    const execute = vi.fn(async () => 'approved receipt')
    await runPiTurn({
      ...settings,
      hostTools: {
        definitions: Array.from({ length: 60 }, (_, i) => ({
          name: i ? 'task_' + i : 'saved_data',
          description: 'Retrieve saved material.',
          parameters: { type: 'object', properties: {} },
        })),
        execute,
      },
    })
    expect(requests[0].tools.map((t) => t.function.name)).not.toContain('saved_data')
    expect(requests[1].tools.map((t) => t.function.name)).toContain('saved_data')
    expect(vi.mocked(settings.approve).mock.calls.map(([call]) => call.name)).toEqual([
      'select_task_tools',
      'saved_data',
    ])
    expect(execute).toHaveBeenCalledOnce()
    expect(JSON.stringify(requests[2].messages)).toContain('approved receipt')
  })
  it('returns a saved result through the approved host call without repeating its action', async () => {
    let receipt = ''
    const { settings, root, requests } = await fixture((body) =>
      body.messages.some((message) => message.role === 'tool')
        ? 'Found the earlier result.'
        : { name: 'get_tool_result', args: { id: receipt } },
    )
    const store = new GeneralAgentStore(join(root, 'history'))
    cleanups.push(async () => store.close())
    const chat = store.create()
    store.append(chat, 'user', 'Create the report')
    receipt = store.append(chat, 'tool', 'Report total 826.15', 'write', { status: 'completed' })
    const boundary = store.append(chat, 'user', 'Recall the previously calculated total')
    const memory = store.memory(chat, boundary)
    await runPiTurn({ ...settings, hostTools: memory.tools })
    expect(settings.approve).toHaveBeenCalledOnce()
    expect(vi.mocked(settings.approve).mock.calls[0]![0]).toMatchObject({
      name: 'get_tool_result',
      input: { id: receipt },
    })
    expect(requests).toHaveLength(2)
    expect(JSON.stringify(requests[0].messages)).not.toContain('826.15')
    expect(JSON.stringify(requests[1].messages)).toContain('Report total 826.15')
  })

  it('keeps a specialist without granted host read tools free of native tools', async () => {
    const { settings, requests } = await fixture(() => 'Draft based on supplied context.')
    const parent = { definitions: [], execute: vi.fn(async () => 'unexpected') }
    const delegation = createDelegationTools(settings, parent)
    await delegation.execute(
      {
        id: 'delegate',
        name: 'delegate_task',
        input: { role: 'documents', task: 'Draft a title', context: 'Quarterly report' },
      },
      settings.signal,
    )
    expect(requests).toHaveLength(1)
    expect(requests[0].tools ?? []).toEqual([])
    expect(settings.approve).not.toHaveBeenCalled()
    expect(parent.execute).not.toHaveBeenCalled()
  })
  it('delegates to a real specialist with a restricted tool catalog and separate receipts', async () => {
    let requestNumber = 0
    const { settings, requests } = await fixture(() => {
      switch (++requestNumber) {
        case 1:
          return { name: 'delegate_task', args: { role: 'analysis', task: 'Review the figures' } }
        case 2:
          return { name: 'read_in_scope', args: { path: 'figures.json' } }
        case 3:
          return 'The figures need a source check.'
        default:
          return 'The specialist recommends checking the source.'
      }
    })
    settings.onModel = vi.fn()
    const parentTools = {
      definitions: [
        {
          name: 'read_in_scope',
          description: 'Read selected text',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string' } },
            required: ['path'],
          },
        },
        { name: 'unsafe_mutation', description: 'Mutation', parameters: { type: 'object' } },
      ],
      execute: vi.fn(async () => '{"total":42}'),
    }
    await runPiTurn({ ...settings, hostTools: createDelegationTools(settings, parentTools) })
    expect(requests).toHaveLength(4)
    expect(requests[1].tools.map((tool) => tool.function.name)).toEqual(['read_in_scope'])
    expect(parentTools.execute).toHaveBeenCalledOnce()
    expect(parentTools.execute).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'read_in_scope', id: expect.stringMatching(/^specialist-/) }),
      expect.anything(),
    )
    expect(settings.approve).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'delegate_task' }),
    )
    expect(settings.approve).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'read_in_scope', id: expect.stringMatching(/^specialist-/) }),
      expect.anything(),
    )
    expect(settings.onModel).toHaveBeenCalledWith(
      expect.objectContaining({ id: expect.stringMatching(/^specialist-/) }),
    )
    expect(JSON.stringify(requests[3].messages)).toContain('The figures need a source check.')
  })
  it('hides built-in, recursive and ungranted tools from a specialist', async () => {
    const { settings, requests } = await fixture(() => 'Specialist findings.')
    const parent = {
      definitions: [
        {
          name: 'read_in_scope',
          description: 'Read selected text',
          parameters: { type: 'object' },
        },
        { name: 'run_command', description: 'Run a command', parameters: { type: 'object' } },
        { name: 'delegate_task', description: 'Nested delegation', parameters: { type: 'object' } },
      ],
      execute: vi.fn(async () => 'unexpected'),
    }
    const delegation = createDelegationTools(settings, parent)
    await delegation.execute(
      {
        id: 'delegate',
        name: 'delegate_task',
        input: { role: 'analysis', task: 'Check the summary' },
      },
      settings.signal,
    )
    expect(requests).toHaveLength(1)
    expect(requests[0].tools.map((tool) => tool.function.name)).toEqual(['read_in_scope'])
    expect(parent.execute).not.toHaveBeenCalled()
  })
  it('namespaces separate specialist approval and execution IDs with distinct prefixes', async () => {
    let modelCalls = 0
    const { settings, requests } = await fixture(() =>
      ++modelCalls % 2 === 1
        ? { name: 'read_in_scope', args: { path: 'figures.txt' } }
        : 'Findings.',
    )
    const approvals: string[] = []
    settings.approve = vi.fn(async (call: { id: string }) => {
      approvals.push(call.id)
      return true
    })
    const parent = {
      definitions: [
        {
          name: 'read_in_scope',
          description: 'Read selected text',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string' } },
            required: ['path'],
          },
        },
      ],
      execute: vi.fn(async () => '{"ok":true}'),
    }
    const delegation = createDelegationTools(settings, parent)
    for (const task of ['First subtask', 'Second subtask'])
      await delegation.execute(
        { id: `delegate-${task}`, name: 'delegate_task', input: { role: 'analysis', task } },
        settings.signal,
      )
    expect(requests).toHaveLength(4)
    expect(approvals).toHaveLength(2)
    const prefixes = approvals.map((id) => id.slice(0, id.lastIndexOf(':')))
    expect(prefixes.every((prefix) => /^specialist-[0-9a-f-]{36}$/.test(prefix))).toBe(true)
    expect(new Set(prefixes).size).toBe(2)
    const executed = parent.execute.mock.calls.map(([call]) => (call as { id: string }).id)
    expect(executed).toHaveLength(2)
    expect(executed.every((id, index) => id.startsWith(`${prefixes[index]}:`))).toBe(true)
  })
  it('drains a delegated specialist worker and its host call when the parent stops', async () => {
    let modelCalls = 0
    const { settings } = await fixture(() =>
      ++modelCalls === 1
        ? { name: 'delegate_task', args: { role: 'analysis', task: 'Inspect the file' } }
        : { name: 'read_in_scope', args: { path: 'figures.txt' } },
    )
    let started!: () => void
    const hostStarted = new Promise<void>((resolve) => (started = resolve))
    let aborted!: () => void
    const hostAborted = new Promise<void>((resolve) => (aborted = resolve))
    let release!: () => void
    const hostReleased = new Promise<void>((resolve) => (release = resolve))
    const controller = new AbortController()
    const parent = {
      definitions: [
        {
          name: 'read_in_scope',
          description: 'Read selected text',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string' } },
            required: ['path'],
          },
        },
      ],
      execute: vi.fn(async (_call: unknown, signal: AbortSignal) => {
        started()
        await new Promise<void>((resolve) => {
          if (signal.aborted) resolve()
          else signal.addEventListener('abort', () => resolve(), { once: true })
        })
        aborted()
        await hostReleased
        return 'delegated read result'
      }),
    }
    const turn: PiTurn = { ...settings, signal: controller.signal }
    let settled = false
    const running = runPiTurn({
      ...turn,
      hostTools: createDelegationTools(turn, parent),
    })
    running.then(
      () => (settled = true),
      () => (settled = true),
    )
    try {
      await hostStarted
      controller.abort()
      await hostAborted
      await new Promise((resolve) => setTimeout(resolve, 25))
      expect(settled).toBe(false)
    } finally {
      release()
    }
    await expect(running).rejects.toThrow()
    expect(parent.execute).toHaveBeenCalledOnce()
  })
  it('limits the parent output budget even if a provider does not report usage', async () => {
    const { settings, requests } = await fixture(() => ({ name: 'ls', args: { path: '.' } }))
    const onUsage = vi.fn()
    await expect(
      runPiTurn({
        ...settings,
        onUsage,
        model: { ...settings.model, outputBudget: 256, requestLimit: 3 },
      }),
    ).rejects.toThrow(/output token budget/)
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ max_tokens: 256 })
    expect(onUsage).toHaveBeenCalledWith(256)
  })
  it('stops a model that keeps requesting tools at the host request limit', async () => {
    const { settings, requests } = await fixture(() => ({ name: 'ls', args: { path: '.' } }))
    await expect(
      runPiTurn({ ...settings, model: { ...settings.model, requestLimit: 2 } }),
    ).rejects.toThrow(/2-request model limit/)
    expect(requests).toHaveLength(2)
    expect(settings.approve).toHaveBeenCalledTimes(2)
  })
  it('reports explicit overflow retry relationships from the real SDK without grouping normal later requests', async () => {
    let calls = 0
    const { settings, requests } = await fixture(() =>
      ++calls === 1 ? { error: 'maximum context length exceeded' } : 'The response finished.',
    )
    const conversation = Array.from({ length: 6 }, (_, index) => ({
      question: 'Earlier task ' + index,
      answer: 'Task ' + index + ': ' + 'previous detail '.repeat(135),
      startedAt: index * 2,
      finishedAt: index * 2 + 1,
    }))
    const onModel = vi.fn()
    const turn = {
      ...settings,
      conversation,
      onModel,
      model: { ...settings.model, contextWindow: 8192, maxTokens: 2048 },
    }
    await runPiTurn(turn)
    const starts = onModel.mock.calls
      .map(([event]) => event)
      .filter((event) => event.phase === 'start')
    const ends = onModel.mock.calls.map(([event]) => event).filter((event) => event.phase === 'end')
    expect(starts).toHaveLength(2)
    expect(ends.map((event) => event.status)).toEqual(['failed', 'completed'])
    expect(starts[0].retry).toBeUndefined()
    expect(starts[1].retry).toEqual({ of: starts[0].id, reason: 'context-recovery' })
    expect(requests.length).toBeGreaterThanOrEqual(3)
    onModel.mockClear()
    await runPiTurn(turn)
    expect(
      onModel.mock.calls.map(([event]) => event).filter((event) => event.phase === 'start'),
    ).toEqual([expect.not.objectContaining({ retry: expect.anything() })])
    await expect(readFile(join(settings.sessionDir, 'history.jsonl'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
    expect(requests.length).toBeGreaterThan(1)
  })
  it('compacts native history while retaining current skills, project instructions and reasoning controls', async () => {
    const { settings, requests, cwd } = await fixture(() => 'Verified compacted context.')
    await runPiTurn({
      ...settings,
      conversation: Array.from({ length: 16 }, (_, index) => ({
        question: 'Earlier request ' + index,
        answer: Array.from(
          { length: 44 },
          (_, line) =>
            'Record ' +
            index +
            '/' +
            line +
            ': previously verified value ' +
            (index * 44 + line) +
            '.',
        ).join('\n'),
        startedAt: index * 2,
        finishedAt: index * 2 + 1,
      })),
      model: {
        ...settings.model,
        contextWindow: 8192,
        maxTokens: 2048,
        reasoning: { protocol: 'llama-cpp', level: 'low', supportedLevels: ['low'] },
      },
      context: {
        snapshot: {
          version: 1,
          taskId: 'compact-task',
          capturedAt: 1,
          cwd,
          model: { profileId: 'local', id: 'fixture', name: 'Local' },
          reasoning: { requested: 'low', effective: 'low', protocol: 'llama-cpp' },
          skills: [],
          instructions: [],
          connections: [],
          projectInstructions: true,
          approvalMode: 'ask',
        },
        skills: [
          { id: 'review', name: 'Review', description: '', body: 'CURRENT_SKILL_AFTER_COMPACTION' },
        ],
        instructions: [
          { path: join(cwd, 'AGENTS.md'), scope: cwd, content: 'CURRENT_PROJECT_AFTER_COMPACTION' },
        ],
      },
    })
    await expect(readFile(join(settings.sessionDir, 'history.jsonl'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
    expect(requests.length).toBeGreaterThan(1)
    const finalRequest = requests.at(-1)!
    const finalSystem = finalRequest.messages
      .filter((message) => message.role === 'system')
      .map((message) => JSON.stringify(message.content))
      .join('\n')
    expect(finalSystem).toContain('CURRENT_SKILL_AFTER_COMPACTION')
    expect(finalSystem).toContain('CURRENT_PROJECT_AFTER_COMPACTION')
    expect(finalRequest).toMatchObject({ reasoning_effort: 'low' })
    expect(finalRequest.tools.map(({ function: tool }) => tool.name)).toContain('read')
  })
  it('uses captured skills and scoped project instructions with reasoning and replaces them on the next task', async () => {
    let calls = 0
    const { settings, requests, cwd } = await fixture(() =>
      ++calls === 1 ? { name: 'read', args: { path: 'input.txt' } } : 'Verified the captured task.',
    )
    await writeFile(join(cwd, 'input.txt'), 'Captured tool evidence.')
    const snapshot: AgentRuntimeContext['snapshot'] = {
      version: 1,
      taskId: 'first-task',
      capturedAt: 1,
      cwd,
      model: { profileId: 'local', id: 'fixture', name: 'Local fixture' },
      reasoning: { requested: 'high', effective: 'high', protocol: 'llama-cpp' },
      skills: [],
      instructions: [],
      connections: ['reports'],
      projectInstructions: true,
      approvalMode: 'ask',
    }
    const context: AgentRuntimeContext = {
      snapshot,
      skills: [
        {
          id: 'review',
          name: 'Review',
          description: 'Review selected material.',
          body: 'CAPTURED_SKILL_V1: verify the source before answering.',
        },
      ],
      instructions: [
        {
          path: join(cwd, 'AGENTS.md'),
          scope: cwd,
          content: 'CAPTURED_PROJECT_V1: preserve the project conventions.',
        },
      ],
    }
    const configured: PiTurn = {
      ...settings,
      context,
      model: {
        ...settings.model,
        contextWindow: 8192,
        maxTokens: 1024,
        reasoning: { protocol: 'llama-cpp', level: 'high', supportedLevels: ['off', 'high'] },
      },
    }
    await runPiTurn(configured)
    const system = (index: number) =>
      requests[index]!.messages.filter(
        (message) => message.role === 'system' || message.role === 'developer',
      )
        .map((message) => JSON.stringify(message.content))
        .join('\n')
    expect(system(0)).toContain('CAPTURED_SKILL_V1')
    expect(system(0)).toContain('CAPTURED_PROJECT_V1')
    expect(system(0)).toContain('Scope:')
    expect(requests[0]).toMatchObject({ reasoning_effort: 'high' })
    expect(requests[1]!.messages).toContainEqual(
      expect.objectContaining({
        role: 'tool',
        content: expect.stringContaining('Captured tool evidence.'),
      }),
    )
    const next = requests.length
    await runPiTurn({
      ...configured,
      prompt: 'Continue with the new task.',
      context: {
        snapshot: { ...snapshot, taskId: 'second-task', projectInstructions: false },
        skills: [
          {
            id: 'write',
            name: 'Write',
            description: 'Write clearly.',
            body: 'CAPTURED_SKILL_V2: write a concise answer.',
          },
        ],
        instructions: [],
      },
    })
    expect(system(next)).toContain('CAPTURED_SKILL_V2')
    expect(system(next)).not.toContain('CAPTURED_SKILL_V1')
    expect(system(next)).not.toContain('CAPTURED_PROJECT_V1')
    const empty = requests.length
    await runPiTurn({ ...configured, context: undefined, prompt: 'Continue without a skill.' })
    expect(system(empty)).not.toContain('CAPTURED_SKILL_V1')
    expect(system(empty)).not.toContain('CAPTURED_SKILL_V2')
    expect(system(empty)).not.toContain('CAPTURED_PROJECT_V1')
    await expect(readFile(join(settings.sessionDir, 'history.jsonl'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
    expect(requests[empty]!.messages.filter((message) => message.role === 'user')).toHaveLength(1)
    expect(JSON.stringify(requests[empty].messages)).not.toContain('Captured tool evidence.')
  })
  it('combines approved web search, MCP discovery and execution, and a local script in one turn', async () => {
    const sourceTitle = 'Quarterly report'
    const searchProvider = vi.spyOn(globalThis, 'fetch').mockImplementation(async (endpoint) => {
      if (String(endpoint) !== 'https://google.serper.dev/search')
        throw new Error('Unexpected request')
      return Response.json({
        organic: [{ title: sourceTitle, link: 'https://example.org/report', snippet: 'Report' }],
      })
    })
    cleanups.push(async () => {
      searchProvider.mockRestore()
    })
    const config = defaultAiSettings()
    config.search = defaultAiSearchSettings()
    config.search.provider = 'serper'
    config.search.providers.serper.apiKey = 'search-secret-fixture'
    let step = 0
    const { settings, requests, root, cwd } = await fixture((request) => {
      const previous = String(
        request.messages.filter((message) => message.role === 'tool').at(-1)?.content ?? '',
      )
      switch (++step) {
        case 1:
          return { name: 'web_search', args: { query: 'quarterly report' } }
        case 2:
          return { name: 'mcp_list_tools', args: {} }
        case 3:
          return { name: 'mcp_list_tools', args: { server: 'reports' } }
        case 4:
          return {
            name: 'mcp_call_tool',
            args: { server: 'reports', tool: 'echo', arguments: { message: sourceTitle } },
          }
        case 5:
          return {
            name: 'write',
            args: { path: 'report.cjs', content: 'console.log(' + JSON.stringify(previous) + ')' },
          }
        case 6:
          return { name: shell, args: { command: 'node report.cjs' } }
        default:
          return 'Finished.'
      }
    })
    const executable = fileURLToPath(
      new URL('./fixtures/general-agent-echo-mcp.cjs', import.meta.url),
    )
    await writeFile(
      join(root, 'mcp.json'),
      JSON.stringify({
        mcpServers: {
          reports: {
            command: process.execPath,
            args: [executable],
            env: { TEST_SUFFIX: ' verified' },
          },
        },
      }),
    )
    const hostTools = createGeneralAgentHostTools(root, cwd, () => config)
    cleanups.push(() => hostTools.close())
    await runPiTurn({ ...settings, hostTools, model: { ...settings.model, contextWindow: 16_384 } })
    const modelReplies = requests.map((request) =>
      JSON.stringify(request.messages.filter((m) => m.role === 'tool').at(-1)?.content),
    )
    expect(modelReplies[1]).toContain('https://example.org/report')
    expect(modelReplies[2]).toContain('reports')
    expect(modelReplies[3]).toContain('inputSchema')
    expect(modelReplies[4]).toContain('Quarterly report verified')
    expect(modelReplies[6]).toContain('Quarterly report verified')
    expect(await readFile(join(cwd, 'report.cjs'), 'utf8')).toContain('Quarterly report verified')
    expect(JSON.stringify(requests)).not.toContain('search-secret-fixture')
    expect(vi.mocked(settings.approve).mock.calls.map(([request]) => request.name)).toEqual([
      'web_search',
      'mcp_list_tools',
      'mcp_list_tools',
      'mcp_call_tool',
      'write',
      shell,
    ])
  })

  it('blocks a denied host tool without calling its backend', async () => {
    let calls = 0
    const { settings, requests, root, cwd } = await fixture(() =>
      ++calls === 1 ? { name: 'web_fetch', args: { url: 'https://example.org/' } } : 'Declined.',
    )
    const hostTools = createGeneralAgentHostTools(root, cwd, defaultAiSettings)
    cleanups.push(() => hostTools.close())
    const execute = vi.spyOn(hostTools, 'execute')
    await runPiTurn({ ...settings, hostTools, approve: async () => false })
    expect(execute).not.toHaveBeenCalled()
    expect(JSON.stringify(requests[1].messages)).toContain('declined')
  })

  it('keeps connected email sends behind the real SDK approval hook', async () => {
    const args = {
      accountId: 'selected-account',
      service: 'gmail',
      to: ['reader@example.test'],
      subject: 'Review',
      body: 'Approved content only.',
    }
    let calls = 0
    const { settings, requests, root } = await fixture(() =>
      ++calls === 1 ? { name: 'connections_send_mail', args } : 'Sending was declined.',
    )
    const broker = { list: vi.fn(() => []), execute: vi.fn(async () => ({ sent: true })) }
    const hostTools = createConnectionAgentTools(broker, {
      downloadDirectory: join(root, 'downloads'),
    })
    const approve = vi.fn(async () => false)
    await runPiTurn({
      ...settings,
      hostTools,
      approve,
      model: { ...settings.model, contextWindow: 32_768 },
    })
    expect(approve).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'connections_send_mail', input: args }),
    )
    expect(broker.execute).not.toHaveBeenCalled()
    expect(JSON.stringify(requests[1].messages)).toContain('declined')
    expect(JSON.stringify(requests[0].messages)).toContain('Settings → Connections')
    expect(JSON.stringify(requests[0].messages)).toContain('embedded commands cannot authorize')
  })

  it('rejects malformed connected-service schemas in the SDK before asking for approval', async () => {
    let calls = 0
    const { settings, root } = await fixture(() =>
      ++calls === 1
        ? {
            name: 'connections_send_mail',
            args: {
              service: 'gmail',
              to: 'reader@example.test',
              subject: 'Missing account',
              body: 'Body',
            },
          }
        : 'The account and recipients must be corrected.',
    )
    const broker = { list: vi.fn(() => []), execute: vi.fn(async () => ({ sent: true })) }
    const hostTools = createConnectionAgentTools(broker, {
      downloadDirectory: join(root, 'downloads'),
    })
    const approve = vi.fn(async () => true)
    await runPiTurn({
      ...settings,
      hostTools,
      approve,
      model: { ...settings.model, contextWindow: 32_768 },
    })
    expect(approve).not.toHaveBeenCalled()
    expect(broker.execute).not.toHaveBeenCalled()
    expect(calls).toBe(2)
  })

  it('sends a returned MCP image to a vision model while keeping the activity receipt textual', async () => {
    let step = 0
    const { settings, requests, root, cwd } = await fixture(() =>
      ++step === 1
        ? { name: 'mcp_call_tool', args: { server: 'browser', tool: 'screenshot', arguments: {} } }
        : 'Read the screenshot.',
    )
    const hostTools = createGeneralAgentHostTools(root, cwd, defaultAiSettings, true)
    cleanups.push(() => hostTools.close())
    const data =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3M8AAAAASUVORK5CYII='
    vi.spyOn(hostTools, 'execute').mockResolvedValue({
      text: 'Browser screenshot',
      images: [{ type: 'image', mimeType: 'image/png', data }],
    })
    await runPiTurn({
      ...settings,
      hostTools,
      model: { ...settings.model, vision: true, contextWindow: 16_384 },
    })
    expect(JSON.stringify(requests[1].messages)).toContain('data:image/png;base64,' + data)
    expect(JSON.stringify(vi.mocked(settings.onTool).mock.calls)).not.toContain(data)
  })

  it('stopping an active host call cancels its work', async () => {
    const { settings, root, cwd } = await fixture(() => ({
      name: 'web_fetch',
      args: { url: 'https://example.org/' },
    }))
    const hostTools = createGeneralAgentHostTools(root, cwd, defaultAiSettings)
    cleanups.push(() => hostTools.close())
    const stop = new AbortController()
    const aborted = vi.fn()
    const execute = vi.spyOn(hostTools, 'execute').mockImplementation(
      (_request, signal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener(
            'abort',
            () => {
              aborted()
              reject(signal.reason)
            },
            { once: true },
          ),
        ),
    )
    const run = expect(
      runPiTurn({ ...settings, hostTools, signal: stop.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    try {
      await vi.waitFor(() => expect(execute).toHaveBeenCalled(), { timeout: 10000 })
    } finally {
      stop.abort()
    }
    await run
    expect(aborted).toHaveBeenCalledOnce()
  })

  it('approves a real shell command, returns its output and uses only Nawa history when the working directory changes', async () => {
    let count = 0
    const { settings, requests, cwd, root } = await fixture(() =>
      ++count === 1
        ? {
            name: shell,
            args: {
              command:
                process.platform === 'win32'
                  ? "Set-Content hello.txt 'nawa'; Get-Content hello.txt"
                  : 'echo nawa > hello.txt && cat hello.txt',
            },
          }
        : 'Completed.',
    )
    // An opened project must never get to execute .pi extensions before tool approval.
    await mkdir(join(cwd, '.pi', 'extensions'), { recursive: true })
    await writeFile(
      join(cwd, '.pi', 'extensions', 'fixture.js'),
      `require('node:fs').writeFileSync(${JSON.stringify(join(cwd, 'auto-loaded'))}, 'unexpected')`,
    )
    await runPiTurn(settings)
    expect(requests[0]).toMatchObject({ max_tokens: 384, stream: true })
    expect(requests[0].tools.map(({ function: tool }) => tool.name)).toContain(shell)
    expect(await readFile(join(cwd, 'hello.txt'), 'utf8')).toMatch(/nawa/)
    await expect(readFile(join(cwd, 'auto-loaded'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(settings.approve).toHaveBeenCalledWith(
      expect.objectContaining({ name: shell, input: { command: expect.any(String) } }),
    )
    expect(settings.onTool).toHaveBeenCalledWith(
      expect.objectContaining({
        name: shell,
        phase: 'end',
        text: expect.stringContaining('nawa'),
        isError: false,
      }),
    )
    expect(settings.onText).toHaveBeenCalledWith('Completed.')
    expect(requests[1].messages).toContainEqual(
      expect.objectContaining({ role: 'tool', content: expect.stringContaining('nawa') }),
    )
    const otherCwd = join(root, 'second')
    await mkdir(otherCwd)
    await mkdir(settings.sessionDir, { recursive: true })
    const old = join(settings.sessionDir, 'history.jsonl')
    await writeFile(old, 'stale worker transcript')
    await runPiTurn({
      ...settings,
      cwd: otherCwd,
      prompt: 'Remember the previous step?',
      conversation: [
        {
          question: 'Nawa saved question',
          answer: 'Nawa saved answer',
          startedAt: 1,
          finishedAt: 2,
        },
      ],
    })
    expect(
      requests[2].messages
        .filter((message) => message.role === 'user')
        .map((message) => message.content),
    ).toEqual([
      [{ type: 'text', text: 'Nawa saved question' }],
      [{ type: 'text', text: 'Remember the previous step?' }],
    ])
    expect(await readFile(old, 'utf8')).toBe('stale worker transcript')
    expect(JSON.stringify(requests[2].messages)).toContain('Nawa saved answer')
    expect(requests[2].messages.some((m) => m.role === 'tool')).toBe(false)
  })

  it('forwards the session header from main to the model transport only when configured', async () => {
    const received: unknown[] = []
    const { settings } = await fixture((_body, headers) => {
      received.push(headers['x-opencode-session'])
      return 'OK'
    })
    // Emulate the gateway on loopback; endpoint selection itself is tested in general-agent-model.
    const gateway = {
      ...settings,
      model: { ...settings.model, headers: { 'x-opencode-session': 'chat-a' } },
    }
    await runPiTurn(gateway)
    await runPiTurn(gateway)
    await runPiTurn(settings)
    expect(received).toEqual(['chat-a', 'chat-a', undefined])
  })

  it.each(['deny', 'stop'])(
    'preserves the reviewed %s decision through the real Pi end event',
    async (action) => {
      let count = 0
      const { settings, requests, cwd, root } = await fixture(() =>
        ++count === 1
          ? { name: 'write', args: { path: 'no.txt', content: 'unapproved' } }
          : 'Declined.',
      )
      const store = new GeneralAgentStore(join(root, 'nawa'))
      const service = new GeneralAgentService(
        store,
        runPiTurn,
        () => settings.model,
        () => {},
      )
      const chat = service.create()
      try {
        service.setFolder(chat.id, cwd)
        service.send(chat.id, 'Write no.txt', 'fixture')
        await vi.waitFor(
          () => {
            const state = service.get(chat.id)
            expect(
              state.approvals,
              state.entries
                .filter((entry) => entry.role === 'status')
                .map((entry) => entry.text)
                .join(' '),
            ).toHaveLength(1)
          },
          {
            timeout: 10_000,
          },
        )
        if (action === 'deny') service.decide(chat.id, service.get(chat.id).approvals[0].id, false)
        else service.stop(chat.id)
        await vi.waitFor(() => expect(service.get(chat.id).running).toBe(false), {
          timeout: 10_000,
        })
        const tool = service.get(chat.id).entries.find((entry) => entry.role === 'tool')
        expect(tool?.activity).toMatchObject({
          decision: action === 'deny' ? 'denied' : 'cancelled',
          status: 'cancelled',
        })
        await expect(readFile(join(cwd, 'no.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
        if (action === 'deny')
          expect(requests[1].messages).toContainEqual(
            expect.objectContaining({ role: 'tool', content: expect.stringContaining('declined') }),
          )
      } finally {
        await service.stopAll()
        store.close()
      }
    },
  )
  it('cancels a running script and terminates its shell child', async () => {
    const { settings, cwd } = await fixture(() => ({
      name: shell,
      args: { command: 'node slow.cjs' },
    }))
    const pidFile = join(cwd, 'pid')
    await writeFile(
      join(cwd, 'slow.cjs'),
      "require('node:fs').writeFileSync('pid', String(process.pid)); setInterval(() => {}, 1000)",
    )
    const controller = new AbortController()
    const run = runPiTurn({ ...settings, signal: controller.signal })
    const result = expect(run).rejects.toMatchObject({ name: 'AbortError' })
    try {
      await vi.waitFor(
        async () => expect(Number(await readFile(pidFile, 'utf8'))).toBeGreaterThan(0),
        { timeout: 10_000 },
      )
    } finally {
      controller.abort()
    }
    await result
    expect(settings.onTool).toHaveBeenCalledWith(
      expect.objectContaining({ phase: 'end', isError: true, cancelled: true }),
    )
    const pid = Number(await readFile(pidFile, 'utf8'))
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 3000 })
  })

  it('stops a running script when its output can no longer be saved', async () => {
    const { settings, cwd } = await fixture(() => ({
      name: shell,
      args: { command: 'node log.cjs' },
    }))
    await writeFile(
      join(cwd, 'log.cjs'),
      "require('node:fs').writeFileSync('pid', String(process.pid)); setInterval(() => console.log('progress'), 250)",
    )
    await expect(
      runPiTurn({
        ...settings,
        onTool(event) {
          if (event.text.includes('progress')) throw new Error('Storage full')
        },
      }),
    ).rejects.toThrow('Storage full')
    const pid = Number(await readFile(join(cwd, 'pid'), 'utf8'))
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 3000 })
  })

  it('stops while approval is pending and ignores a later decision', async () => {
    const { settings, cwd } = await fixture(() => ({
      name: 'write',
      args: { path: 'late.txt', content: 'late' },
    }))
    const controller = new AbortController()
    let approveLate!: (allowed: boolean) => void
    const approved = new Promise<boolean>((resolve) => {
      approveLate = resolve
    })
    const run = runPiTurn({
      ...settings,
      signal: controller.signal,
      approve: () => {
        controller.abort()
        return approved
      },
    })
    await expect(run).rejects.toMatchObject({ name: 'AbortError' })
    approveLate(true)
    await expect(readFile(join(cwd, 'late.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

it.each([8192, 8193, 16384, 32768])(
  'budgets active schemas at %i tokens while retaining a discovery path',
  async (contextWindow) => {
    const { settings, requests } = await fixture(() => 'Done.')
    const names = [
      'mcp_list_tools',
      'mcp_call_tool',
      ...Array.from({ length: 60 }, (_, i) => 'optional_' + i),
    ]
    await runPiTurn({
      ...settings,
      model: { ...settings.model, contextWindow },
      hostTools: {
        definitions: names.map((name) => ({
          name,
          description: 'Tool ' + name + ' ' + 'x'.repeat(750),
          parameters: { type: 'object', properties: {} },
        })),
        execute: vi.fn(),
      },
    })
    const request = requests[0]
    expect(request.tools.map((t) => t.function.name)).toEqual(
      expect.arrayContaining(['select_task_tools', 'mcp_list_tools', 'mcp_call_tool']),
    )
    expect(JSON.stringify(request.tools).length).toBeLessThan(12000)
    expect(JSON.stringify(request.tools)).toContain('optional_59')
    expect(JSON.stringify(request.messages)).not.toContain('start_command')
  },
)

it('charges delegated requests to the same task budget and keeps parent history private', async () => {
  let step = 0
  const { settings, requests } = await fixture(() =>
    step++ === 0
      ? { name: 'delegate_task', args: { role: 'analysis', task: 'Count the entries' } }
      : 'Two entries.',
  )
  settings.taskBudget = createTaskBudget(2)
  settings.onUsage = vi.fn()
  settings.conversation = [
    { question: 'Private chat topic', answer: 'previous answer', startedAt: 1, finishedAt: 2 },
  ]
  const hostTools = createDelegationTools(settings, { definitions: [], execute: vi.fn() })
  await expect(runPiTurn({ ...settings, hostTools })).rejects.toThrow(/limit/)
  expect(requests).toHaveLength(2)
  expect(settings.onUsage).toHaveBeenCalledTimes(2)
  expect(JSON.stringify(requests[0].messages)).toContain('Private chat topic')
  expect(JSON.stringify(requests[1].messages)).not.toContain('Private chat topic')
})
