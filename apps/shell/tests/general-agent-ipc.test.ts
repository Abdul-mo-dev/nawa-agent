import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, afterEach, it, expect, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handler: vi.fn(),
  app: { isPackaged: false, on: vi.fn(), once: vi.fn(), getPath: vi.fn(), quit: vi.fn() },
  picker: vi.fn(),
  showItemInFolder: vi.fn(),
  run: vi.fn(),
}))
vi.mock('electron', () => ({
  app: mocks.app,
  shell: { showItemInFolder: mocks.showItemInFolder },
  ipcMain: { handle: mocks.handler },
  dialog: { showOpenDialog: mocks.picker },
}))
vi.mock('@nawa/electron-utils/desktop-ai-ipc', () => ({ readDesktopAiSettings: () => ({}) }))
vi.mock('../src/main/general-agent/model', () => ({
  generalAgentModel: () => ({ id: 'test', api: 'openai-completions', baseUrl: 'http://localhost' }),
}))
vi.mock('../src/main/general-agent/pi', () => ({ runPiTurn: mocks.run }))
import { closeApplicationRunCoordinator } from '../src/main/agents/run-coordinator'
import { registerGeneralAgentIpc } from '../src/main/general-agent/ipc'
import { WorkspaceFolderStore } from '../src/main/workspace-folders'
import { ChatSkillsStore } from '../src/main/chat-skills-store'

let directory: string
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5199/')
  directory = mkdtempSync(join(tmpdir(), 'nawa-pi-ipc-test-'))
  mocks.app.getPath.mockReturnValue(directory)
})
afterEach(() => {
  for (const [event, fn] of mocks.app.once.mock.calls) if (event === 'will-quit') fn()
  vi.useRealTimers()
  closeApplicationRunCoordinator()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  // Windows can briefly retain a cancelled child process's working directory after exit.
  rmSync(directory, { force: true, recursive: true, maxRetries: 5, retryDelay: 150 })
})

