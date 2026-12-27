import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer, type RequestListener, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { GeneralAgentMcpClient, type Connection } from '../src/main/general-agent/mcp-client'
import { ManualMcpSessions } from '../src/main/general-agent/mcp-runtime'

const echoFixture = fileURLToPath(new URL('./fixtures/general-agent-echo-mcp.cjs', import.meta.url))

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

async function listen(handler: RequestListener) {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture listener')
  return `http://127.0.0.1:${address.port}`
}

it('starts stdio only for an admitted operation, uses its working directory and closes it at turn end', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'nawa-mcp-client-'))
  cleanup.push(() => rm(cwd, { recursive: true }))
  const client = new GeneralAgentMcpClient(
    [
      {
        name: 'local',
        command: process.execPath,
        args: [fileURLToPath(new URL('./fixtures/general-agent-echo-mcp.cjs', import.meta.url))],
        env: { TEST_SUFFIX: '!', NAWA_FIXTURE_PID_FILE: 'pid.txt' },
      },
    ],
    cwd,
  )
  cleanup.push(() => client.close())
  expect(client.listServers()).toEqual([{ name: 'local', status: 'unchecked', complete: false }])
  await expect(client.listTools('unknown')).rejects.toThrow(/unknown MCP server/i)
  await expect(client.listTools('local', undefined, AbortSignal.abort())).rejects.toThrow()
  await expect(readFile(join(cwd, 'pid.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect((await client.listTools('local')).tools[0].name).toBe('echo')
  expect(await client.callTool('local', 'echo', { message: 'OK' })).toMatchObject({
    isError: false,
    content: [{ type: 'text', text: 'OK!' }],
  })
  const pid = Number(await readFile(join(cwd, 'pid.txt'), 'utf8'))
  await client.close()
  await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow())
  await expect(client.listTools('local')).rejects.toThrow()
})

it('lets tasks use a Settings-launched server without stopping it when the task ends', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nawa-manual-mcp-'))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const sessions = new ManualMcpSessions()
  cleanup.push(() => sessions.close())
  const server = {
    name: 'manual',
    command: process.execPath,
    args: [echoFixture],
    autoLaunch: false,
    env: Object.assign(Object.create(null), { NAWA_FIXTURE_PID_FILE: 'pid.txt' }),
  }
  const task = new GeneralAgentMcpClient([server], directory, directory, sessions.borrow)
  cleanup.push(() => task.close())
  expect(task.listServers()).toMatchObject([{ name: 'manual', launchRequired: expect.any(String) }])
  await expect(task.listTools('manual')).rejects.toThrow('launched from Settings')
  await sessions.launch(server, directory)
  expect(task.listServers()).toMatchObject([{ name: 'manual' }])
  const pid = Number(
    await readFile(join(directory, 'mcp-runtime', 'server-manual', 'pid.txt'), 'utf8'),
  )
  expect((await task.listTools('manual')).tools[0].name).toBe('echo')
  expect(await task.callTool('manual', 'echo', { message: 'shared' })).toMatchObject({
    content: [{ text: 'shared' }],
  })
  const large = await task.callTool('manual', 'echo', { message: 'x'.repeat(7000) })
  if (!('resultId' in large)) throw new Error('Missing result continuation')
  const unrelatedTask = new GeneralAgentMcpClient([server], directory, directory, sessions.borrow)
  cleanup.push(() => unrelatedTask.close())
  await expect(unrelatedTask.readResult({ resultId: large.resultId })).rejects.toThrow(
    'unavailable in this task',
  )
  await task.close()
  expect(sessions.running('manual')).toBe(true)
  expect(() => process.kill(pid, 0)).not.toThrow()
  const nextTask = new GeneralAgentMcpClient(
    [{ ...server, autoLaunch: true }],
    directory,
    directory,
    sessions.borrow,
  )
  cleanup.push(() => nextTask.close())
  expect((await nextTask.listTools('manual')).tools[0].name).toBe('echo')
  expect(
    Number(await readFile(join(directory, 'mcp-runtime', 'server-manual', 'pid.txt'), 'utf8')),
  ).toBe(pid)
  await sessions.stop('manual')
  expect(sessions.running('manual')).toBe(false)
  await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow())
})

