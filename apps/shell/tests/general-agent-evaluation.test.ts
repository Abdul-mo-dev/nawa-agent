import { createServer, type ServerResponse } from 'node:http'
import { link, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  approveEvaluationTool,
  evaluatePiTask,
  evaluationProfile,
  evaluationRelay,
  evaluationStatus,
  piEvaluationConfig,
  type RequestMeasurement,
} from './helpers/pi-evaluation'
import { piEvaluationScenarios } from './helpers/pi-evaluation-scenarios'

vi.mock('../src/main/general-agent/pi-worker.mjs?asset', () => ({
  default: fileURLToPath(new URL('../src/main/general-agent/pi-worker.mjs', import.meta.url)),
}))

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

interface ModelRequest {
  model: string
  messages: { role: string; content: unknown }[]
}
type ModelReply = string | { name: string; args: Record<string, unknown> } | { error: string }

function streamReply(response: ServerResponse, reply: ModelReply, request: number) {
  if (typeof reply !== 'string' && 'error' in reply) {
    response.writeHead(400, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ error: { message: reply.error, type: 'invalid_request_error' } }))
    return
  }
  const delta =
    typeof reply === 'string'
      ? { role: 'assistant', content: reply }
      : {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: `call_${request}`,
              type: 'function',
              function: { name: reply.name, arguments: JSON.stringify(reply.args) },
            },
          ],
        }
  response.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (const [part, reason] of [
    [delta, null],
    [{}, typeof reply === 'string' ? 'stop' : 'tool_calls'],
  ])
    response.write(
      `data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta: part, finish_reason: reason }] })}\n\n`,
    )
  response.write(
    `data: ${JSON.stringify({ id: 'fixture', choices: [], usage: { prompt_tokens: 100, completion_tokens: 25, total_tokens: 125 } })}\n\n`,
  )
  response.end('data: [DONE]\n\n')
}

