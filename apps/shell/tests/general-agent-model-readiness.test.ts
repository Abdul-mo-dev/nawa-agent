import { createServer } from 'node:http'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  defaultAiSettings,
  modelCapabilityIdentity,
  type AiGeneralAgentTest,
  type AiSettings,
} from '@nawa/ai-provider'
import {
  GENERAL_AGENT_TEST_MAX_AGE,
  PI_READINESS_ADAPTER,
  generalAgentModelFingerprint,
  inspectGeneralAgentReadiness,
  testGeneralAgentModel,
} from '../src/main/general-agent/model-readiness'
import { generalAgentModel } from '../src/main/general-agent/model'

vi.mock('../src/main/general-agent/pi-worker.mjs?asset', () => ({
  default: fileURLToPath(new URL('../src/main/general-agent/pi-worker.mjs', import.meta.url)),
}))

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
})
type Request = {
  model: string
  max_tokens?: number
  reasoning_effort?: string
  messages: { role: string; content: unknown }[]
  tools: {
    function: { name: string; parameters: { properties: { nonce?: { enum?: string[] } } } }
  }[]
}
type Reply = string | { name: string; input: Record<string, unknown> } | { error: string }
async function fixture(reply: (request: Request, index: number) => Reply) {
  const requests: Request[] = []
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = []
    for await (const part of req) parts.push(part)
    const request = JSON.parse(Buffer.concat(parts).toString()) as Request
    requests.push(request)
    const value = reply(request, requests.length)
    if (typeof value !== 'string' && 'error' in value) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: value.error, type: 'invalid_request_error' } }))
      return
    }
    const text = typeof value === 'string'
    const delta = text
      ? { role: 'assistant', content: value }
      : {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: `call_${requests.length}`,
              type: 'function',
              function: { name: value.name, arguments: JSON.stringify(value.input) },
            },
          ],
        }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const [part, finish_reason] of [
      [delta, null],
      [{}, text ? 'stop' : 'tool_calls'],
    ])
      res.write(
        `data: ${JSON.stringify({ id: 'fixture', model: request.model, object: 'chat.completion.chunk', created: 1, choices: [{ index: 0, delta: part, finish_reason }] })}\n\n`,
      )
    res.end('data: [DONE]\n\n')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const { port } = server.address() as { port: number }
  const settings = defaultAiSettings()
  settings.provider = 'custom'
  settings.providers.custom = {
    model: 'readiness-fixture',
    apiKey: 'secret-readiness-test-key',
    baseUrl: `http://127.0.0.1:${port}/v1`,
    policy: {
      contextTokens: 16384,
      outputTokens: 1024,
      outputField: 'max_tokens',
      reasoning: { protocol: 'llama-cpp', levels: ['off'], defaultLevel: 'off' },
    },
  }
  return { settings, requests }
}
const toolCall = (request: Request) => {
  const tool = request.tools.find((tool) => tool.function.name === 'nawa_general_agent_check')!
  return {
    name: tool.function.name,
    input: { nonce: tool.function.parameters.properties.nonce!.enum![0] },
  }
}
const receipt = (request: Request) =>
  JSON.stringify(request.messages.findLast((message) => message.role === 'tool')?.content).match(
    /VERIFIED_[a-f0-9]+/,
  )?.[0] ?? 'no-receipt'

