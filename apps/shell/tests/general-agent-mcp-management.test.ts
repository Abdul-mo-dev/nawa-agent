import { mkdtemp, writeFile, readFile, mkdir, rm, utimes, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, afterEach, expect, it } from 'vitest'
import { McpManagement } from '../src/main/general-agent/mcp-management'
import { GeneralAgentMcpClient } from '../src/main/general-agent/mcp-client'
import { sweepMcpResults } from '../src/main/general-agent/mcp-results'
import { readAgentMcpServers } from '../src/main/general-agent/mcp-config'
import { installPackage } from '../src/main/general-agent/mcp-packages'
const fixture = fileURLToPath(new URL('./fixtures/general-agent-echo-mcp.cjs', import.meta.url))
const local = { command: process.execPath, args: [fixture] }
const vault = {
  isEncryptionAvailable: () => true,
  encryptString: (text: string) => Buffer.from(text),
  decryptString: (value: Buffer) => value.toString(),
}
let directory: string
let manager: McpManagement
const clients: GeneralAgentMcpClient[] = []
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'nawa-managed-'))
  manager = new McpManagement(directory, vault, async () => {})
})
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()))
  await manager.close()
  await rm(directory, { recursive: true, force: true, maxRetries: 3 })
})
async function config(servers: unknown) {
  await writeFile(join(directory, 'mcp.json'), JSON.stringify({ servers }))
}
async function task(chat: string, access?: Record<string, string[] | null>) {
  const servers = await manager.snapshot(access)
  const client = new GeneralAgentMcpClient(servers, directory)
  manager.runtime.track(client, chat, directory, servers)
  clients.push(client)
  return client
}
const action = (action: string, name = 'echo', fields: Record<string, unknown> = {}) =>
  manager.handle('manageMcp', { action, name, ...fields })

it('protects credentials, preserves comments and unrelated values, and detects edited targets', async () => {
  const path = join(directory, 'mcp.json')
  await writeFile(
    path,
    '{ // keep me\n"n": 1.0e2, "servers":{"echo":{"url":"https://example.org/mcp","headers":{"Authorization":"Bearer sensitive-token"},},},}',
  )
  await action('protect')
  const saved = await readFile(path, 'utf8')
  expect(saved).toContain('// keep me')
  expect(saved).toContain('1.0e2')
  expect(saved).not.toContain('sensitive-token')
  expect(await manager.snapshot()).toMatchObject([
    { headers: { Authorization: 'Bearer sensitive-token' } },
  ])
  expect(JSON.stringify(await manager.handle('mcpInventory', null))).not.toContain(
    'sensitive-token',
  )
  await writeFile(path, saved.replace('example.org', 'other.example'))
  expect(await manager.snapshot()).toEqual([])
  await action('edit', 'echo', { credentials: { 'X-Key': 'replacement' } })
  expect(await manager.snapshot()).toMatchObject([{ headers: { 'X-Key': 'replacement' } }])
  await action('edit', 'echo', { credentials: null })
  expect((await manager.snapshot())[0]).not.toHaveProperty('headers')
})

it('keeps valid entries and unrelated tasks available, reports errors and bounds snapshots', async () => {
  await config({ bad: { url: 'invalid' }, good: local })
  expect(await manager.snapshot()).toMatchObject([{ name: 'good' }])
  await expect(readAgentMcpServers(directory)).rejects.toThrow('HTTP')
  await config(Object.fromEntries(Array.from({ length: 129 }, (_, i) => ['s' + i, local])))
  expect(await manager.snapshot()).toHaveLength(128)
  await expect(readAgentMcpServers(directory)).rejects.toThrow('128')
  await writeFile(join(directory, 'mcp.json'), '{')
  expect(await manager.snapshot()).toEqual([])
  expect(await manager.handle('mcpInventory', null)).toMatchObject({
    warnings: [expect.any(String)],
  })
})

it('isolates tasks by default and invalidates active and unstarted snapshots when stopped or edited', async () => {
  await config({ echo: local })
  const a = await task('first')
  const b = await task('second')
  await Promise.all([a.listTools('echo'), b.listTools('echo')])
  expect(a.shareConnection('echo')?.client).not.toBe(b.shareConnection('echo')?.client)
  expect(manager.runtime.owners('echo')).toEqual(['first', 'second'])
  const snapshot = await manager.snapshot()
  await action('stopAll')
  expect(manager.runtime.owners('echo')).toEqual([])
  await expect(a.listTools('echo')).rejects.toThrow(/stopped/)
  const delayed = new GeneralAgentMcpClient(snapshot, directory)
  clients.push(delayed)
  manager.runtime.track(delayed, 'delayed', directory, snapshot)
  await expect(delayed.listTools('echo')).rejects.toThrow(/stopped/)
  const c = await task('third')
  await c.listTools('echo')
  await config({ echo: { ...local, disabled: true } })
  await manager.refresh()
  await expect(c.listTools('echo')).rejects.toThrow(/stopped/)
})

