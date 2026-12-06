import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer, type RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { GeneralAgentMcpClient } from '../src/main/general-agent/mcp-client'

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
  expect(client.listServers()).toEqual([{ name: 'local' }])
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
  let page = await client.listTools('remote')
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
  await vi.waitFor(() => expect(calls).toBe(7))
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
    ['redirect', 'denied'].map((name) => ({
      name,
      url: origin + '/' + name + '?token=' + secret,
      headers: { 'x-api-key': secret },
    })),
    tmpdir(),
  )
  cleanup.push(() => client.close())
  await expect(client.listTools('redirect')).rejects.toThrow(
    /^MCP connection failed for redirect: HTTP 307 \(redirect declined\)\.$/,
  )
  expect(redirected).toBe(0)
  await expect(client.listTools('denied')).rejects.toThrow(
    /^MCP tool discovery failed for denied: HTTP 403\.$/,
  )
  await expect(client.callTool('denied', 'any', {})).rejects.toThrow(
    /^MCP tool call failed for denied: HTTP 403\.$/,
  )
})