function shell(authorizeFolder?: (folder: string) => Promise<string>) {
  const home = Object.assign(new EventEmitter(), {
    mainFrame: { url: 'http://localhost:5199/' },
    isDestroyed: () => false,
    send: vi.fn(),
  })
  const window = { webContents: home, isDestroyed: () => false }
  const settings = Object.assign(new EventEmitter(), {
    mainFrame: { url: 'http://localhost:5199/#settings' },
    isDestroyed: () => false,
    send: vi.fn(),
  })
  let current: typeof window | null = window
  registerGeneralAgentIpc(
    () => current as never,
    authorizeFolder,
    undefined,
    undefined,
    {},
    undefined,
    (sender) => sender === settings,
  )
  const handler = mocks.handler.mock.calls[0][1]
  const call = (op: string, ...args: unknown[]) =>
    handler({ sender: home, senderFrame: home.mainFrame }, op, ...args)
  return {
    home,
    settings,
    handler,
    call,
    closeHome: () => {
      current = null
    },
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

it('limits native Settings to MCP configuration without taking chat ownership', async () => {
  const { home, settings, handler, call, closeHome } = shell()
  const chat = await call('create')
  const event = { sender: settings, senderFrame: settings.mainFrame }
  await expect(handler(event, 'checkMcpConfig')).resolves.toEqual([])
  await expect(
    handler(event, 'registerMcpServer', {
      name: 'docs',
      url: 'https://example.org/mcp',
      transport: 'http',
    }),
  ).resolves.toEqual(['docs'])
  await handler(event, 'showMcpConfig')
  expect(mocks.showItemInFolder).toHaveBeenCalledWith(join(directory, 'general-agent', 'mcp.json'))
  expect(settings.listenerCount('destroyed')).toBe(0)
  expect(settings.listenerCount('did-start-navigation')).toBe(0)
  for (const action of ['list', 'create', 'send', 'decide', 'pickFolder', 'getHistory'])
    await expect(handler(event, action, chat.id)).rejects.toThrow('desktop workspace')
  home.send.mockClear()
  await call('rename', chat.id, 'Still belongs to the workspace')
  expect(home.send).toHaveBeenCalled()
  expect(settings.send).not.toHaveBeenCalled()
  closeHome()
  await expect(handler(event, 'checkMcpConfig')).resolves.toEqual(['docs'])
})

it('rejects child frames and navigated native Settings pages for MCP configuration', async () => {
  const { settings, handler } = shell()
  const event = { sender: settings, senderFrame: settings.mainFrame }
  await expect(
    handler({ ...event, senderFrame: { ...settings.mainFrame } }, 'showMcpConfig'),
  ).rejects.toThrow('desktop workspace')
  settings.mainFrame.url = 'http://localhost:5199/other.html#settings'
  await expect(handler(event, 'checkMcpConfig')).rejects.toThrow('desktop workspace')
  await expect(
    handler(event, 'registerMcpServer', {
      name: 'docs',
      url: 'https://example.org/mcp',
      transport: 'http',
    }),
  ).rejects.toThrow('desktop workspace')
  expect(mocks.app.getPath).not.toHaveBeenCalled()
  expect(mocks.showItemInFolder).not.toHaveBeenCalled()
})

it('installs a local command from native Settings and manages its launch preference and process', async () => {
  const { settings, handler } = shell()
  const event = { sender: settings, senderFrame: settings.mainFrame }
  const fixture = fileURLToPath(new URL('./fixtures/general-agent-echo-mcp.cjs', import.meta.url))
  await expect(
    handler(event, 'registerMcpServer', {
      name: 'local',
      transport: 'stdio',
      source: 'command',
      command: process.execPath,
      args: [fixture],
      autoLaunch: false,
    }),
  ).resolves.toEqual(['local'])
  await expect(handler(event, 'localMcpServers')).resolves.toEqual([
    { name: 'local', running: true, autoLaunch: false },
  ])
  await expect(handler(event, 'stopMcpServer', 'local')).resolves.toEqual([
    { name: 'local', running: false, autoLaunch: false },
  ])
  await expect(handler(event, 'setMcpAutoLaunch', 'local', true)).resolves.toEqual([
    { name: 'local', running: false, autoLaunch: true },
  ])
  await expect(handler(event, 'launchMcpServer', 'local')).resolves.toEqual([
    { name: 'local', running: true, autoLaunch: true },
  ])
  await handler(event, 'stopMcpServer', 'local')
})

it('cancels an in-progress local installation without registering it', async () => {
  const { settings, handler } = shell()
  const event = { sender: settings, senderFrame: settings.mainFrame }
  const pidFile = join(directory, 'pending.pid')
  const registration = handler(event, 'registerMcpServer', {
    name: 'pending',
    transport: 'stdio',
    source: 'command',
    command: process.execPath,
    args: [
      '-e',
      `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`,
    ],
    autoLaunch: false,
  })
  const rejected = expect(registration).rejects.toThrow('Launch cancelled')
  await vi.waitFor(() => expect(existsSync(pidFile)).toBe(true), { timeout: 5000 })
  const pid = Number(readFileSync(pidFile, 'utf8'))
  await expect(handler(event, 'stopMcpServer', 'pending')).resolves.toEqual([])
  await rejected
  await expect(handler(event, 'checkMcpConfig')).resolves.toEqual([])
  await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 5000 })
}, 10000)

it('keeps a preparing task usable when Settings prevents quitting', async () => {
  const authorization = deferred<string>()
  const { call } = shell(() => authorization.promise)
  const chat = await call('create')
  mocks.run.mockResolvedValueOnce(undefined)
  const sending = call('send', chat.id, 'Continue after keeping settings open', '', {
    opened: directory,
    files: [],
    directories: [],
  })
  const quit = mocks.app.on.mock.calls.find(([name]) => name === 'before-quit')![1]
  const event = { defaultPrevented: true, preventDefault: vi.fn() }
  quit(event)
  expect(event.preventDefault).not.toHaveBeenCalled()
  expect(mocks.app.quit).not.toHaveBeenCalled()
  authorization.resolve(directory)
  await sending
  await vi.waitFor(async () => expect((await call('get', chat.id)).running).toBe(false), {
    timeout: 5000,
  })
  expect(mocks.run).toHaveBeenCalledOnce()
  await call('rename', chat.id, 'Still editable')
  await expect(call('get', chat.id)).resolves.toMatchObject({ title: 'Still editable' })
})

