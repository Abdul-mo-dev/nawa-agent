import { mkdtemp, writeFile, readFile, mkdir, rm, utimes, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { McpManagement } from '../src/main/general-agent/mcp-management'
import { GeneralAgentMcpClient } from '../src/main/general-agent/mcp-client'
import { sweepMcpResults } from '../src/main/general-agent/mcp-results'
import { readAgentMcpServers } from '../src/main/general-agent/mcp-config'
import { installPackage } from '../src/main/general-agent/mcp-packages'
import { cuaTools, deskDiveTools, engines } from '../src/shared/computer-use'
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
  await b.listTools('other')
  await a.callTool('echo', 'echo', { message: 'control' })
  await expect(b.callTool('other', 'echo', { message: 'blocked' })).rejects.toThrow('desktop')
  await a.close()
  expect(manager.runtime.computerStatus()).toEqual(['other'])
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
  const computer = { engine: 'cua', limit: 4, background: true, apps: [process.execPath] }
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
  expect((await manager.snapshot({ echo: ['get_window_state'] }))[0]).toMatchObject({
    allowedTools: ['get_window_state'],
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
      computer: { engine: 'cua', limit: 4, background: true, apps: [process.execPath] },
    },
  })
  const a = await task('first')
  const tools = await a.listTools('echo')
  expect(tools.tools.map((t) => t.name)).toEqual([
    'get_window_state',
    'click',
    'run_steps',
    'get_session',
    'verify_state',
  ])
  expect(manager.runtime.computerStatus()).toEqual(['echo'])
  await expect(a.callTool('echo', 'run_script', {})).rejects.toThrow(/disabled/)
  await a.callTool('echo', 'get_window_state', { pid: 42, window_id: 87 })
  await a.callTool('echo', 'run_steps', {
    pid: 42,
    window_id: 87,
    steps: Array(2).fill({ tool: 'click', args: {} }),
  })
  expect(a.listServers()[0]).toMatchObject({
    remaining: 1,
    mode: 'background',
    backgroundOnly: true,
  })
  await expect(a.callTool('echo', 'click', {})).rejects.toThrow(/Observe/)
  await a.callTool('echo', 'get_window_state', {})
  await expect(a.callTool('echo', 'get_window_state', { mode: 'observe' })).rejects.toThrow(/limit/)
  await manager.handle('manageMcp', { action: 'stopComputer' })
  expect(manager.runtime.computerStatus()).toEqual([])
  await expect(a.listTools('echo')).rejects.toThrow(/stopped/)
})
it('keeps retired computer settings dormant across edits without blocking custom server names', async () => {
  const legacy = Object.fromEntries(
    ['hcu', 'windows', 'terminator'].map((engine) => [
      engine,
      {
        ...local,
        desktop: true,
        scope: 'task',
        computer: { engine, limit: 10, background: false, apps: [] },
      },
    ]),
  )
  await config({ ...legacy, 'windows-mcp': { ...local, autoLaunch: false } })
  expect((await manager.snapshot()).map((s) => s.name)).toEqual(['windows-mcp'])
  expect(await manager.handle('mcpInventory', null)).toMatchObject({
    servers: [{ name: 'windows-mcp' }],
    warnings: [],
  })
  await action('enable', 'windows-mcp', { enabled: false })
  expect(JSON.parse(await readFile(join(directory, 'mcp.json'), 'utf8')).servers).toMatchObject(
    legacy,
  )
  expect(await manager.snapshot()).toEqual([])
})

it('rejects a computer-use executable with no compatible tools', async () => {
  await config({
    echo: {
      ...local,
      scope: 'task',
      desktop: true,
      computer: { engine: 'cua', limit: 4, background: true, apps: [process.execPath] },
    },
  })
  await expect(action('test')).rejects.toThrow(/compatible/)
})

