import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentRuntimeContext } from '../src/shared/general-agent-context'

const state = vi.hoisted(() => ({
  workers: [] as Array<{
    emit: (name: string, value: unknown) => boolean
    data: Record<string, unknown>
    env: NodeJS.ProcessEnv
  }>,
}))
vi.mock('node:worker_threads', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    Worker: class extends EventEmitter {
      data: Record<string, unknown>
      env: NodeJS.ProcessEnv
      constructor(
        _path: string,
        options: { workerData: Record<string, unknown>; env: NodeJS.ProcessEnv },
      ) {
        super()
        this.data = options.workerData
        this.env = options.env
        state.workers.push(this)
      }
      postMessage = vi.fn()
      terminate = vi.fn(async () => 0)
    },
  }
})
vi.mock('../src/main/general-agent/pi-worker.mjs?asset', () => ({ default: 'fixture-worker' }))
import { runPiTurn } from '../src/main/general-agent/pi'

afterEach(() => {
  state.workers.length = 0
  vi.unstubAllEnvs()
})

it('passes accepted instruction snapshots to the worker while keeping MCP credentials in main', async () => {
  vi.stubEnv('NAWA_GOOGLE_CLIENT_SECRET', 'main-only-oauth-client-secret')
  vi.stubEnv('NAWA_GOOGLE_CLIENT_ID', 'public-client-id')
  vi.stubEnv('NAWA_AGENT_PRESERVED_SETTING', 'preserved-setting')
  if (process.platform !== 'win32')
    vi.stubEnv('nawa_google_client_secret', 'mixed-case-client-secret')
  const context: AgentRuntimeContext = {
    snapshot: {
      version: 1,
      taskId: 'task',
      capturedAt: 1,
      cwd: '/project',
      model: { profileId: 'model', id: 'fixture', name: 'Fixture' },
      reasoning: { requested: 'default', effective: 'default', protocol: 'none' },
      skills: [],
      instructions: [],
      connections: ['remote', 'local'],
      projectInstructions: true,
      approvalMode: 'ask',
    },
    skills: [{ id: 'one', name: 'One', description: '', body: 'Selected skill snapshot.' }],
    instructions: [{ path: '/project/AGENTS.md', scope: '/project', content: 'Project snapshot.' }],
  }
  const running = runPiTurn({
    cwd: '/project',
    sessionDir: '/session',
    prompt: 'Task',
    context,
    model: {
      id: 'fixture',
      api: 'openai-completions',
      baseUrl: 'http://127.0.0.1/v1',
      apiKey: 'model-key',
    },
    mcpServers: [
      {
        name: 'remote',
        url: 'https://example.invalid/mcp',
        headers: { Authorization: 'private-mcp-token' },
      },
      {
        name: 'local',
        command: 'node',
        args: ['server.cjs'],
        env: { PRIVATE_KEY: 'private-process-key' },
      },
    ],
    signal: new AbortController().signal,
    approve: async () => true,
    onText: () => {},
    onTool: () => {},
  })
  const worker = state.workers[0]!
  expect(worker).toBeInstanceOf(EventEmitter)
  expect(worker.data.context).toEqual(context)
  expect(worker.data).not.toHaveProperty('mcpServers')
  const serialized = JSON.stringify(worker.data)
  expect(serialized).not.toContain('private-mcp-token')
  expect(serialized).not.toContain('private-process-key')
  expect(serialized).not.toContain('https://example.invalid/mcp')
  expect(worker.data.model).toMatchObject({ apiKey: 'model-key' })
  expect(worker.env).not.toHaveProperty('NAWA_GOOGLE_CLIENT_SECRET')
  expect(worker.env).not.toHaveProperty('nawa_google_client_secret')
  expect(JSON.stringify(worker.env)).not.toContain('main-only-oauth-client-secret')
  expect(JSON.stringify(worker.env)).not.toContain('mixed-case-client-secret')
  expect(worker.env).toMatchObject({
    NAWA_GOOGLE_CLIENT_ID: 'public-client-id',
    NAWA_AGENT_PRESERVED_SETTING: 'preserved-setting',
  })
  expect(process.env.NAWA_GOOGLE_CLIENT_SECRET).toBe('main-only-oauth-client-secret')
  worker.emit('message', { kind: 'done' })
  await running
})