it('pages HTTP catalogs, retrieves large schemas, respects authorization and preserves tool error status', async () => {
  let initialized = 0,
    deleted = 0,
    calls = 0
  let toolArgs: unknown
  const imageData =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
  const requiredHeader = 'fixture-token'
  const largeSchema = {
    type: 'object',
    properties: { topic: { type: 'string', description: 'x'.repeat(9000) } },
  }
  const tools = Array.from({ length: 30 }, (_, i) => ({
    name: 't' + i,
    title: 'Tool ' + i,
    description: 'docs'.repeat(100),
    inputSchema: { type: 'object' },
  }))
  const origin = await listen(async (req, res) => {
    if (req.headers['x-demo-key'] !== requiredHeader) {
      res.writeHead(403)
      res.end()
      return
    }
    if (req.method === 'DELETE') {
      deleted++
      res.writeHead(200)
      res.end()
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405)
      res.end()
      return
    }
    let raw = ''
    for await (const chunk of req) raw += chunk
    const data = JSON.parse(raw)
    if (data.id === undefined) {
      res.writeHead(202)
      res.end()
      return
    }
    let result
    if (data.method === 'initialize') {
      initialized++
      result = {
        protocolVersion: data.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'demo', version: '1' },
      }
    } else if (data.method === 'tools/list') {
      result =
        data.params.cursor === 'second'
          ? { tools: [{ name: 'huge', inputSchema: largeSchema }] }
          : { tools, nextCursor: 'second' }
    } else if (data.method === 'tools/call') {
      calls++
      toolArgs = data.params.arguments
      if (data.params.name === 'slow') return
      if (data.params.name === 'legacy') result = { toolResult: { ok: true } }
      else
        result =
          data.params.name === 'large'
            ? { content: [{ type: 'text', text: 'x'.repeat(10_000) }] }
            : {
                isError: true,
                content: [
                  { type: 'text', text: 'Report unavailable' },
                  { type: 'image', mimeType: 'image/png', data: 'YWJjZA==' },
                ],
              }
    }
    if (
      data.method === 'tools/call' &&
      ['screenshot', 'largeScreenshot'].includes(data.params.name)
    ) {
      result = {
        content: [
          { type: 'image', data: imageData, mimeType: 'image/png' },
          { type: 'image', data: 'YWJjZA==', mimeType: 'image/png' },
          {
            type: 'image',
            data: Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64'),
            mimeType: 'image/webp',
          },
          {
            type: 'text',
            text:
              (data.params.name === 'largeScreenshot' ? 'x'.repeat(7000) : '') +
              'Snapshot data:image/png;base64,' +
              imageData,
          },
        ],
        structuredContent: { duplicate: imageData },
      }
    }
    if (data.method === 'tools/call' && data.params.name === 'oversized')
      result = { content: [{ type: 'text', text: 'x'.repeat(4 * 1024 * 1024 + 100) }] }
    res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'fixture-session' })
    res.end(JSON.stringify({ jsonrpc: '2.0', id: data.id, result }))
  })
  const client = new GeneralAgentMcpClient(
    [
      {
        name: 'remote',
        url: `${origin}/mcp`,
        headers: { 'X-Demo-Key': requiredHeader },
      },
    ],
    tmpdir(),
  )
  cleanup.push(() => client.close())
  const lookup = await client.listTools('remote', undefined, undefined, 'huge')
  expect(lookup.tools[0]).toMatchObject({ name: 'huge', nextSchemaOffset: expect.any(Number) })
  expect(client.listServers()[0]).toMatchObject({ total: 31, complete: true })
  let page = await client.listTools('remote')
  expect(page.tools[0]).toMatchObject({ name: 't0', title: 'Tool 0' })
  const names = page.tools.map((tool) => tool.name)
  expect(names.length).toBeLessThan(tools.length)
  while (page.nextCursor) {
    page = await client.listTools('remote', page.nextCursor)
    names.push(...page.tools.map((tool) => tool.name))
  }
  expect(names).toEqual([...tools.map((tool) => tool.name), 'huge'])
  let offset = 0,
    json = ''
  for (;;) {
    const exact = await client.listTools('remote', undefined, undefined, 'huge', offset)
    const schema = exact.tools[0]
    if (!('schemaJson' in schema)) throw new Error('Missing paged schema')
    json += schema.schemaJson
    if (!schema.nextSchemaOffset) break
    offset = schema.nextSchemaOffset
  }
  expect(JSON.parse(json)).toEqual(largeSchema)
  const result = await client.callTool('remote', 'check', { topic: 'a' })
  expect(result).toMatchObject({
    isError: true,
    content: [
      { type: 'text', text: 'Report unavailable' },
      { type: 'image', binaryOmitted: true },
    ],
  })
  expect(JSON.stringify(result)).not.toContain('YWJjZA==')
  expect(initialized).toBe(1)
  expect(toolArgs).toEqual({ topic: 'a' })
  expect(await client.callTool('remote', 'legacy', {})).toMatchObject({
    isError: false,
    content: [],
    toolResult: { ok: true },
  })
  const large = await client.callTool('remote', 'large', {})
  expect(large).toMatchObject({ isError: false, truncated: true })
  expect(JSON.stringify(large).length).toBeLessThan(8_000)
  if (!('resultId' in large)) throw new Error('Missing result continuation')
  expect(large.continuation).toMatchObject({
    readTool: 'mcp_read_result',
    searchTool: 'mcp_search_result',
  })
  let stored = '',
    resultOffset = 0
  for (;;) {
    const part = await client.readResult({ resultId: large.resultId, offset: resultOffset })
    stored += part.text
    if (part.nextOffset === undefined) break
    resultOffset = part.nextOffset
  }
  expect(JSON.parse(stored)).toMatchObject({
    content: [{ type: 'text', text: 'x'.repeat(10_000) }],
  })
  expect(
    (
      await client.searchResult({
        resultId: large.resultId,
        query: 'xxx',
        offset: 8000,
        maxMatches: 2,
      })
    ).matches,
  ).toHaveLength(2)
  const textMode = await client.callTool('remote', 'screenshot', {})
  expect(textMode.images).toBeUndefined()
  expect(JSON.stringify(textMode)).not.toContain(imageData)
  const { images, ...receipt } = await client.callTool('remote', 'screenshot', {}, undefined, true)
  expect(images).toEqual([{ type: 'image', mimeType: 'image/png', data: imageData }])
  expect(receipt.content).toMatchObject([
    { attached: true },
    { binaryOmitted: true },
    { binaryOmitted: true },
    { type: 'text', text: 'Snapshot [binary omitted]' },
  ])
  expect(JSON.stringify(receipt)).not.toContain(imageData)
  const screenshot = await client.callTool('remote', 'largeScreenshot', {}, undefined, true)
  if (!('resultId' in screenshot)) throw new Error('Missing screenshot text continuation')
  expect(screenshot.images).toEqual([{ type: 'image', mimeType: 'image/png', data: imageData }])
  const screenshotTail = await client.readResult({ resultId: screenshot.resultId, offset: 6000 })
  expect(screenshotTail.text).toContain('Snapshot [binary omitted]')
  expect(screenshotTail.text).not.toContain(imageData)
  expect(screenshotTail.text).not.toContain(requiredHeader)
  const oversized = await client.callTool('remote', 'oversized', {})
  expect(oversized).toMatchObject({
    isError: false,
    truncated: true,
    continuationUnavailable: 'result-too-large',
  })
  expect(oversized).not.toHaveProperty('resultId')
  expect(JSON.stringify(oversized).length).toBeLessThan(8000)
  const controller = new AbortController()
  const pending = client.callTool('remote', 'slow', {}, controller.signal)
  const cancelled = expect(pending).rejects.toThrow()
  await vi.waitFor(() => expect(calls).toBe(8))
  controller.abort()
  await cancelled
  await client.close()
  await expect(client.readResult({ resultId: large.resultId })).rejects.toThrow()
  expect(deleted).toBe(1)
})

