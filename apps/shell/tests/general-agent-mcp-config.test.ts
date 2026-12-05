import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { prepareAgentMcpConfig, readAgentMcpServers } from '../src/main/general-agent/mcp-config'

let directory: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'nawa-mcp-config-'))
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

it('starts empty, reveals a disabled example and preserves existing user configuration', async () => {
  expect(await readAgentMcpServers(directory)).toEqual([])
  const file = await prepareAgentMcpConfig(directory)
  expect(await readAgentMcpServers(directory)).toEqual([])
  expect(JSON.parse(await readFile(file, 'utf8')).mcpServers.deepwiki.disabled).toBe(true)
  const config = {
    mcpServers: {
      docs: { url: 'https://example.org/mcp', headers: { Authorization: 'Bearer token' } },
      local: { type: 'stdio', command: 'node', args: ['server.mjs'], env: { KEY: 'secret' } },
      unused: { disabled: true },
    },
  }
  await writeFile(file, '\ufeff' + JSON.stringify(config))
  await prepareAgentMcpConfig(directory)
  expect(await readAgentMcpServers(directory)).toEqual([
    { name: 'docs', url: 'https://example.org/mcp', headers: { Authorization: 'Bearer token' } },
    { name: 'local', command: 'node', args: ['server.mjs'], env: { KEY: 'secret' } },
  ])
})

it.each([
  ['invalid JSON', '{"secret-token"'],
  [
    'invalid URL',
    JSON.stringify({ mcpServers: { x: { url: 'https://u:secret-token@example.org/mcp' } } }),
  ],
  [
    'invalid header',
    JSON.stringify({
      mcpServers: { x: { url: 'https://example.org/mcp', headers: { auth: 'secret-token\n' } } },
    }),
  ],
  [
    'mixed transports',
    JSON.stringify({
      mcpServers: { x: { url: 'https://example.org/mcp', command: 'secret-token' } },
    }),
  ],
  ['oversized file', ' '.repeat(256 * 1024 + 1)],
])('rejects %s without echoing values to the renderer or the model', async (_label, content) => {
  await writeFile(join(directory, 'mcp.json'), content)
  await expect(readAgentMcpServers(directory)).rejects.toThrow(
    /^General Agent MCP configuration: (?!.*secret-token)/,
  )
})