it('refuses other windows, frames, and navigated shell documents before touching local resources', async () => {
  const { home, handler, call } = shell()
  await expect(handler({ sender: {}, senderFrame: home.mainFrame }, 'list')).rejects.toThrow(
    'desktop workspace',
  )
  await expect(
    handler({ sender: home, senderFrame: { url: home.mainFrame.url } }, 'list'),
  ).rejects.toThrow('desktop workspace')
  home.mainFrame.url = 'http://localhost:5199/editor.html'
  await expect(call('create')).rejects.toThrow('desktop workspace')
  expect(mocks.app.getPath).not.toHaveBeenCalled()
  home.mainFrame.url = 'http://localhost:5199/#agent'
  await expect(call('list')).resolves.toEqual([])
})

it('retains native folder selection and one pending approval across trusted reload, then drains on quit', async () => {
  const { home, call } = shell()
  const chat = await call('create')
  mocks.picker
    .mockResolvedValueOnce({ canceled: true, filePaths: [] })
    .mockResolvedValueOnce({ canceled: false, filePaths: [directory] })
  expect((await call('pickFolder', chat.id, 'untrusted')).cwd).toBe(chat.cwd)
  expect((await call('pickFolder', chat.id, 'untrusted')).cwd).toBe(directory)
  const decision = vi.fn()
  let complete!: () => void
  mocks.run.mockImplementation(async (turn) => {
    decision(await turn.approve({ id: 'x', name: 'read', input: { path: 'doc.txt' } }))
    await new Promise<void>((resolve) => {
      complete = resolve
    })
  })
  await call('send', chat.id, 'Read document', '')
  // The IPC lazily imports the real host-tool modules before starting the mocked turn.
  // Allow cold transforms to finish without changing the approval/lifecycle assertions.
  await vi.waitFor(
    async () => {
      const snapshot = await call('get', chat.id)
      expect(snapshot.running, JSON.stringify(snapshot.entries)).toBe(true)
      expect(snapshot.approvals).toHaveLength(1)
    },
    { timeout: 5000 },
  )
  const approval = (await call('get', chat.id)).approvals[0]
  home.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  // A different document cannot act on a retained approval. Returning to the
  // trusted shell reattaches to the exact same backend-owned request.
  home.mainFrame.url = 'https://untrusted.example/'
  await expect(call('decide', chat.id, approval.id, true)).rejects.toThrow('desktop workspace')
  expect(decision).not.toHaveBeenCalled()
  home.mainFrame = { url: 'http://localhost:5199/' }
  expect((await call('get', chat.id)).approvals).toEqual([approval])
  await call('decide', chat.id, approval.id, true)
  await vi.waitFor(() => expect(decision).toHaveBeenCalledExactlyOnceWith(true))
  await expect(call('decide', chat.id, approval.id, true)).rejects.toThrow('no longer pending')
  const quit = mocks.app.on.mock.calls.find(([name]) => name === 'before-quit')![1]
  const event = { preventDefault: vi.fn() }
  quit(event)
  expect(event.preventDefault).toHaveBeenCalled()
  expect(mocks.app.quit).not.toHaveBeenCalled()
  complete()
  await vi.waitFor(() => expect(mocks.app.quit).toHaveBeenCalledOnce())
  expect((await call('get', chat.id)).running).toBe(false)
})

it("uses registered folders and subfolders, rejects outside paths, and resets to this chat's own folder", async () => {
  const mounted = join(directory, 'mounted')
  const child = join(mounted, 'child')
  const outside = join(directory, 'outside')
  mkdirSync(child, { recursive: true })
  mkdirSync(outside)
  const folders = new WorkspaceFolderStore({ statePath: join(directory, 'workspaces.json') })
  await folders.add(mounted)
  const authorize = vi.fn((path: string) => folders.authorize(path))
  const { call } = shell(authorize)
  const chat = await call('create')
  const other = await call('create')
  expect((await call('setWorkspaceFolder', chat.id, child)).cwd).toBe(child)
  await expect(call('setWorkspaceFolder', chat.id, outside)).rejects.toThrow('not in the workspace')
  expect((await call('get', chat.id)).cwd).toBe(child)
  await folders.remove(mounted)
  await expect(call('setWorkspaceFolder', chat.id, child)).rejects.toThrow('not in the workspace')
  expect((await call('setWorkspaceFolder', chat.id, null)).cwd).toBe(chat.cwd)
  expect((await call('get', other.id)).cwd).toBe(other.cwd)
  expect(chat.cwd).not.toBe(other.cwd)
  authorize.mockClear()
  await expect(call('setWorkspaceFolder', chat.id, {})).rejects.toThrow('Invalid workspace folder')
  expect(authorize).not.toHaveBeenCalled()
})