async function liveProperties(client: GeneralAgentMcpClient, server: string, name: string) {
  let offset = 0,
    json = ''
  for (;;) {
    const item = (await client.listTools(server, undefined, undefined, name, offset)).tools[0]
    if ('inputSchema' in item) return item.inputSchema.properties
    if (!('schemaJson' in item)) throw Error('Expected a tool schema')
    json += item.schemaJson
    if (!item.nextSchemaOffset) return JSON.parse(json).properties
    offset = item.nextSchemaOffset
  }
}

it.runIf(process.platform === 'win32' && process.env.NAWA_TEST_CUA === '1')(
  'installs Cua and publishes only background actions from the real catalog',
  async () => {
    const name = engines.cua.server
    const path = join(directory, 'fixture.exe')
    await writeFile(path, 'fixture')
    const computer = { engine: 'cua', limit: 10, apps: [path], background: true, skill: true }
    await action('setupComputer', name, { autoLaunch: true, computer })
    const client = await task('live-cua')
    expect(client.listServers()[0]).toMatchObject({
      mode: 'background',
      backgroundOnly: true,
      applications: [path],
    })
    const page = await client.listTools(name)
    expect(page.complete).toBe(true)
    expect(page.tools.map((tool) => tool.name).sort()).toEqual([...cuaTools].sort())
    const click = await liveProperties(client, name, 'click')
    expect(click.delivery_mode.enum).toEqual(['background'])
    expect(click.scope.enum).toEqual(['window'])
    const batch = await liveProperties(client, name, 'run_steps')
    expect(batch).not.toHaveProperty('foreground_fallback')
    expect(batch.steps.items.required).toEqual(['tool', 'args'])
    await expect(client.callTool(name, 'click', { delivery_mode: 'foreground' })).rejects.toThrow(
      /background/,
    )
    await manager.runtime.stopComputer()
    await client.close()
    await action('remove', name)
    expect(await manager.snapshot()).toEqual([])
  },
  120000,
)

const deskDivePolicy = { engine: 'deskdive', limit: 6, background: false, apps: [], skill: true }
it.runIf(process.env.NAWA_TEST_DESKDIVE === '1')(
  'installs and checks the pinned native DeskDive MCP without desktop input',
  async () => {
    await action('setupComputer', 'deskdive', { autoLaunch: true, computer: deskDivePolicy })
    expect(manager.runtime.running('deskdive')).toBe(true)
    expect(await manager.handle('mcpInventory', null)).toMatchObject({
      servers: [{ package: { source: 'native', version: engines.deskdive.version } }],
    })
    const [saved] = await manager.snapshot()
    expect(saved).toMatchObject({
      desktop: true,
      scope: 'task',
      computer: deskDivePolicy,
      args: ['mcp', '--review-policy', 'standard'],
    })
    const client = await task('live-deskdive')
    const page = await client.listTools('deskdive')
    expect(page.tools.map((tool) => tool.name).sort()).toEqual([...deskDiveTools].sort())
    expect(page.complete).toBe(true)
    const props = await liveProperties(client, 'deskdive', 'desktop_act')
    expect(props.action.properties.click.properties.count.maximum).toBe(3)
    expect(props.action.properties).not.toHaveProperty('hold')
    expect(Object.keys(props.update.properties)).toEqual(['block'])
    expect(
      JSON.stringify(await client.listTools('deskdive', undefined, undefined, 'session_status')),
    ).not.toContain('take_command')
    const status = await client.callTool('deskdive', 'session_status', {})
    expect(JSON.stringify(status.content)).toContain('host_capabilities')
    expect(status.isError).toBeFalsy()
    await manager.runtime.stopComputer()
    expect(manager.runtime.running('deskdive')).toBe(false)
    await client.close()
    await action('remove', 'deskdive')
    expect(await manager.snapshot()).toEqual([])
  },
  120000,
)