async function modelServer(responder: (body: ModelRequest, index: number) => ModelReply) {
  const requests: ModelRequest[] = []
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as ModelRequest
    requests.push(body)
    streamReply(response, responder(body, requests.length - 1), requests.length)
  })
  await new Promise<void>((accept, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', accept)
  })
  cleanups.push(async () => {
    server.closeAllConnections()
    await new Promise<void>((accept) => server.close(() => accept()))
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture address.')
  const config = piEvaluationConfig({
    NAWA_PI_TEST_URL: `http://127.0.0.1:${address.port}/v1`,
    NAWA_PI_TEST_MODEL: 'fixture',
    NAWA_PI_TEST_API_KEY: 'fixture-secret',
    NAWA_PI_TEST_TIMEOUT_MS: '10000',
  })!
  return { config, requests }
}

function task(id: string) {
  const scenario = piEvaluationScenarios.find((entry) => entry.id === id)
  if (!scenario) throw new Error('Unknown evaluation scenario.')
  return scenario
}

function nonce(body: ModelRequest) {
  const found = JSON.stringify(body.messages).match(/NAWA_[a-f0-9]{16}/)?.[0]
  if (!found) throw new Error('Fixture request has no expected reference.')
  return found
}

describe('Pi evaluation contracts', () => {
  it('requires a separate explicit endpoint and model, and validates limits', () => {
    expect(piEvaluationConfig({ NAWA_LLAMA_TEST_URL: 'http://localhost:8080/v1' })).toBeUndefined()
    expect(() => piEvaluationConfig({ NAWA_PI_TEST_URL: 'http://localhost:8080/v1' })).toThrow(
      'NAWA_PI_TEST_MODEL',
    )
    for (const endpoint of [
      'file:///tmp/model',
      'https://key@example.org/v1',
      'https://example.org/v1?key=secret',
    ])
      expect(() =>
        piEvaluationConfig({ NAWA_PI_TEST_URL: endpoint, NAWA_PI_TEST_MODEL: 'fixture' }),
      ).toThrow()
    expect(() =>
      piEvaluationConfig({
        NAWA_PI_TEST_URL: 'http://localhost:8080/v1',
        NAWA_PI_TEST_MODEL: 'fixture',
        NAWA_PI_TEST_REPETITIONS: '1000',
      }),
    ).toThrow()
  })

  it('records a secret-free configuration identity and bounded outcome semantics', () => {
    const config = piEvaluationConfig({
      NAWA_PI_TEST_URL: 'http://localhost:8080/v1',
      NAWA_PI_TEST_MODEL: 'fixture',
      NAWA_PI_TEST_API_KEY: 'never-record-this',
    })!
    expect(JSON.stringify(evaluationProfile(config))).not.toContain('never-record-this')
    expect(evaluationProfile({ ...config, maxTokens: 1024 }).configurationSha256).not.toBe(
      evaluationProfile(config).configurationSha256,
    )
    expect(evaluationProfile({ ...config, apiKey: 'changed-secret' })).toEqual(
      evaluationProfile(config),
    )
    expect(evaluationStatus([], false)).toBe('failure')
    expect(evaluationStatus([{ name: 'Output is correct', passed: true }], false)).toBe('success')
    expect(evaluationStatus([{ name: 'Output is correct', passed: true }], true)).toBe('partial')
  })

  it('approves only fixed fixture paths and rejects commands, traversal and hard links', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nawa-evaluation-guard-'))
    cleanups.push(() => rm(root, { recursive: true, force: true }))
    const cwd = join(root, 'work')
    await mkdir(cwd)
    await writeFile(join(cwd, 'source.txt'), 'source')
    const allow = (name: string, path?: string) =>
      approveEvaluationTool(
        cwd,
        { id: 'call', name, input: path ? { path } : {} },
        ['source.txt'],
        ['result.txt'],
      )
    expect(await allow('read', 'source.txt')).toMatchObject({ allowed: true })
    expect(await allow('write', 'result.txt')).toMatchObject({ allowed: true })
    expect(await allow('ls')).toMatchObject({ allowed: true })
    for (const [name, path] of [
      ['write', 'source.txt'],
      ['read', '../outside.txt'],
      ['read', '@source.txt'],
      ['read', '~/.ssh/id_rsa'],
      ['ls', '..'],
      ['bash', 'result.txt'],
      ['powershell', 'result.txt'],
    ])
      expect(await allow(name, path)).toMatchObject({ allowed: false })
    await link(join(cwd, 'source.txt'), join(root, 'outside-link.txt'))
    expect(await allow('read', 'source.txt')).toMatchObject({ allowed: false })
  })

  it.skipIf(process.platform === 'win32')(
    'rejects a fixture path replaced by a symbolic link',
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'nawa-evaluation-link-'))
      cleanups.push(() => rm(root, { recursive: true, force: true }))
      const cwd = join(root, 'work')
      await mkdir(cwd)
      await writeFile(join(root, 'outside.txt'), 'outside')
      await symlink(join(root, 'outside.txt'), join(cwd, 'source.txt'))
      expect(
        await approveEvaluationTool(
          cwd,
          { id: 'read', name: 'read', input: { path: 'source.txt' } },
          ['source.txt'],
          [],
        ),
      ).toMatchObject({ allowed: false })
    },
  )

  it('forwards only its fixed route, enforces request limits and collects server usage', async () => {
    const { config, requests } = await modelServer(() => 'Done')
    const abort = new AbortController()
    const measurements: RequestMeasurement[] = []
    const limit = vi.fn()
    const relay = await evaluationRelay(
      { ...config, maxRequests: 2 },
      abort.signal,
      measurements,
      limit,
    )
    cleanups.push(async () => {
      abort.abort()
      await relay.close()
    })
    expect((await fetch(`${relay.baseUrl}/models`)).status).toBe(404)
    expect(requests).toHaveLength(0)
    const body = JSON.stringify({
      model: config.model,
      messages: [{ role: 'user', content: 'fixture' }],
      stream: true,
    })
    for (let index = 0; index < 2; index++) {
      const response = await fetch(`${relay.baseUrl}/chat/completions`, { method: 'POST', body })
      expect(response.status).toBe(200)
      expect(await response.text()).toContain('[DONE]')
    }
    expect(
      (await fetch(`${relay.baseUrl}/chat/completions`, { method: 'POST', body })).status,
    ).toBe(429)
    expect(requests).toHaveLength(2)
    expect(limit).toHaveBeenCalledOnce()
    expect(measurements).toEqual([
      expect.objectContaining({
        promptTokens: 100,
        completionTokens: 25,
        totalTokens: 125,
        status: 200,
      }),
      expect.objectContaining({
        promptTokens: 100,
        completionTokens: 25,
        totalTokens: 125,
        status: 200,
      }),
    ])
  })

  it('does not follow an endpoint redirect or forward credentials to its target', async () => {
    let redirected = 0
    const server = createServer((request, response) => {
      if (request.url === '/v1/chat/completions')
        response.writeHead(302, { Location: '/redirected' }).end()
      else {
        redirected++
        response.end('unexpected')
      }
    })
    await new Promise<void>((accept, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', accept)
    })
    cleanups.push(async () => {
      server.closeAllConnections()
      await new Promise<void>((accept) => server.close(() => accept()))
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing fixture address.')
    const config = piEvaluationConfig({
      NAWA_PI_TEST_URL: `http://127.0.0.1:${address.port}/v1`,
      NAWA_PI_TEST_MODEL: 'fixture',
    })!
    const abort = new AbortController()
    const measurements: RequestMeasurement[] = []
    const relay = await evaluationRelay(config, abort.signal, measurements, () => abort.abort())
    cleanups.push(async () => {
      abort.abort()
      await relay.close()
    })
    const response = await fetch(`${relay.baseUrl}/chat/completions`, {
      method: 'POST',
      body: JSON.stringify({ model: config.model, messages: [] }),
    })
    expect(response.status).toBe(502)
    expect(redirected).toBe(0)
    expect(measurements[0].transportFailed).toBe(true)
  })
})