it('does not change the folder if a turn starts while folder authorization is pending', async () => {
  let authorized!: (path: string) => void
  const { call } = shell(
    () =>
      new Promise((resolve) => {
        authorized = resolve
      }),
  )
  const chat = await call('create')
  mocks.run.mockImplementation(async (turn) => {
    if (!turn.signal.aborted)
      await new Promise<void>((resolve) =>
        turn.signal.addEventListener('abort', () => resolve(), { once: true }),
      )
  })
  const changing = call('setWorkspaceFolder', chat.id, directory)
  await call('send', chat.id, 'Keep working', '')
  authorized(directory)
  await expect(changing).rejects.toThrow('turn')
  expect((await call('get', chat.id)).cwd).toBe(chat.cwd)
  await call('stop', chat.id)
  await vi.waitFor(async () => expect((await call('get', chat.id)).running).toBe(false))
})

it('does not change the folder after the shell navigates away during authorization', async () => {
  let authorized!: (path: string) => void
  const { home, call } = shell(
    () =>
      new Promise((resolve) => {
        authorized = resolve
      }),
  )
  const chat = await call('create')
  const changing = call('setWorkspaceFolder', chat.id, directory)
  home.mainFrame.url = 'http://localhost:5199/editor.html'
  authorized(directory)
  await expect(changing).rejects.toThrow('workspace closed')
  home.mainFrame.url = 'http://localhost:5199/'
  expect((await call('get', chat.id)).cwd).toBe(chat.cwd)
})

it.each(['stop', 'reload', 'destroy', 'quit'] as const)(
  'does not accept a preparing task after %s, even when its original authorization completes',
  async (action) => {
    const authorization = deferred<string>()
    const { home, call } = shell(() => authorization.promise)
    const chat = await call('create')
    const sending = call('send', chat.id, 'This request must not run', '', {
      opened: directory,
      files: [],
      directories: [],
    })
    const rejected = expect(sending).rejects.toThrow(/stopped|stopping|workspace closed/i)
    if (action === 'stop') await call('stop', chat.id)
    else if (action === 'reload') {
      // Same URL and even the same frame object cannot revive a request from the old document.
      home.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    } else if (action === 'destroy') home.emit('destroyed')
    else {
      const quit = mocks.app.on.mock.calls.find(([event]) => event === 'before-quit')![1]
      quit({ preventDefault: vi.fn() })
    }
    authorization.resolve(directory)
    await rejected
    expect(mocks.run).not.toHaveBeenCalled()
    const result = await call('get', chat.id)
    expect(result.cwd).toBe(chat.cwd)
    expect(result.entries).toEqual([])
    expect(result.running).toBe(false)
    if (action === 'quit')
      await expect(call('send', chat.id, 'Too late', '')).rejects.toThrow(/stopping/i)
  },
)

it('reserves one conversation during skill preparation and blocks conflicting mutations', async () => {
  const skills = deferred<Awaited<ReturnType<ChatSkillsStore['snapshots']>>>()
  const snapshots = vi
    .spyOn(ChatSkillsStore.prototype, 'snapshots')
    .mockImplementationOnce(() => skills.promise)
  const { call } = shell()
  const chat = await call('create')
  mocks.run.mockResolvedValueOnce(undefined)
  const sending = call('send', chat.id, 'Accepted once', '')
  await vi.waitFor(() => expect(snapshots).toHaveBeenCalledOnce())
  for (const [action, value] of [
    ['send', 'Duplicate'],
    ['rename', 'Changed title'],
    ['archive', true],
    ['delete', undefined],
    ['purge', undefined],
    ['pickFolder', undefined],
    ['setWorkspaceFolder', directory],
  ] as const)
    await expect(call(action, chat.id, value)).rejects.toThrow(/preparation/)
  expect(mocks.picker).not.toHaveBeenCalled()
  expect((await call('get', chat.id)).entries).toEqual([])
  skills.resolve([])
  await sending
  await vi.waitFor(async () => expect((await call('get', chat.id)).running).toBe(false), {
    timeout: 5000,
  })
  expect(mocks.run).toHaveBeenCalledOnce()
  expect(
    (await call('get', chat.id)).entries.filter((entry: { role: string }) => entry.role === 'user'),
  ).toHaveLength(1)
})