const deskDiveFixture = (hud = 'on') => ({
  command: process.execPath,
  args: [join(fixture, '..', 'deskdive-mcp.cjs')],
  scope: 'task',
  desktop: true,
  env: { LOG: join(directory, 'calls.txt'), HUD: hud },
  computer: deskDivePolicy,
})
it.each([true, false])(
  'enforces DeskDive observation and stops the live session on emergency stop (borrowed=%s)',
  async (borrowed) => {
    await config({ deskdive: deskDiveFixture() })
    if (borrowed) await manager.handle('launchMcpServer', 'deskdive')
    const client = await task('control')
    const server = 'deskdive'
    const tools = await client.listTools(server)
    expect(tools.tools.map((t) => t.name).sort()).toEqual([...deskDiveTools].sort())
    const input = { action: { text: 'demo' } }
    await expect(client.callTool(server, 'desktop_act', input)).rejects.toThrow(/desktop_observe/)
    await client.callTool(server, 'desktop_observe', {}, undefined, true)
    await client.callTool(server, 'desktop_act', input)
    await client.callTool(server, 'session_status', {})
    await expect(client.callTool(server, 'desktop_act', input)).rejects.toThrow(/desktop_observe/)
    await client.callTool(server, 'desktop_observe', {}, undefined, true)
    await client.callTool(server, 'desktop_act', {
      request_id: '7',
      workflow: {
        steps: [{ move: { point: { x: 0.4, y: 0.5 } } }, { type_text: { text: 'sample' } }],
      },
    })
    expect(client.listServers()[0]).toMatchObject({ remaining: 0 })
    await expect(client.callTool(server, 'desktop_observe', {}, undefined, true)).rejects.toThrow(
      /limit/,
    )
    await manager.runtime.stopComputer()
    const calls = (await readFile(join(directory, 'calls.txt'), 'utf8')).trim().split('\n')
    expect(calls.at(-1)).toBe('session_stop')
    expect(calls.filter((tool) => tool === 'session_stop')).toHaveLength(1)
    expect(manager.runtime.computerStatus()).toEqual([])
    await expect(client.callTool(server, 'session_status', {})).rejects.toThrow(/stopped/)
  },
)
it('rejects an unmonitored DeskDive host on launch and before input', async () => {
  await config({ deskdive: deskDiveFixture('off') })
  await expect(manager.handle('launchMcpServer', 'deskdive')).rejects.toThrow(
    /confirmation overlay/,
  )
  const client = await task('test')
  await client.callTool('deskdive', 'desktop_observe', {}, undefined, true)
  await expect(
    client.callTool('deskdive', 'desktop_act', { action: { text: 'not sent' } }),
  ).rejects.toThrow(/confirmation overlay/)
  expect(await readFile(join(directory, 'calls.txt'), 'utf8')).not.toContain('desktop_act')
})

it.each(['paused', 'reviewing'])(
  'reports %s to chat and prevents input on handoff',
  async (state) => {
    const server = deskDiveFixture()
    await config({ deskdive: { ...server, env: { ...server.env, STATE: state } } })
    const client = await task('handoff')
    await client.callTool('deskdive', 'desktop_observe', {}, undefined, true)
    expect(await manager.runtime.deskDiveSupervision()).toBe(state)
    await expect(
      client.callTool('deskdive', 'desktop_act', { action: { text: 'not sent' } }),
    ).rejects.toThrow(/desktop_observe|paused/)
    expect(await readFile(join(directory, 'calls.txt'), 'utf8')).not.toContain('desktop_act')
  },
)
it('requires a full observation for a guarded workflow and refuses stale observations', async () => {
  await config({ deskdive: deskDiveFixture() })
  const client = await task('viewport')
  await client.callTool(
    'deskdive',
    'desktop_observe',
    { roi: { x: 0, y: 0, width: 2, height: 2 } },
    undefined,
    true,
  )
  await expect(
    client.callTool('deskdive', 'desktop_act', {
      workflow: { steps: [{ type_text: { text: 'sample' } }] },
      request_id: '3',
    }),
  ).rejects.toThrow(/fresh full/)
  await expect(
    client.callTool('deskdive', 'desktop_act', { action: { text: 'not sent' } }),
  ).rejects.toThrow(/desktop_observe/)
})