describe('explicit General Agent model check through the installed Pi worker', () => {
  it('requires the host-issued receipt, uses the selected configuration and creates no conversation history', async () => {
    const { settings, requests } = await fixture((request, index) =>
      index === 1 ? toolCall(request) : receipt(request),
    )
    const result = await testGeneralAgentModel(settings)
    expect(result).toMatchObject({
      status: 'passed',
      route: 'pi',
      connection: 'responded',
      adapter: PI_READINESS_ADAPTER,
      runtime: { kind: 'external' },
    })
    expect(requests).toHaveLength(2)
    expect(requests[0]).toMatchObject({
      model: 'readiness-fixture',
      max_tokens: 1024,
      reasoning_effort: 'none',
    })
    expect(JSON.stringify(result)).not.toContain('secret-readiness-test-key')
    expect(JSON.stringify(result)).not.toContain('VERIFIED_')
  })
  it('does not pass when the model calls the tool but ignores its result', async () => {
    const { settings } = await fixture((request, index) =>
      index === 1 ? toolCall(request) : 'The test succeeded.',
    )
    expect(await testGeneralAgentModel(settings)).toMatchObject({
      status: 'failed',
      reason: 'tool-result',
      connection: 'responded',
    })
  })
  it('blocks non-probe tools before they execute and never grants the test access to user files', async () => {
    const path = join(process.cwd(), 'readiness-must-never-create.txt')
    const { settings } = await fixture(() => ({
      name: 'write',
      input: { path, content: 'forbidden' },
    }))
    expect(await testGeneralAgentModel(settings)).toMatchObject({
      status: 'failed',
      reason: 'tool-call',
    })
    await expect(access(path)).rejects.toThrow()
  })
  it('reports operational errors without changing either route’s capability policy', async () => {
    const { settings } = await fixture(() => ({ error: 'The server is unavailable.' }))
    const before = structuredClone(settings)
    expect(await testGeneralAgentModel(settings)).toMatchObject({
      status: 'error',
      reason: 'request-failed',
    })
    expect(settings).toEqual(before)
  })
  it('does not start a worker for unsupported CLI routes, cancellation or invalid settings', async () => {
    const settings = defaultAiSettings(),
      run = vi.fn()
    settings.provider = 'codex'
    expect(await testGeneralAgentModel(settings, { run })).toMatchObject({ status: 'unsupported' })
    settings.provider = 'custom'
    settings.providers.custom = { model: 'local', apiKey: '', baseUrl: 'http://127.0.0.1:8080/v1' }
    expect(
      await testGeneralAgentModel(settings, { run, signal: AbortSignal.abort() }),
    ).toMatchObject({ status: 'error', reason: 'cancelled' })
    settings.providers.custom.model = ''
    expect(await testGeneralAgentModel(settings, { run })).toMatchObject({
      status: 'error',
      reason: 'configuration',
    })
    expect(run).not.toHaveBeenCalled()
  })
  it('cleans the isolated working directory after a timed-out worker', async () => {
    const { settings } = await fixture(() => 'unused')
    let path = ''
    const result = await testGeneralAgentModel(settings, {
      timeoutMs: 30,
      run: async (turn) => {
        path = turn.cwd
        await new Promise<void>((resolve) => {
          turn.signal.addEventListener('abort', () => resolve(), { once: true })
        })
        turn.signal.throwIfAborted()
      },
    })
    expect(result).toMatchObject({ status: 'error', reason: 'timeout' })
    await expect(access(path)).rejects.toThrow()
  })
  it('honors cancellation while managed file metadata is unavailable, before starting Pi', async () => {
    const { settings } = await fixture(() => 'unused')
    const controller = new AbortController(),
      run = vi.fn()
    const result = testGeneralAgentModel(settings, {
      run,
      signal: controller.signal,
      runtime: () => new Promise(() => {}),
    })
    controller.abort()
    expect(await result).toMatchObject({ status: 'error', reason: 'cancelled' })
    expect(run).not.toHaveBeenCalled()
  })
})

