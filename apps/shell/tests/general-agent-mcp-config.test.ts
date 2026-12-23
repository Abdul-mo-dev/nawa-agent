import { parse } from 'jsonc-parser'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  prepareAgentMcpConfig,
  readAgentMcpServers as readServers,
  registerAgentMcpServer as register,
  setAgentMcpAutoLaunch as setAuto,
} from '../src/main/general-agent/mcp-config'

export const testVault = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(value),
  decryptString: (value: Buffer) => value.toString(),
}
const readAgentMcpServers = (directory: string) => readServers(directory, testVault)
const registerAgentMcpServer = (
  directory: string,
  input: unknown,
  launch?: Parameters<typeof register>[2],
) => register(directory, input, launch, testVault)
const setAgentMcpAutoLaunch = (directory: string, name: string, enabled: boolean) =>
  setAuto(directory, name, enabled, testVault)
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

it('accepts common configuration dialects, field aliases and configurable limits', async () => {
  const file = join(directory, 'mcp.json')
  await writeFile(
    file,
    `{
      // Comments and trailing commas are accepted for compatibility with other MCP clients.
      "servers": {
        "remote-sse": {
          "type": "SSE",
          "url": "https://example.org/sse",
          "headers": { "Authorization": "Bearer token" },
          "connectTimeoutMs": 1000,
          "callTimeoutMs": 3600000,
        },
        "local": {
          "transport": "stdio",
          "command": "node",
          "args": ["server.mjs"],
          "cwd": "./tools",
          "callTimeoutMs": 120000,
        },
      },
    }`,
  )
  expect(await readAgentMcpServers(directory)).toEqual([
    {
      name: 'remote-sse',
      url: 'https://example.org/sse',
      headers: { Authorization: 'Bearer token' },
      transport: 'sse',
      connectTimeoutMs: 1000,
      callTimeoutMs: 3600000,
    },
    {
      name: 'local',
      command: 'node',
      args: ['server.mjs'],
      cwd: join(directory, 'tools'),
      callTimeoutMs: 120000,
    },
  ])
})

it('accepts an editor-style mcp.servers map', async () => {
  await writeFile(
    join(directory, 'mcp.json'),
    JSON.stringify({
      mcp: {
        servers: {
          docs: { type: 'streamableHttp', url: 'https://example.org/mcp' },
        },
      },
    }),
  )
  expect(await readAgentMcpServers(directory)).toEqual([
    { name: 'docs', url: 'https://example.org/mcp' },
  ])
})

it('registers remote servers while preserving existing configuration and rejecting duplicates', async () => {
  const file = join(directory, 'mcp.json')
  await writeFile(
    file,
    '{"mcp":{"servers":{"local":{"command":"node","cwd":"tools"},},"other":true}}',
  )
  const remote = {
    name: 'docs',
    url: 'https://example.org/mcp',
    transport: 'http',
    headers: { Authorization: 'Bearer example-token' },
  }
  expect(await registerAgentMcpServer(directory, remote)).toEqual(['local', 'docs'])
  expect(await readAgentMcpServers(directory)).toEqual([
    { name: 'local', command: 'node', cwd: join(directory, 'tools') },
    { name: 'docs', url: remote.url, headers: remote.headers },
  ])
  const saved = await readFile(file, 'utf8')
  expect(saved).not.toContain('example-token')
  expect(parse(saved, [], { allowTrailingComma: true }).mcp.other).toBe(true)
  await expect(
    registerAgentMcpServer(directory, { ...remote, url: 'https://other.example/mcp' }),
  ).rejects.toThrow('already exists')
  await expect(
    registerAgentMcpServer(directory, {
      ...remote,
      name: 'invalid',
      headers: { Authorization: 'secret\n' },
    }),
  ).rejects.toThrow('invalid HTTP header')
  expect(await readFile(file, 'utf8')).toBe(saved)
})

it('registers on a fresh profile and can enable the disabled DeepWiki example', async () => {
  expect(
    await registerAgentMcpServer(directory, {
      name: 'public',
      url: 'https://example.org/sse',
      transport: 'sse',
    }),
  ).toEqual(['public'])
  expect(await readAgentMcpServers(directory)).toEqual([
    { name: 'public', url: 'https://example.org/sse', transport: 'sse' },
  ])
  await rm(join(directory, 'mcp.json'))
  await prepareAgentMcpConfig(directory)
  expect(
    await registerAgentMcpServer(directory, {
      name: 'deepwiki',
      url: 'https://mcp.deepwiki.com/mcp',
      transport: 'http',
    }),
  ).toEqual(['deepwiki'])
})

it('reads legacy package runners outside the task folder and preserves launch preferences', async () => {
  await writeFile(
    join(directory, 'mcp.json'),
    JSON.stringify({
      servers: {
        'npm-tools': {
          command: 'npx',
          args: ['--yes', '--', '@scope/server@1.0.0', '--port', '123'],
          env: { API_KEY: 'example' },
          autoLaunch: false,
          connectTimeoutMs: 300000,
        },
        'python-tools': {
          command: 'uvx',
          args: ['--from', 'example-mcp', 'example-server', '--stdio'],
          connectTimeoutMs: 300000,
        },
      },
    }),
  )
  expect(await readAgentMcpServers(directory)).toEqual([
    {
      name: 'npm-tools',
      cwd: directory,
      command: 'npx',
      args: ['--yes', '--', '@scope/server@1.0.0', '--port', '123'],
      env: { API_KEY: 'example' },
      autoLaunch: false,
      connectTimeoutMs: 300000,
    },
    {
      name: 'python-tools',
      cwd: directory,
      command: 'uvx',
      args: ['--from', 'example-mcp', 'example-server', '--stdio'],
      connectTimeoutMs: 300000,
    },
  ])
  await setAgentMcpAutoLaunch(directory, 'npm-tools', true)
  expect((await readAgentMcpServers(directory))[0]).not.toHaveProperty('autoLaunch')
  await setAgentMcpAutoLaunch(directory, 'python-tools', false)
  expect((await readAgentMcpServers(directory))[1]).toHaveProperty('autoLaunch', false)
})

it.each([
  ['invalid JSON', '{"secret-token"'],
  [
    'invalid transport',
    JSON.stringify({
      mcpServers: {
        x: { type: 'websocket', url: 'https://example.org/mcp', secret: 'secret-token' },
      },
    }),
  ],
  [
    'invalid timeout',
    JSON.stringify({
      mcpServers: {
        x: { url: 'https://example.org/mcp', callTimeoutMs: 999, secret: 'secret-token' },
      },
    }),
  ],
  [
    'invalid working directory',
    JSON.stringify({
      mcpServers: { x: { command: 'node', cwd: '', secret: 'secret-token' } },
    }),
  ],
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