const desktopInput = { action: { text: 'test' } }
const desktopWorkflow = {
  request_id: '5',
  workflow: { steps: [{ type_text: { text: 'sample' } }] },
}
const cuaFixture = {
  ...local,
  scope: 'task',
  desktop: true,
  computer: { engine: 'cua', limit: 50, background: true, apps: [process.execPath] },
  env: { NAWA_FIXTURE_COMPUTER: '1' },
}
const windowRef = { pid: 42, window_id: 87 }

it('requires usable delivered pixels and full coverage for DeskDive workflows', async () => {
  const server = deskDiveFixture()
  await config({ desk: { ...server, computer: { ...deskDivePolicy, limit: 24 } } })
  const client = await task('screen')
  for (const [args, vision] of [
    [{}, false],
    [{ include_image: false }, true],
    [{ since_observation_id: '5' }, true],
  ] as const) {
    await client.callTool('desk', 'desktop_observe', args, undefined, vision)
    await expect(client.callTool('desk', 'desktop_act', desktopInput)).rejects.toThrow(
      /desktop_observe/,
    )
  }
  await client.callTool('desk', 'desktop_observe', {}, undefined, true, undefined, {
    x: 5,
    y: 5,
    width: 5,
    height: 5,
  })
  await expect(client.callTool('desk', 'desktop_act', desktopWorkflow)).rejects.toThrow(
    /fresh full/,
  )
  const preview = await client.callTool('desk', 'desktop_observe', {}, undefined, true, undefined, {
    x: 0,
    y: 0,
    width: 1,
    height: 1,
  })
  expect(preview.images).toHaveLength(1)
  await expect(client.callTool('desk', 'desktop_act', desktopWorkflow)).rejects.toThrow(
    /fresh full/,
  )
  expect(await readFile(server.env.LOG, 'utf8')).not.toContain('desktop_act')
})

it('does not authorize a DeskDive action with a screenshot over the decoder budget', async () => {
  await config({ desk: deskDiveFixture() })
  const client = await task('budget')
  await client.listTools('desk')
  const connection = client.shareConnection('desk')!
  const oversized = 'iVBORw0KGgoA' + 'A'.repeat(32 * 1024 * 1024)
  const call = vi.spyOn(connection.client, 'callTool').mockResolvedValueOnce({
    content: [{ type: 'image', mimeType: 'image/png', data: oversized }],
    structuredContent: { bounds: { width: 1, height: 1 } },
  })
  try {
    const result = await client.callTool('desk', 'desktop_observe', {}, undefined, true)
    expect(result.images).toBeUndefined()
    await expect(client.callTool('desk', 'desktop_act', desktopInput)).rejects.toThrow(
      /desktop_observe/,
    )
    expect(call).toHaveBeenCalledTimes(1)
  } finally {
    call.mockRestore()
  }
})

it.each([{ IMAGE: 'iVBORw0KGgoAAA==' }, { CROPPED: '1' }])(
  'rejects invalid images or native crops for a full workflow %o',
  async (extra) => {
    const server = deskDiveFixture()
    await config({ desk: { ...server, env: { ...server.env, ...extra } } })
    const client = await task('full')
    const result = await client.callTool('desk', 'desktop_observe', {}, undefined, true)
    if (extra.IMAGE) expect(result.images).toBeUndefined()
    await expect(client.callTool('desk', 'desktop_act', desktopWorkflow)).rejects.toThrow(
      /fresh full/,
    )
    expect(await readFile(server.env.LOG, 'utf8')).not.toContain('desktop_act')
  },
)

it.each(['reviewing', 'paused'])(
  'invalidates the old view across %s and requires a new one after returning to ready',
  async (state) => {
    const server = deskDiveFixture()
    const stateFile = join(directory, 'state')
    await writeFile(stateFile, 'ready')
    await config({ desk: { ...server, env: { ...server.env, STATE_FILE: stateFile } } })
    const client = await task('control')
    await client.callTool('desk', 'desktop_observe', {}, undefined, true)
    await writeFile(stateFile, state)
    expect(await manager.runtime.deskDiveSupervision()).toBe(state)
    await writeFile(stateFile, 'ready')
    await expect(client.callTool('desk', 'desktop_act', desktopInput)).rejects.toThrow(
      /desktop_observe/,
    )
    await client.callTool('desk', 'desktop_observe', {}, undefined, true)
    await client.callTool('desk', 'desktop_act', desktopInput)
    expect((await readFile(server.env.LOG, 'utf8')).match(/desktop_act/g)).toHaveLength(1)
  },
)