it('cancels skill preparation while another accepted task drains on quit', async () => {
  const { call } = shell()
  const first = await call('create')
  const second = await call('create')
  const finishing = deferred<void>()
  let runningSignal!: AbortSignal
  mocks.run.mockImplementationOnce(async (turn) => {
    runningSignal = turn.signal
    await finishing.promise
  })
  await call('send', first.id, 'Already accepted', '')
  await vi.waitFor(() => expect(mocks.run).toHaveBeenCalledOnce(), { timeout: 5000 })
  const skills = deferred<Awaited<ReturnType<ChatSkillsStore['snapshots']>>>()
  const snapshots = vi
    .spyOn(ChatSkillsStore.prototype, 'snapshots')
    .mockImplementationOnce(() => skills.promise)
  const sending = call('send', second.id, 'Still preparing', '')
  const rejected = expect(sending).rejects.toThrow(/stopping|aborted/i)
  await vi.waitFor(() => expect(snapshots).toHaveBeenCalledOnce())
  const quit = mocks.app.on.mock.calls.find(([event]) => event === 'before-quit')![1]
  const event = { preventDefault: vi.fn() }
  quit(event)
  expect(event.preventDefault).toHaveBeenCalledOnce()
  expect(runningSignal.aborted).toBe(true)
  skills.resolve([])
  await rejected
  expect(mocks.run).toHaveBeenCalledOnce()
  finishing.resolve()
  await vi.waitFor(() => expect(mocks.app.quit).toHaveBeenCalledOnce())
  expect((await call('get', second.id)).entries).toEqual([])
  expect((await call('get', second.id)).cwd).toBe(second.cwd)
})

it('reveals only the fixed MCP config and returns only enabled server names to Settings', async () => {
  const { call } = shell()
  expect(await call('checkMcpConfig')).toEqual([])
  await call('showMcpConfig', '/ignored/project/path')
  const config = join(directory, 'general-agent', 'mcp.json')
  expect(mocks.showItemInFolder).toHaveBeenCalledWith(config)
  writeFileSync(
    config,
    JSON.stringify({
      mcpServers: {
        docs: {
          url: 'https://example.org/mcp',
          headers: { Authorization: 'Bearer fixture-secret' },
        },
      },
    }),
  )
  expect(await call('checkMcpConfig')).toEqual(['docs'])
  expect(mocks.run).not.toHaveBeenCalled()
})

it('starts due work on the desktop clock without opening the scheduler tab', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2030-01-01T08:59:45'))
  const { call } = shell()
  await call('list')
  const chat = await call('create')
  mocks.run.mockResolvedValueOnce(undefined)
  await call('saveSchedule', {
    chatId: chat.id,
    title: 'Morning review',
    prompt: 'Review notes',
    frequency: 'once',
    start: '2030-01-01T09:00',
  })
  await vi.advanceTimersByTimeAsync(14_999)
  expect(mocks.run).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await vi.waitFor(
    async () => expect((await call('schedules'))[0].runs[0]?.status).toBe('completed'),
    { timeout: 5000 },
  )
  await vi.advanceTimersByTimeAsync(60_000)
  expect(mocks.run).toHaveBeenCalledOnce()
  expect(mocks.run.mock.calls[0][0].prompt).toBe('Review notes')
})