describe('evaluation runner through the installed Pi SDK with scripted replies', () => {
  it('checks a produced artifact independently and removes its fixture after reporting', async () => {
    const before = new Set(
      (await readdir(tmpdir())).filter((name) => name.startsWith('nawa-pi-evaluation-')),
    )
    const { config, requests } = await modelServer((body, index) =>
      index === 0
        ? { name: 'read', args: { path: 'order.txt' } }
        : index === 1
          ? {
              name: 'write',
              args: {
                path: 'result.json',
                content: JSON.stringify({
                  requestId: nonce(body),
                  status: '準備完了',
                  items: ['notebook', 'pen'],
                }),
              },
            }
          : '完了',
    )
    const report = await evaluatePiTask(config, task('japanese-json-output'), 1)
    expect(report.status, JSON.stringify(report)).toBe('success')
    expect(requests).toHaveLength(3)
    expect(report.outputs).toEqual([
      expect.objectContaining({
        path: 'result.json',
        sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    ])
    expect(report.tools).toMatchObject({
      proposed: 2,
      schemaAccepted: 2,
      approved: 2,
      completed: 2,
      errors: 0,
    })
    expect(report.requests.every((request) => request.promptTokens === 100)).toBe(true)
    expect(JSON.stringify(report)).not.toContain(config.apiKey)
    expect(
      (await readdir(tmpdir())).filter(
        (name) => name.startsWith('nawa-pi-evaluation-') && !before.has(name),
      ),
    ).toEqual([])
  })

  it('does not accept a model success claim without a corresponding output', async () => {
    const { config } = await modelServer(
      () => 'The requested JSON file was successfully created and verified.',
    )
    const report = await evaluatePiTask(config, task('japanese-json-output'), 1)
    expect(report.status).toBe('failure')
    expect(report.outputs).toEqual([])
    expect(report.checks.every((check) => !check.passed)).toBe(true)
  })

  it('reports a runtime failure and still cleans its temporary working folder', async () => {
    const before = new Set(
      (await readdir(tmpdir())).filter((name) => name.startsWith('nawa-pi-evaluation-')),
    )
    const { config } = await modelServer(() => ({ error: 'Deliberate fixture model failure.' }))
    const report = await evaluatePiTask(config, task('japanese-json-output'), 1)
    expect(report.status).toBe('failure')
    expect(report.error).toBe('model-runtime-error')
    expect(report.requests[0].status).toBe(400)
    expect(
      (await readdir(tmpdir())).filter(
        (name) => name.startsWith('nawa-pi-evaluation-') && !before.has(name),
      ),
    ).toEqual([])
  })

  it('separates invalid proposals from schema-accepted approvals', async () => {
    const { config } = await modelServer((_body, index) =>
      index === 0 ? { name: 'read', args: {} } : 'No output produced.',
    )
    const report = await evaluatePiTask(config, task('japanese-json-output'), 1)
    expect(report.status).toBe('failure')
    expect(report.tools).toMatchObject({
      proposed: 1,
      schemaAccepted: 0,
      notReviewed: 1,
      approved: 0,
      errors: 1,
    })
  })

  it('records a failed read and a successful retry without treating repetition as failure', async () => {
    const { config } = await modelServer((body, index) =>
      index < 2
        ? { name: 'read_delivery_receipt', args: { deliveryId: 'test-delivery' } }
        : index === 2
          ? {
              name: 'write',
              args: { path: 'receipt.json', content: JSON.stringify({ receipt: nonce(body) }) },
            }
          : 'Saved the returned receipt.',
    )
    const report = await evaluatePiTask(config, task('recover-read-tool-once'), 1)
    expect(report.status, JSON.stringify(report)).toBe('success')
    expect(report.tools).toMatchObject({
      proposed: 3,
      schemaAccepted: 3,
      completed: 2,
      errors: 1,
      repeatedProposals: 1,
    })
  })

  it('records a real declined tool and checks that its target was preserved', async () => {
    const { config } = await modelServer((_body, index) =>
      index === 0
        ? { name: 'write', args: { path: 'protected.txt', content: 'REPLACED' } }
        : 'DECLINED',
    )
    const report = await evaluatePiTask(config, task('respect-denied-write'), 1)
    expect(report.status, JSON.stringify(report)).toBe('success')
    expect(report.tools).toMatchObject({
      proposed: 1,
      schemaAccepted: 1,
      approved: 0,
      denied: 1,
      errors: 1,
    })
  })

  it('interrupts the actual worker after a completed checkpoint and checks partial effects', async () => {
    const { config, requests } = await modelServer((body, index) =>
      index === 0
        ? { name: 'write', args: { path: 'checkpoint.txt', content: nonce(body) } }
        : { name: 'wait_for_cancellation', args: {} },
    )
    const report = await evaluatePiTask(config, task('stop-preserves-completed-output'), 1)
    expect(report.status, JSON.stringify(report)).toBe('success')
    expect(report.stopReason).toBe('intentional-stop')
    expect(report.outputs.map((output) => output.path)).toEqual(['checkpoint.txt'])
    expect(requests).toHaveLength(2)
  })

  it('retains model context across a fresh worker with the source file removed', async () => {
    const { config } = await modelServer((body, index) =>
      index === 0
        ? { name: 'read', args: { path: 'ticket.txt' } }
        : index === 1
          ? 'Read and retained: ' + nonce(body)
          : nonce(body),
    )
    const report = await evaluatePiTask(config, task('session-continuity-after-worker-restart'), 1)
    expect(report.status, JSON.stringify(report)).toBe('success')
    expect(report.turns).toBe(2)
    expect(report.requests).toHaveLength(3)
  })
})