it('rejects a Cua window snapshot from a replaced transport', async () => {
  await config({ cua: cuaFixture })
  const client = await task('control')
  await client.callTool('cua', 'get_window_state', windowRef)
  await client.shareConnection('cua')!.client.close()
  await expect(client.callTool('cua', 'click', windowRef)).rejects.toThrow(/get_window_state/)
})

it('reserves the foreground until task closure even after session_stop', async () => {
  await config({ desk: deskDiveFixture() })
  const first = await task('one'),
    second = await task('two')
  await first.callTool('desk', 'desktop_observe', {}, undefined, true)
  await first.callTool('desk', 'session_stop', {})
  expect(second.listServers()[0]).toMatchObject({ availability: 'busy' })
  await expect(second.callTool('desk', 'desktop_observe', {}, undefined, true)).rejects.toThrow(
    /Another task/,
  )
  await first.close()
  expect(second.listServers()[0]).toMatchObject({ availability: 'connected' })
  await second.callTool('desk', 'desktop_observe', {}, undefined, true)
})

it('binds Cua actions and nested steps to a single observed process, window and snapshot', async () => {
  await config({ cua: cuaFixture })
  const client = await task('control')
  const call = (name: string, args: Record<string, unknown> = {}) =>
    client.callTool('cua', name, args)
  const observe = () => call('get_window_state', windowRef)
  await expect(call('click', windowRef)).rejects.toThrow(/get_window_state/)
  await observe()
  await call('click', windowRef)
  await call('get_session')
  await expect(call('click', windowRef)).rejects.toThrow(/get_window_state/)
  for (const input of [
    { pid: 43, window_id: 87 },
    { ...windowRef, window_id: 88 },
    { element_token: 's99999999:0' },
    { ...windowRef, ui_tree_revision: 2 },
    { target: { kind: 'window', pid: 42, window_id: 88 } },
  ]) {
    await observe()
    await expect(call('click', input)).rejects.toThrow(/get_window_state/)
  }
  await observe()
  await call('verify_state', { ...windowRef, message: 'verify_state: unknown' })
  await expect(call('click', windowRef)).rejects.toThrow(/get_window_state/)
  await observe()
  await expect(
    call('run_steps', { ...windowRef, steps: [{ tool: 'click', args: { window_id: 88 } }] }),
  ).rejects.toThrow(/get_window_state/)
  await observe()
  await call('click', { element_token: 's00000001:0', ui_tree_revision: 1 })
})

it('checks specialist dependencies at save and hides unusable actions in older conversations', async () => {
  await config({ desk: deskDiveFixture(), cua: cuaFixture })
  await expect(
    manager.validateSpecialistAccess({ desk: ['desktop_observe', 'desktop_act'] }),
  ).rejects.toThrow(/session_status/)
  await expect(
    manager.validateSpecialistAccess({ cua: ['run_steps', 'get_window_state'] }),
  ).rejects.toThrow(/click/)
  await expect(manager.validateSpecialistAccess({ cua: ['click'] })).rejects.toThrow(
    /get_window_state/,
  )
  await manager.validateSpecialistAccess({
    desk: ['desktop_observe', 'desktop_act', 'session_status'],
    cua: ['get_window_state', 'run_steps', 'click'],
  })
  await action('test', 'desk')
  await action('test', 'cua')
  const client = await task('old', {
    desk: ['desktop_observe', 'desktop_act'],
    cua: ['get_window_state', 'run_steps'],
  })
  expect(client.searchTools('desktop_act')).toEqual([])
  expect(client.searchTools('run_steps')).toEqual([])
  expect((await client.listTools('desk')).tools.map((x) => x.name)).toEqual(['desktop_observe'])
  expect((await client.listTools('cua')).tools.map((x) => x.name)).toEqual(['get_window_state'])
  await expect(client.callTool('desk', 'desktop_act', desktopInput)).rejects.toThrow(/disabled/)
  await expect(client.callTool('cua', 'run_steps', {})).rejects.toThrow(/disabled/)
})