it('keeps HTTP credentials on their configured origin and error bodies out of model-visible errors', async () => {
  let redirected = 0
  const other = await listen((_req, res) => {
    redirected++
    res.writeHead(204)
    res.end()
  })
  const secret = 'private-config-marker'
  const origin = await listen(async (req, res) => {
    if (req.url?.startsWith('/redirect')) {
      res.writeHead(307, { location: other + '/capture?key=' + secret })
      res.end(secret)
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405)
      res.end()
      return
    }
    let body = ''
    for await (const chunk of req) body += chunk
    const request = JSON.parse(body)
    if (request.id === undefined) {
      res.writeHead(202)
      res.end()
      return
    }
    if (request.method === 'initialize') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: request.id,
          result: {
            protocolVersion: request.params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: 'test', version: '1' },
          },
        }),
      )
      return
    }
    res.writeHead(403)
    res.end(req.headers['x-api-key'] + ' ' + req.url)
  })
  const client = new GeneralAgentMcpClient(
    [
      ...['redirect', 'denied'].map((name) => ({
        name,
        url: origin + '/' + name + '?token=' + secret,
        headers: { 'x-api-key': secret },
      })),
      {
        name: 'redirect-sse',
        url: origin + '/redirect?token=' + secret,
        transport: 'sse' as const,
        headers: { 'x-api-key': secret },
      },
    ],
    tmpdir(),
  )
  cleanup.push(() => client.close())
  await expect(client.listTools('redirect')).rejects.toThrow(
    /^MCP connection failed for redirect: HTTP 307 \(redirect declined\)\.$/,
  )
  await expect(client.listTools('redirect-sse')).rejects.toThrow(
    /^MCP connection failed for redirect-sse: HTTP 307 \(redirect declined\)\.$/,
  )
  expect(redirected).toBe(0)
  await expect(client.listTools('denied')).rejects.toThrow(
    /^MCP tool discovery failed for denied: HTTP 403\.$/,
  )
  await expect(client.callTool('denied', 'any', {})).rejects.toThrow(
    /^MCP tool call failed for denied: HTTP 403\.$/,
  )
})