it('reuses a conversation session only within its owner and serializes exclusive desktop access', async () => {
  await config({
    echo: { ...local, scope: 'conversation', desktop: true },
    other: { ...local, desktop: true },
  })
  const a = await task('first')
  const b = await task('second')
  await a.listTools('echo')
  const original = a.shareConnection('echo')?.client
  await expect(b.listTools('other')).rejects.toThrow('desktop')
  await a.close()
  await expect(b.listTools('echo')).rejects.toThrow('another conversation')
  const c = await task('first')
  await c.listTools('echo')
  expect(c.shareConnection('echo')?.client).toBe(original)
  await action('enable', 'echo', { enabled: false })
  await b.listTools('other')
})

it('filters discovery, cached search and calls by specialist permissions', async () => {
  await config({ echo: local, other: local })
  await action('test')
  const a = await task('a', { echo: ['other'] })
  expect(a.listServers().map((item) => item.name)).toEqual(['echo'])
  expect(a.searchTools('echo')).toEqual([])
  expect((await a.listTools('echo')).tools).toEqual([])
  await expect(a.callTool('echo', 'echo', {})).rejects.toThrow('disabled')
  await expect(a.listTools('other')).rejects.toThrow('Unknown')
  const b = await task('b', { echo: ['echo'] })
  expect(b.searchTools('echo')).toMatchObject([{ name: 'echo' }])
  await action('remove')
  expect(await manager.snapshot()).toMatchObject([{ name: 'other' }])
})
it('prunes stale results across conversations while preserving fresh and unrelated paths', async () => {
  for (const chat of ['one', 'two']) {
    for (const name of ['task-old', 'task-new', 'other']) {
      const path = join(directory, 'sessions', chat, 'mcp-results', name)
      await mkdir(path, { recursive: true })
      if (name !== 'task-new') await utimes(path, new Date(0), new Date(0))
    }
  }
  await sweepMcpResults(directory)
  for (const chat of ['one', 'two']) {
    const root = join(directory, 'sessions', chat, 'mcp-results')
    await expect(access(join(root, 'task-old'))).rejects.toThrow()
    await access(join(root, 'task-new'))
    await access(join(root, 'other'))
  }
})
it('rejects path and URL package specifications before starting a runner', async () => {
  for (const spec of [
    '../outside',
    'file:/tmp/pkg',
    'https://example.org',
    '--help',
    '@bad/../x',
  ]) {
    await expect(
      installPackage(directory, 'echo', 'npm', spec, undefined, new AbortController().signal),
    ).rejects.toThrow('registry')
  }
})

it('transfers a Settings session to one task by default and keeps sharing opt-in', async () => {
  await config({ echo: local, shared: { ...local, scope: 'shared' } })
  await manager.handle('launchMcpServer', 'echo')
  const a = await task('first')
  await a.listTools('echo')
  await a.listTools('shared')
  const original = a.shareConnection('shared')?.client
  const b = await task('second')
  await expect(b.listTools('shared')).rejects.toThrow('in use')
  await a.close()
  expect(manager.runtime.running('echo')).toBe(false)
  expect(manager.runtime.running('shared')).toBe(true)
  await b.listTools('shared')
  expect(b.shareConnection('shared')?.client).toBe(original)
})
it('requires an observation after a desktop action and releases control after stop', async () => {
  await config({ echo: { ...local, desktop: true } })
  const a = await task('first')
  await a.callTool('echo', 'echo', { message: 'click' })
  await expect(a.callTool('echo', 'echo', { message: 'click again' })).rejects.toThrow('Observe')
  await a.callTool('echo', 'echo', { action: 'screenshot', message: 'observe' })
  await a.callTool('echo', 'echo', { message: 'next' })
})
it('refuses to save secrets without secure OS storage', async () => {
  const locked = new McpManagement(
    directory,
    { ...vault, isEncryptionAvailable: () => false },
    async () => {},
  )
  try {
    await expect(
      locked.handle('registerMcpServer', {
        name: 'remote',
        url: 'https://example.org',
        transport: 'http',
        headers: { Authorization: 'Bearer example' },
      }),
    ).rejects.toThrow('Secure storage')
    await expect(access(join(directory, 'mcp.json'))).rejects.toThrow()
  } finally {
    await locked.close()
  }
})