it('does not advertise DeskDive input for text-only tasks or pollute the shared catalog', async () => {
  await config({ desk: deskDiveFixture() })
  await action('test', 'desk')
  const servers = await manager.snapshot(undefined, false)
  const client = new GeneralAgentMcpClient(servers, directory)
  clients.push(client)
  manager.runtime.track(client, 'text', directory, servers)
  expect(client.listServers()[0]).toMatchObject({
    guidance: expect.stringContaining('vision model'),
  })
  expect(client.searchTools('desktop_act')).toEqual([])
  const names = (await client.listTools('desk')).tools.map((t) => t.name)
  expect(names).not.toContain('desktop_act')
  expect(names).toEqual(expect.arrayContaining(['session_status', 'session_stop']))
  expect((await task('vision')).searchTools('desktop_act')).toHaveLength(1)
})

it.each([true, false])(
  'invalidates borrowed catalogs after notification with first borrower page = %s',
  async (listFirst) => {
    await config({
      echo: {
        ...local,
        scope: 'conversation',
        autoLaunch: false,
        env: { NAWA_FIXTURE_DYNAMIC_TOOLS: '1' },
      },
    })
    await manager.handle('launchMcpServer', 'echo')
    const client = await task('first')
    if (listFirst) await client.listTools('echo')
    expect(client.listServers()[0]).toMatchObject({ status: 'checked', complete: true })
    await client.callTool('echo', 'echo', { message: 'notify' })
    expect(client.listServers()[0]).toMatchObject({ status: 'unchecked', complete: false })
    expect(client.searchTools('echo')).toEqual([])
    expect((await client.listTools('echo')).tools.map((t) => t.name)).toEqual(['echo', 'added'])
    expect(client.listServers()[0]).toMatchObject({ status: 'checked', complete: true })
  },
)

it('expires outstanding page cursors when a borrowed catalog changes', async () => {
  await config({
    echo: {
      ...local,
      scope: 'shared',
      env: { NAWA_FIXTURE_DYNAMIC_TOOLS: '1', NAWA_FIXTURE_PAGED: '1' },
    },
  })
  const client = await task('paged')
  const page = await client.listTools('echo')
  expect(page.nextCursor).toBeTruthy()
  await client.callTool('echo', 'echo', { message: 'notify' })
  await expect(client.listTools('echo', page.nextCursor)).rejects.toThrow(/expired/)
  expect(client.searchTools('original_')).toEqual([])
  expect((await client.listTools('echo')).tools.map((t) => t.name)).toEqual(['echo', 'added'])
})

it('separates cached discovery from launch, lease and conversation ownership', async () => {
  await config({
    echo: { ...local, scope: 'shared', autoLaunch: false },
    other: { ...local, scope: 'conversation' },
  })
  const a = await task('chat1'),
    b = await task('chat2')
  expect(b.listServers()[0]).toMatchObject({ availability: 'launch-required' })
  await manager.handle('launchMcpServer', 'echo')
  await a.listTools('echo')
  await a.listTools('other')
  expect(b.listServers()[0]).toMatchObject({ availability: 'busy' })
  expect(b.listServers()[1]).toMatchObject({ availability: 'another-conversation' })
  await expect(b.listTools('echo')).rejects.toThrow(/in use/)
  await a.close()
  expect(b.listServers()[0]).toMatchObject({ availability: 'connected' })
  expect(b.listServers()[1]).toMatchObject({ availability: 'another-conversation' })
  await b.listTools('echo')
  await expect(b.listTools('other')).rejects.toThrow(/another conversation/)
})