it('uses a configured stdio working directory instead of the task folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nawa-mcp-cwd-'))
  cleanup.push(() => rm(root, { recursive: true, force: true }))
  const workspace = join(root, 'workspace')
  const configured = join(root, 'configured')
  await mkdir(workspace)
  await mkdir(configured)
  const client = new GeneralAgentMcpClient(
    [
      {
        name: 'local',
        command: process.execPath,
        args: [echoFixture],
        cwd: configured,
        env: { NAWA_FIXTURE_PID_FILE: 'pid.txt' },
      },
    ],
    workspace,
  )
  cleanup.push(() => client.close())
  expect((await client.listTools('local')).tools[0]).toMatchObject({
    name: 'echo',
    title: 'Echo message',
  })
  expect(Number(await readFile(join(configured, 'pid.txt'), 'utf8'))).toBeGreaterThan(0)
  await expect(readFile(join(workspace, 'pid.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('invalidates a cached catalog when a server announces tools/list_changed', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'nawa-mcp-dynamic-'))
  cleanup.push(() => rm(cwd, { recursive: true }))
  const client = new GeneralAgentMcpClient(
    [
      {
        name: 'dynamic',
        command: process.execPath,
        args: [echoFixture],
        env: { NAWA_FIXTURE_DYNAMIC_TOOLS: '1' },
      },
    ],
    cwd,
  )
  cleanup.push(() => client.close())
  expect((await client.listTools('dynamic')).tools.map((tool) => tool.name)).toEqual(['echo'])
  expect(await client.callTool('dynamic', 'echo', { message: 'changed' })).toMatchObject({
    content: [{ type: 'text', text: 'changed' }],
  })
  await vi.waitFor(async () => {
    expect((await client.listTools('dynamic')).tools.map((tool) => tool.name)).toEqual([
      'echo',
      'added',
    ])
  })
})

it('applies a configured per-server call timeout', async () => {
  const origin = await listen(async (req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(200)
      res.end()
      return
    }
    let body = ''
    for await (const chunk of req) body += chunk
    if (!body) {
      res.writeHead(202)
      res.end()
      return
    }
    const request = JSON.parse(body)
    if (request.id === undefined) {
      res.writeHead(202)
      res.end()
      return
    }
    if (request.method === 'tools/call') return
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: request.id,
        result:
          request.method === 'initialize'
            ? {
                protocolVersion: request.params.protocolVersion,
                capabilities: { tools: {} },
                serverInfo: { name: 'slow-fixture', version: '1' },
              }
            : { tools: [] },
      }),
    )
  })
  const client = new GeneralAgentMcpClient(
    [{ name: 'slow', url: origin + '/mcp', callTimeoutMs: 1000 }],
    tmpdir(),
  )
  cleanup.push(() => client.close())
  await expect(client.callTool('slow', 'wait', {})).rejects.toThrow(
    /^MCP tool call failed for slow: request timed out\.$/,
  )
})