it('applies the saved capability snapshot to scheduled turns and records approved file outputs', async () => {
  const { call } = shell()
  const draft = { name: 'Note writer', instructions: 'Create notes.', capabilities: ['write'] }
  const agent = await call('saveSpecialist', draft)
  const chat = await call('startSpecialist', agent.id)
  await call('saveSpecialist', { ...draft, capabilities: ['commands'] }, agent.id)
  const id = await call('saveSchedule', {
    chatId: chat.id,
    title: 'Notes',
    prompt: 'Prepare notes',
    frequency: 'daily',
    start: '2030-01-01T09:00',
  })
  const decisions: boolean[] = []
  mocks.run.mockImplementationOnce(async (turn) => {
    decisions.push(
      await turn.approve({ id: 'blocked', name: 'start_command', input: { command: 'test' } }),
    )
    const request = {
      id: 'note',
      name: 'file_text',
      input: { path: 'notes.md', content: 'Meeting notes' },
    }
    const approved = await turn.approve(request)
    decisions.push(approved)
    if (approved) {
      const text = await turn.hostTools.execute(request, turn.signal)
      turn.onTool({ ...request, phase: 'end', text })
    }
  })
  await call('runSchedule', id)
  await vi.waitFor(async () => expect((await call('get', chat.id)).approvals).toHaveLength(1), {
    timeout: 10000,
  })
  const turn = mocks.run.mock.calls[0][0]
  expect(turn.context.nativeTools).toEqual(['write', 'edit'])
  expect(turn.context.snapshot.projectInstructions).toBe(false)
  expect(turn.hostTools.definitions.map((def: { name: string }) => def.name)).not.toContain(
    'start_command',
  )
  expect(() => turn.hostTools.execute({ name: 'web_search', input: {} }, turn.signal)).toThrow(
    /disabled/,
  )
  const [approval] = (await call('get', chat.id)).approvals
  expect(approval.tool).toBe('file_text')
  await call('decide', chat.id, approval.id, true)
  await vi.waitFor(async () => expect((await call('get', chat.id)).running).toBe(false), {
    timeout: 5000,
  })
  expect(decisions).toEqual([false, true])
  const record = (await call('get', chat.id)).entries.find(
    (entry: { tool: string }) => entry.tool === 'file_text',
  )
  expect(record.activity.outputs[0]).toMatchObject({ name: 'notes.md', operation: 'created' })
})

it('dispatches scheduled tasks through normal approval and records their turns', async () => {
  const { call } = shell()
  const chat = await call('create')
  const id = await call('saveSchedule', {
    chatId: chat.id,
    title: 'Review',
    prompt: 'Review the project',
    frequency: 'daily',
    start: '2030-01-01T09:00',
  })
  const decision = vi.fn()
  mocks.run.mockImplementationOnce(async (turn) => {
    decision(await turn.approve({ id: 'read', name: 'read', input: { path: 'notes.md' } }))
  })
  await call('runSchedule', id)
  await vi.waitFor(async () => expect((await call('get', chat.id)).approvals).toHaveLength(1), {
    timeout: 5000,
  })
  expect(decision).not.toHaveBeenCalled()
  expect(mocks.run.mock.calls[0][0].context.snapshot.approvalMode).toBe('ask')
  await expect(call('runSchedule', id)).rejects.toThrow(/Wait/)
  const [approval] = (await call('get', chat.id)).approvals
  await call('decide', chat.id, approval.id, false)
  await vi.waitFor(async () =>
    expect((await call('schedules'))[0].runs).toMatchObject([{ status: 'completed' }]),
  )
  expect(decision).toHaveBeenCalledExactlyOnceWith(false)
  await call('setScheduleEnabled', id, false)
  expect((await call('schedules'))[0].enabled).toBe(false)
  await call('deleteSchedule', id)
  expect(await call('schedules')).toEqual([])
})

it('exposes bounded General Agent history management and full export through the trusted IPC', async () => {
  const { call } = shell()
  const chat = await call('create')
  mocks.run.mockResolvedValueOnce(undefined)
  await call('send', chat.id, 'Saved task', '')
  await vi.waitFor(async () => expect((await call('get', chat.id)).running).toBe(false))
  await call('rename', chat.id, 'Project review')
  expect((await call('query', { query: 'Project', limit: 1 })).conversations[0].title).toBe(
    'Project review',
  )
  await call('archive', chat.id, true)
  expect((await call('query', { view: 'active' })).total).toBe(0)
  expect((await call('query', { view: 'archived' })).conversations[0].id).toBe(chat.id)
  await call('archive', chat.id, false)
  await call('delete', chat.id)
  expect((await call('query', { view: 'trash' })).conversations[0].id).toBe(chat.id)
  await call('restore', chat.id)
  const exported = await call('export', chat.id)
  expect(exported.chat.title).toBe('Project review')
  expect(exported.entries[0].text).toBe('Saved task')
  await call('delete', chat.id)
  await call('purge', chat.id)
  await expect(call('get', chat.id)).rejects.toThrow('not found')
  await expect(call('export', chat.id)).rejects.toThrow('not found')
  // The durable tombstone permits retrying a failed session-directory cleanup.
  await expect(call('purge', chat.id)).resolves.toBeUndefined()
})
