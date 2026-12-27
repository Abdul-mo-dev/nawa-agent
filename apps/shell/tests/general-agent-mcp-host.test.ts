import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { defaultAiSettings } from '@nawa/ai-provider'
import { createGeneralAgentHostTools } from '../src/main/general-agent/host-tools'
import type { AgentMcpServer } from '../src/main/general-agent/mcp-config'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

it('exposes local continuation tools that read and search the admitted source result without another server call', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nawa-mcp-host-'))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  await writeFile(
    join(directory, 'mcp.json'),
    JSON.stringify({
      mcpServers: {
        documents: {
          command: process.execPath,
          args: [fileURLToPath(new URL('./fixtures/general-agent-echo-mcp.cjs', import.meta.url))],
          env: { TEST_SUFFIX: ' VERIFIED', NAWA_FIXTURE_PID_FILE: 'pid.txt' },
        },
      },
    }),
  )
  const host = createGeneralAgentHostTools(
    directory,
    directory,
    defaultAiSettings,
    false,
    undefined,
    { resultDirectory: join(directory, 'session') },
  )
  cleanup.push(() => host.close())
  expect(host.definitions.map((tool) => tool.name)).toEqual(
    expect.arrayContaining(['mcp_read_result', 'mcp_search_result']),
  )
  const signal = new AbortController().signal
  let savedText: string | undefined
  const execute = async (name: string, input: Record<string, unknown>) => {
    const value = await host.execute({ id: name, name, input }, signal)
    if (typeof value !== 'string') savedText = value.savedText
    return JSON.parse(typeof value === 'string' ? value : value.text)
  }
  await expect(
    execute('mcp_read_result', { resultId: 'mcp-result:00000000-0000-0000-0000-000000000000' }),
  ).rejects.toThrow(/No MCP results/)
  const preview = await execute('mcp_call_tool', {
    server: 'documents',
    tool: 'echo',
    arguments: { message: 'x'.repeat(12_000) + ' useful final evidence' },
  })
  expect(preview).toMatchObject({ isError: false, truncated: true })
  expect(savedText).toContain('useful final evidence VERIFIED')
  expect(JSON.stringify(preview)).not.toContain('useful final evidence VERIFIED')
  expect(preview.continuation).toMatchObject({
    readTool: 'mcp_read_result',
    searchTool: 'mcp_search_result',
  })
  const pid = Number(await readFile(join(directory, 'pid.txt'), 'utf8'))
  process.kill(pid)
  const found = await execute('mcp_search_result', {
    resultId: preview.resultId,
    query: 'useful final evidence',
  })
  expect(found.matches).toHaveLength(1)
  expect(found.matches[0].offset).toBeGreaterThan(6000)
  const tail = await execute('mcp_read_result', {
    resultId: preview.resultId,
    offset: found.matches[0].offset,
  })
  expect(tail.text).toContain('useful final evidence VERIFIED')
  const [task] = await readdir(join(directory, 'session', 'mcp-results'))
  expect(task).toMatch(/^task-/)
  await host.close()
  expect(await readdir(join(directory, 'session', 'mcp-results'))).toEqual([])
  await expect(execute('mcp_read_result', { resultId: preview.resultId })).rejects.toThrow()
})

it('uses a defensive task snapshot of MCP configuration and never reloads changed settings', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nawa-mcp-snapshot-'))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const server: AgentMcpServer = {
    name: 'approved',
    command: process.execPath,
    args: [fileURLToPath(new URL('./fixtures/general-agent-echo-mcp.cjs', import.meta.url))],
    env: { TEST_SUFFIX: ' original', PRIVATE_CONFIG: 'private-config-marker' },
  }
  const servers = [server]
  const host = createGeneralAgentHostTools(
    directory,
    directory,
    defaultAiSettings,
    false,
    undefined,
    { servers },
  )
  cleanup.push(() => host.close())
  server.name = 'changed'
  server.env!.TEST_SUFFIX = ' changed'
  servers.length = 0
  await writeFile(join(directory, 'mcp.json'), 'invalid replacement configuration')
  const signal = new AbortController().signal
  const listed = await host.execute({ id: 'list', name: 'mcp_list_tools', input: {} }, signal)
  expect(JSON.parse(String(listed))).toEqual({
    servers: [{ name: 'approved', status: 'unchecked', complete: false }],
  })
  const result = await host.execute(
    {
      id: 'call',
      name: 'mcp_call_tool',
      input: { server: 'approved', tool: 'echo', arguments: { message: 'OK' } },
    },
    signal,
  )
  if (typeof result === 'string') throw new Error('Missing host result')
  expect(result.text).toContain('OK original')
  expect(result.text).not.toContain('private-config-marker')
})