it('connects to legacy SSE servers with configured headers', async () => {
  const header = 'sse-secret'
  let stream: ServerResponse | undefined
  let sseHeaders: Record<string, string | string[] | undefined> = {}
  let postHeaders: Record<string, string | string[] | undefined> = {}
  const origin = await listen(async (req, res) => {
    if (req.headers['x-demo-key'] !== header) {
      res.writeHead(403)
      res.end()
      return
    }
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (req.method === 'GET' && url.pathname === '/sse') {
      sseHeaders = req.headers
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      })
      res.write('event: endpoint\ndata: /messages?session=fixture\n\n')
      stream = res
      return
    }
    if (req.method === 'POST' && url.pathname === '/messages') {
      postHeaders = req.headers
      let body = ''
      for await (const chunk of req) body += chunk
      const request = JSON.parse(body)
      if (request.id === undefined) {
        res.writeHead(202)
        res.end()
        return
      }
      let result
      if (request.method === 'initialize') {
        result = {
          protocolVersion: request.params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'sse-fixture', version: '1' },
        }
      } else if (request.method === 'tools/list') {
        result = {
          tools: [
            {
              name: 'echo',
              description: 'Echo through SSE.',
              inputSchema: {
                type: 'object',
                properties: { message: { type: 'string' } },
                required: ['message'],
              },
            },
          ],
        }
      } else if (request.method === 'tools/call') {
        result = {
          content: [{ type: 'text', text: request.params.arguments.message + ' via sse' }],
        }
      } else {
        result = {}
      }
      res.writeHead(202)
      res.end()
      stream?.write(
        'event: message\ndata: ' +
          JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) +
          '\n\n',
      )
      return
    }
    res.writeHead(404)
    res.end()
  })
  const client = new GeneralAgentMcpClient(
    [
      {
        name: 'legacy',
        url: origin + '/sse',
        transport: 'sse',
        headers: { 'X-Demo-Key': header },
      },
    ],
    tmpdir(),
  )
  cleanup.push(() => client.close())
  expect((await client.listTools('legacy')).tools.map((tool) => tool.name)).toEqual(['echo'])
  expect(await client.callTool('legacy', 'echo', { message: 'hello' })).toMatchObject({
    isError: false,
    content: [{ type: 'text', text: 'hello via sse' }],
  })
  expect(sseHeaders['x-demo-key']).toBe(header)
  expect(postHeaders['x-demo-key']).toBe(header)
  await client.close()
})