function observedSettings(): { settings: AiSettings; test: AiGeneralAgentTest } {
  const settings = defaultAiSettings()
  settings.provider = 'custom'
  settings.providers.custom = { model: 'local', apiKey: '', baseUrl: 'http://127.0.0.1:8080/v1' }
  const test: AiGeneralAgentTest = {
    version: 1,
    route: 'pi',
    adapter: PI_READINESS_ADAPTER,
    identity: modelCapabilityIdentity('custom', settings.providers.custom),
    configurationFingerprint: generalAgentModelFingerprint(generalAgentModel(settings, '', 'test')),
    at: 100000,
    status: 'passed',
    connection: 'responded',
    runtime: { kind: 'external' },
  }
  settings.providers.custom.policy = { generalAgentTest: test }
  return { settings, test }
}
describe('passive readiness freshness', () => {
  it('binds the actual legacy output cap even without a saved model profile', async () => {
    const { settings, test } = observedSettings()
    settings.maxOutputTokens = 1024
    test.configurationFingerprint = generalAgentModelFingerprint(
      generalAgentModel(settings, '', 'probe'),
    )
    expect(await inspectGeneralAgentReadiness(settings, { now: () => 100001 })).toMatchObject({
      status: 'passed',
    })
    settings.maxOutputTokens = 2048
    expect(await inspectGeneralAgentReadiness(settings, { now: () => 100001 })).toMatchObject({
      status: 'stale',
      staleReason: 'configuration',
    })
  })
  it('binds opaque query routing without persisting query secrets or fragments', async () => {
    const { settings, test } = observedSettings()
    settings.providers.custom.baseUrl += '?x=secret-routing&sig=secret-signature#secret-fragment'
    test.identity = modelCapabilityIdentity('custom', settings.providers.custom)
    test.configurationFingerprint = generalAgentModelFingerprint(
      generalAgentModel(settings, '', 'probe'),
    )
    expect(JSON.stringify(test)).not.toContain('secret-')
    expect(await inspectGeneralAgentReadiness(settings, { now: () => 100001 })).toMatchObject({
      status: 'passed',
    })
    settings.providers.custom.baseUrl = settings.providers.custom.baseUrl.replace(
      'secret-routing',
      'changed-routing',
    )
    expect(await inspectGeneralAgentReadiness(settings, { now: () => 100001 })).toMatchObject({
      status: 'stale',
      staleReason: 'configuration',
    })
  })
  it('distinguishes unknown and current observations without starting a worker or endpoint probe', async () => {
    const { settings } = observedSettings(),
      run = vi.fn()
    expect(await inspectGeneralAgentReadiness(settings, { now: () => 100001, run })).toMatchObject({
      status: 'passed',
      test: { runtime: { kind: 'external' } },
    })
    delete settings.providers.custom.policy!.generalAgentTest
    expect(await inspectGeneralAgentReadiness(settings, { run })).toEqual({ status: 'untested' })
    expect(run).not.toHaveBeenCalled()
  })
  it.each(['context', 'output', 'reasoning', 'adapter', 'runtime', 'age'] as const)(
    'invalidates a prior observation when %s changes',
    async (change) => {
      const { settings, test } = observedSettings()
      const options = {
        now: () => 100001,
        runtime: async (): Promise<AiGeneralAgentTest['runtime']> => ({ kind: 'external' }),
      }
      if (change === 'context') settings.providers.custom.policy!.contextTokens = 32768
      if (change === 'output') settings.providers.custom.policy!.outputTokens = 2048
      if (change === 'reasoning')
        settings.providers.custom.policy!.reasoning = {
          protocol: 'llama-cpp',
          levels: ['low'],
          defaultLevel: 'low',
        }
      if (change === 'adapter') test.adapter = 'previous-adapter'
      if (change === 'runtime')
        options.runtime = async () => ({ kind: 'managed', fingerprint: 'a'.repeat(64) })
      if (change === 'age') options.now = () => test.at + GENERAL_AGENT_TEST_MAX_AGE + 1
      expect(await inspectGeneralAgentReadiness(settings, options)).toMatchObject({
        status: 'stale',
      })
    },
  )
  it('does not block Pi because a different provider route failed or has never been tested', () => {
    const { settings } = observedSettings()
    settings.providers.custom.policy!.tested = {
      identity: modelCapabilityIdentity('custom', settings.providers.custom),
      at: 1,
      tools: false,
    }
    expect(generalAgentModel(settings, '', 'chat').id).toBe('local')
    delete settings.providers.custom.policy!.tested
    expect(generalAgentModel(settings, '', 'chat').id).toBe('local')
  })
})