it('lists task servers with provider-filled defaults, then discovers tools by exact name', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nawa-mcp-discovery-'))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const servers = [
    {
      name: 'playwright',
      command: process.execPath,
      args: [fileURLToPath(new URL('./fixtures/general-agent-echo-mcp.cjs', import.meta.url))],
      env: { PRIVATE_CONFIG: 'credential-marker' },
    },
    { name: 'cua-driver', command: 'never-launch-this' },
  ]
  const host = createGeneralAgentHostTools(
    directory,
    directory,
    defaultAiSettings,
    false,
    undefined,
    { servers },
  )
  cleanup.push(() => host.close())
  const signal = new AbortController().signal
  const list = async (input: Record<string, unknown>) =>
    JSON.parse(String(await host.execute({ id: 'list', name: 'mcp_list_tools', input }, signal)))
  const defaults = { cursor: '', tool: '', schemaOffset: 0, kind: 'tools', query: 'browser' }
  const expected = { servers: [{ name: 'playwright' }, { name: 'cua-driver' }] }
  expect(await list({ ...defaults, server: '*' })).toMatchObject(expected)
  expect(await list(defaults)).toMatchObject({ source: 'cache', matches: [], total: 0 })
  expect(await list({ ...defaults, server: 'playwright', query: '' })).toMatchObject({
    tools: expect.arrayContaining([expect.objectContaining({ name: 'echo' })]),
  })
  expect(await list({ query: 'echo' })).toMatchObject({
    matches: [{ name: 'echo', server: 'playwright' }],
  })
  const discovery = host.definitions.find((tool) => tool.name === 'mcp_list_tools')
  expect(discovery?.parameters).toMatchObject({
    properties: { server: { enum: ['*', 'playwright', 'cua-driver'] } },
  })
  expect(JSON.stringify(host.definitions)).not.toContain('credential-marker')
  await expect(list({ server: 'other' })).rejects.toThrow(/Unknown MCP server/)
  await expect(list({ server: '*', cursor: 'invalid' })).rejects.toThrow(/server name/)
  await expect(
    host.execute(
      { id: 'call', name: 'mcp_call_tool', input: { server: '*', tool: 'echo', arguments: {} } },
      signal,
    ),
  ).rejects.toThrow(/Unknown MCP server/)
})

it('does not initialize a late MCP client after the task closes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nawa-mcp-dispose-'))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const host = createGeneralAgentHostTools(directory, directory, defaultAiSettings)
  const pending = host.execute(
    { id: 'list', name: 'mcp_list_tools', input: {} },
    new AbortController().signal,
  )
  const rejected = expect(pending).rejects.toThrow(/expired/)
  await host.close()
  await rejected
  await expect(
    host.execute(
      { id: 'list-again', name: 'mcp_list_tools', input: {} },
      new AbortController().signal,
    ),
  ).rejects.toThrow(/expired/)
})

it('ranks exact cached matches before broad hits and pages across servers', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nawa-mcp-query-'))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const host = createGeneralAgentHostTools(
    directory,
    directory,
    defaultAiSettings,
    false,
    undefined,
    {
      servers: [
        {
          name: 'first',
          command: 'unused',
          catalog: Array.from({ length: 13 }, (_, i) => ({ name: 'type_' + i })),
        },
        {
          name: 'second',
          command: 'unused',
          catalog: [{ name: 'Type' }, { name: 'type_hidden' }],
          allowedTools: ['Type'],
        },
      ],
    },
  )
  cleanup.push(() => host.close())
  const search = async (server: string, cursor?: string) =>
    JSON.parse(
      String(
        await host.execute(
          {
            name: 'mcp_list_tools',
            id: 'query',
            input: { server, kind: 'search', query: 'type', cursor },
          },
          new AbortController().signal,
        ),
      ),
    )
  const first = await search('*')
  expect(first).toMatchObject({ source: 'cache', complete: false, total: 14 })
  expect(first.matches[0]).toMatchObject({ name: 'Type', server: 'second' })
  expect(first.matches).toHaveLength(12)
  const rest = await search('*', first.nextCursor)
  expect(rest.complete).toBe(true)
  expect(rest.matches).toHaveLength(2)
  expect(await search('second')).toMatchObject({
    total: 1,
    complete: true,
    matches: [{ name: 'Type' }],
  })
})