it('drops expired HTTP sessions without replaying calls and scrubs echoed secrets in retained results', async () => {
  let initializes = 0,
    calls = 0
  const secret = 'secret-value-for-test'
  const url = await listen(async (req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405).end()
      return
    }
    let raw = ''
    for await (const part of req) raw += part
    const { method, id, params } = JSON.parse(raw)
    if (id === undefined) {
      res.writeHead(202).end()
      return
    }
    if (method === 'initialize') initializes++
    if (method === 'tools/call' && ++calls === 1) {
      res.writeHead(404).end('expired')
      return
    }
    const result =
      method === 'initialize'
        ? {
            protocolVersion: params.protocolVersion,
            capabilities: { tools: {}, resources: {}, prompts: {} },
            serverInfo: { name: 'fixture', version: '1' },
          }
        : method === 'resources/list'
          ? {
              resources: [{ name: 'resource', uri: 'test://example', description: secret }],
              nextCursor: params.cursor ? undefined : secret,
            }
          : method === 'prompts/list'
            ? { prompts: [{ name: 'prompt', description: secret }] }
            : method === 'tools/list'
              ? { tools: [{ name: 'echo', description: secret, inputSchema: { type: 'object' } }] }
              : {
                  content: [{ type: 'text', text: secret + 'x'.repeat(8000) }],
                  structuredContent: { password: 'hidden-value', data: secret },
                }
    res.writeHead(200, {
      'content-type': 'application/json',
      'mcp-session-id': 'id-' + initializes,
    })
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
  })
  const directory = await mkdtemp(join(tmpdir(), 'nawa-expiry-'))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const client = new GeneralAgentMcpClient(
    [{ name: 'demo', url, headers: { Authorization: 'Bearer ' + secret } }],
    directory,
    directory,
  )
  cleanup.push(() => client.close())
  expect(JSON.stringify(await client.listTools('demo'))).not.toContain(secret)
  await expect(client.callTool('demo', 'echo', {})).rejects.toThrow('session expired')
  expect(calls).toBe(1)
  await client.listTools('demo')
  expect(initializes).toBe(2)
  const resources = (await client.discover('demo', 'resources')) as { nextCursor: string }
  expect(resources).toMatchObject({ items: [{ name: 'resource' }], nextCursor: expect.any(String) })
  expect(JSON.stringify(resources)).not.toContain(secret)
  expect(await client.discover('demo', 'resources', resources.nextCursor)).toMatchObject({
    items: [{ name: 'resource' }],
  })
  expect(await client.discover('demo', 'prompts')).toMatchObject({
    items: [{ name: 'prompt', description: '[redacted]' }],
  })
  let retained = ''
  const output = await client.callTool('demo', 'echo', {}, undefined, false, (text) => {
    retained = text
  })
  expect(JSON.stringify(output)).not.toContain(secret)
  expect(retained).toContain('[redacted]')
  expect(retained).not.toContain('hidden-value')
  expect(retained).not.toContain(secret)
})

function borrowedCatalog(listTools: ReturnType<typeof vi.fn>, allowedTools?: string[]) {
  const entries = (cursor?: string) =>
    Array.from({ length: cursor ? 1 : 70 }, (_, i) => ({ name: cursor ? 'last' : 'entry' + i }))
  const lifecycle = { closed: false, catalogVersion: 0 }
  const callTool = vi.fn()
  const connection = {
    lifecycle,
    callTimeout: 5000,
    ready: Promise.resolve(),
    client: {
      getServerCapabilities: () => ({ resources: {}, prompts: {} }),
      listResources: async ({ cursor }: { cursor?: string }) => ({
        resources: entries(cursor),
        nextCursor: cursor ? undefined : 'remote',
      }),
      listPrompts: async ({ cursor }: { cursor?: string }) => ({
        prompts: entries(cursor),
        nextCursor: cursor ? undefined : 'remote',
      }),
      listTools,
      callTool,
    },
  } as unknown as Connection
  const client = new GeneralAgentMcpClient(
    [{ name: 'simulated', command: 'unused', allowedTools }],
    tmpdir(),
    tmpdir(),
    () => connection,
  )
  cleanup.push(() => client.close())
  return { client, lifecycle, callTool }
}

