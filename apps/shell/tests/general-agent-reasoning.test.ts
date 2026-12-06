import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiReasoningProtocol, AiReasoningSelection } from '@nawa/ai-provider'
import { runPiTurn, type PiModel, type PiTurn } from '../src/main/general-agent/pi'

vi.mock('../src/main/general-agent/pi-worker.mjs?asset', () => ({
  default: fileURLToPath(new URL('../src/main/general-agent/pi-worker.mjs', import.meta.url)),
}))
const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
})

interface CapturedRequest {
  reasoning_effort?: string
  reasoning?: { effort?: string }
  thinking_budget_tokens?: number
  max_tokens?: number
  max_output_tokens?: number
  tools?: unknown[]
  thinking?: { type: string; budget_tokens?: number }
  output_config?: { effort?: string }
  generationConfig?: { thinkingConfig?: { thinkingBudget?: number; thinkingLevel?: string } }
}

function reply(api: PiModel['api'], res: ServerResponse) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  if (api === 'openai-responses') {
    const message = {
      type: 'message',
      id: 'msg_1',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text: 'Done.', annotations: [] }],
    }
    const response = {
      id: 'response_1',
      model: 'fixture',
      status: 'completed',
      output: [message],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    }
    const events = [
      { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
      { type: 'response.output_item.added', output_index: 0, item: { ...message, content: [] } },
      {
        type: 'response.output_text.delta',
        output_index: 0,
        item_id: 'msg_1',
        content_index: 0,
        delta: 'Done.',
      },
      { type: 'response.output_item.done', output_index: 0, item: message },
      { type: 'response.completed', response },
    ]
    for (const event of events)
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  } else if (api === 'anthropic-messages') {
    const events = [
      {
        type: 'message_start',
        message: {
          id: 'msg_test',
          type: 'message',
          role: 'assistant',
          model: 'fixture',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 0 },
        },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Done.' } },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: 1 },
      },
      { type: 'message_stop' },
    ]
    for (const event of events)
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  } else if (api === 'google-generative-ai') {
    res.write(
      `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } })}\n\n`,
    )
  } else {
    for (const [delta, finish_reason] of [
      [{ role: 'assistant', content: 'Done.' }, null],
      [{}, 'stop'],
    ])
      res.write(
        `data: ${JSON.stringify({ id: 'fixture', model: 'fixture', object: 'chat.completion.chunk', created: 1, choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
      )
    res.write('data: [DONE]\n\n')
  }
  res.end()
}

async function run(
  api: PiModel['api'],
  protocol: AiReasoningProtocol,
  level: AiReasoningSelection,
) {
  const root = await mkdtemp(join(tmpdir(), 'nawa-reasoning-'))
  const cwd = join(root, 'work')
  await mkdir(cwd)
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const bodies: CapturedRequest[] = []
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    bodies.push(JSON.parse(Buffer.concat(chunks).toString()))
    reply(api, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test server')
  const turn: PiTurn = {
    cwd,
    sessionDir: join(root, 'session'),
    prompt: 'Reply Done.',
    model: {
      id: 'fixture',
      api,
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      apiKey: 'fixture-key',
      contextWindow: 8192,
      maxTokens: 2048,
      maxTokensField: 'max_tokens',
      local: true,
      reasoning: { protocol, level, supportedLevels: ['off', 'low', 'medium', 'high'] },
    },
    signal: AbortSignal.timeout(15000),
    approve: async () => true,
    onText: vi.fn(),
    onTool: vi.fn(),
  }
  await runPiTurn(turn)
  expect(turn.onText).toHaveBeenCalledWith('Done.')
  expect(bodies).toHaveLength(1)
  return bodies[0]!
}

describe('reasoning settings at the real Pi request boundary', () => {
  it.each(['default', 'off', 'high'] as const)(
    'preserves Responses API reasoning %s',
    async (level) => {
      const body = await run('openai-responses', 'openai-effort', level)
      if (level === 'default') expect(body.reasoning).toBeUndefined()
      else expect(body.reasoning?.effort).toBe(level === 'off' ? 'none' : level)
      expect(body.max_output_tokens).toBeLessThanOrEqual(2048)
    },
  )
  it.each(['none', 'openai-effort', 'llama-cpp'] as const)(
    'preserves endpoint default for %s',
    async (protocol) => {
      const body = await run('openai-completions', protocol, 'default')
      expect(body).not.toHaveProperty('reasoning_effort')
      expect(body).not.toHaveProperty('thinking_budget_tokens')
      expect(body.tools!.length).toBeGreaterThan(0)
      expect(body.max_tokens).toBeLessThanOrEqual(2048)
    },
  )
  it.each(['off', 'low', 'medium', 'high'] as const)(
    'transmits explicit OpenAI reasoning %s',
    async (level) => {
      const body = await run('openai-completions', 'openai-effort', level)
      expect(body.reasoning_effort).toBe(level === 'off' ? 'none' : level)
      expect(body).not.toHaveProperty('thinking_budget_tokens')
      expect(body.tools!.length).toBeGreaterThan(0)
    },
  )
  it('bounds llama.cpp thinking while keeping answer and tool-call output room', async () => {
    const body = await run('openai-completions', 'llama-cpp', 'high')
    expect(body.reasoning_effort).toBe('high')
    expect(body.thinking_budget_tokens).toBeGreaterThan(0)
    expect(body.thinking_budget_tokens).toBeLessThan(body.max_tokens)
    expect(body.max_tokens).toBeLessThanOrEqual(2048)
  })
  it.each(['anthropic', 'anthropic-adaptive'] as const)(
    'preserves Anthropic endpoint default for %s',
    async (protocol) => {
      const body = await run('anthropic-messages', protocol, 'default')
      expect(body).not.toHaveProperty('thinking')
      expect(body.output_config?.effort).toBeUndefined()
      expect(body.max_tokens).toBe(2048)
    },
  )
  it('sends explicit Anthropic budget and adaptive settings without expanding output limits', async () => {
    const budget = await run('anthropic-messages', 'anthropic', 'low')
    expect(budget.thinking).toMatchObject({ type: 'enabled', budget_tokens: 1024 })
    expect(budget.max_tokens).toBe(2048)
    const adaptive = await run('anthropic-messages', 'anthropic-adaptive', 'high')
    expect(adaptive.thinking).toMatchObject({ type: 'adaptive' })
    expect(adaptive.output_config?.effort).toBe('high')
    expect(adaptive.max_tokens).toBe(2048)
  })
  it.each(['anthropic', 'anthropic-adaptive'] as const)(
    'disables Anthropic thinking explicitly for %s',
    async (protocol) => {
      const body = await run('anthropic-messages', protocol, 'off')
      expect(body.thinking).toEqual({ type: 'disabled' })
      expect(body.output_config?.effort).toBeUndefined()
    },
  )
  it('distinguishes Google budget off from endpoint default', async () => {
    const body = await run('google-generative-ai', 'google', 'off')
    expect(body.generationConfig?.thinkingConfig).toEqual({ thinkingBudget: 0 })
  })
  it('preserves Google endpoint default and sends its configured budget or level', async () => {
    const defaults = await run('google-generative-ai', 'google', 'default')
    expect(defaults.generationConfig?.thinkingConfig).toBeUndefined()
    const budget = await run('google-generative-ai', 'google', 'low')
    expect(budget.generationConfig?.thinkingConfig?.thinkingBudget).toBe(1024)
    const level = await run('google-generative-ai', 'google-level', 'high')
    expect(level.generationConfig?.thinkingConfig?.thinkingLevel).toBe('HIGH')
  })
})