it('checks OAuth state on a loopback callback and protects the returned token', async () => {
  const original = global.fetch
  global.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))

    let data
    if (url.pathname.includes('oauth-protected-resource'))
      data = {
        resource: 'https://fixture.example/mcp',
        authorization_servers: ['https://issuer.example'],
      }
    else if (url.pathname.includes('oauth-authorization-server'))
      data = {
        issuer: 'https://issuer.example',
        authorization_endpoint: 'https://issuer.example/auth',
        token_endpoint: 'https://issuer.example/token',
        registration_endpoint: 'https://issuer.example/register',
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code'],
        code_challenge_methods_supported: ['S256'],
      }
    else if (url.pathname === '/register')
      data = { ...JSON.parse(String(init?.body)), client_id: 'fixture' }
    else if (url.pathname === '/token')
      data = { access_token: 'fixture-test', token_type: 'Bearer' }
    else return new Response(null, { status: 404 })
    return Response.json(data)
  }
  const mgr = new McpManagement(directory, vault, async (target) => {
    const auth = new URL(target)
    expect(auth.searchParams.get('code_challenge_method')).toBe('S256')
    const callback = new URL(auth.searchParams.get('redirect_uri')!)
    expect((await original(callback)).status).toBe(400)
    callback.searchParams.set('state', auth.searchParams.get('state')!)
    callback.searchParams.set('code', 'approved')
    const response = await original(callback)
    expect(response.status).toBe(200)
  })
  try {
    await mgr.handle('registerMcpServer', {
      name: 'oauth',
      transport: 'http',
      url: 'https://fixture.example/mcp',
      oauth: true,
    })
    expect(await mgr.snapshot()).toMatchObject([
      { headers: { Authorization: 'Bearer fixture-test' } },
    ])
    expect(await readFile(join(directory, 'mcp.json'), 'utf8')).not.toContain('fixture-test')
  } finally {
    global.fetch = original
    await mgr.close()
  }
})

it('persists opt-in skills for future turns without changing access or restarting a live session', async () => {
  const computer = { engine: 'hcu', limit: 4, background: false, apps: [] }
  await config({
    echo: { ...local, env: { NAWA_FIXTURE_COMPUTER: '1' }, scope: 'task', desktop: true, computer },
  })
  const before = await manager.snapshot()
  const client = await task('active')
  await client.listTools('echo')
  const connection = client.shareConnection('echo')!.client
  await action('setComputerSkill', 'echo', { enabled: true })
  expect(before[0].computer?.skill).toBeUndefined()
  expect((await readAgentMcpServers(directory, vault))[0].computer).toEqual({
    ...computer,
    skill: true,
  })
  expect((await manager.snapshot({ echo: ['AX'] }))[0]).toMatchObject({
    allowedTools: ['AX'],
    computer: { skill: true },
  })
  expect(await manager.snapshot({})).toEqual([])
  await expect(action('setComputerSkill', 'echo', { enabled: 'yes' })).rejects.toThrow(/skill/)
  await action('setComputerSkill', 'echo', { enabled: false })
  expect((await manager.snapshot())[0].computer).toEqual({ ...computer, skill: false })
  expect(client.shareConnection('echo')!.client).toBe(connection)
  expect(manager.runtime.computerStatus()).toEqual(['echo'])
})

it('filters the live desktop catalog, charges each step and revokes sessions on emergency stop', async () => {
  await config({
    echo: {
      ...local,
      env: { NAWA_FIXTURE_COMPUTER: '1' },
      scope: 'task',
      desktop: true,
      computer: { engine: 'hcu', limit: 4, background: false, apps: [] },
    },
  })
  const a = await task('first')
  const tools = await a.listTools('echo')
  expect(tools.tools.map((t) => t.name)).toEqual(['AX', 'GUI'])
  expect(manager.runtime.computerStatus()).toEqual(['echo'])
  await expect(a.callTool('echo', 'run_script', {})).rejects.toThrow(/disabled/)
  await a.callTool('echo', 'AX', { mode: 'observe' })
  await a.callTool('echo', 'GUI', { actions: [{ type: 'click' }, { type: 'click' }] })
  expect(a.listServers()[0]).toMatchObject({ remaining: 1 })
  await expect(a.callTool('echo', 'GUI', { actions: [{ type: 'click' }] })).rejects.toThrow(
    /Observe/,
  )
  await a.callTool('echo', 'GUI', { actions: [{ type: 'screenshot' }] })
  await expect(a.callTool('echo', 'AX', { mode: 'observe' })).rejects.toThrow(/limit/)
  await manager.handle('manageMcp', { action: 'stopComputer' })
  expect(manager.runtime.computerStatus()).toEqual([])
  await expect(a.listTools('echo')).rejects.toThrow(/stopped/)
})
it.runIf(process.platform === 'win32')(
  'does not save HCU when its Windows provider is missing',
  async () => {
    await expect(
      action('setupComputer', 'hybrid-computer-use', {
        command: join(directory, 'computer-use.exe'),
        autoLaunch: true,
        computer: { engine: 'hcu', limit: 20, background: false, apps: [] },
      }),
    ).rejects.toThrow('computer-use-windows-provider.exe')
    expect(await manager.snapshot()).toEqual([])
    expect(manager.runtime.running('hybrid-computer-use')).toBe(false)
  },
)

it('rejects a computer-use executable with no compatible tools', async () => {
  await config({
    echo: {
      ...local,
      scope: 'task',
      desktop: true,
      computer: { engine: 'hcu', limit: 4, background: false, apps: [] },
    },
  })
  await expect(action('test')).rejects.toThrow(/compatible/)
})