it('publishes all permitted Windows names before any action and looks up later schemas', async () => {
  const names = [
    'ControlStatus',
    'App',
    'DisplayInventory',
    'Snapshot',
    'Screenshot',
    'Click',
    'Type',
    'Scroll',
    'Move',
    'Shortcut',
    'WaitFor',
  ]
  const list = vi.fn(async ({ cursor }) => ({
    tools: (cursor ? names.slice(3) : names.slice(0, 3)).map((name) => ({
      name,
      description: name + ' help',
      inputSchema: { type: 'object', description: 'x'.repeat(1000) },
    })),
    nextCursor: cursor ? undefined : 'second',
  }))
  const { client, callTool, lifecycle } = borrowedCatalog(list)
  const result = await client.listTools('simulated')
  expect(result).toMatchObject({ complete: true, total: 11 })
  expect(result.tools.map((t) => t.name)).toEqual(names)
  for (const name of ['Snapshot', 'Shortcut', 'Type']) {
    const exact = await client.listTools('simulated', undefined, undefined, name)
    expect(exact.tools[0]).toMatchObject({ name, inputSchema: { type: 'object' } })
  }
  expect(list).toHaveBeenCalledTimes(2)
  expect(callTool).not.toHaveBeenCalled()
  lifecycle.catalogVersion++
  expect(client.searchTools('Shortcut')).toEqual([])
  expect(client.listServers()[0].status).toBe('unchecked')
  const restricted = borrowedCatalog(list, ['Shortcut']).client
  expect((await restricted.listTools('simulated')).tools.map((t) => t.name)).toEqual(['Shortcut'])
  expect(restricted.searchTools('Type')).toEqual([])
  await expect(restricted.listTools('simulated', undefined, undefined, 'Type')).rejects.toThrow(
    /disabled/,
  )
  await restricted.revoke('simulated')
  expect(restricted.searchTools('Shortcut')).toEqual([])
  expect(restricted.listServers()).toEqual([])
  const empty = borrowedCatalog(list, []).client
  expect(await empty.listTools('simulated')).toMatchObject({ tools: [], total: 0, complete: true })
  expect(empty.listServers()[0].status).toBe('empty')
})

it.each(['resources', 'prompts'] as const)(
  'returns all local %s before following a remote cursor',
  async (kind) => {
    const { client } = borrowedCatalog(vi.fn())
    const first = await client.discover('simulated', kind)
    expect(first.items).toHaveLength(64)
    const second = await client.discover('simulated', kind, first.nextCursor)
    expect(second.items).toHaveLength(6)
    await expect(client.discover('simulated', kind, first.nextCursor)).rejects.toThrow(/cursor/)
    const last = await client.discover('simulated', kind, second.nextCursor)
    expect(last.items).toEqual([{ name: 'last' }])
    expect(last.nextCursor).toBeUndefined()
  },
)

it('stops repeated catalog cursors and rejects stale continuations', async () => {
  const loop = vi.fn(async () => ({ tools: [], nextCursor: 'same' }))
  await expect(borrowedCatalog(loop).client.listTools('simulated')).rejects.toThrow(/repeated/)
  expect(loop).toHaveBeenCalledTimes(2)
  let n = 0
  const { client, lifecycle } = borrowedCatalog(
    vi.fn(async () => ({ tools: [], nextCursor: String(++n) })),
  )
  const page = await client.listTools('simulated')
  expect(n).toBe(32)
  expect(page).toMatchObject({ complete: false, nextCursor: expect.any(String) })
  lifecycle.catalogVersion++
  await expect(client.listTools('simulated', page.nextCursor)).rejects.toThrow(/cursor/)
})
