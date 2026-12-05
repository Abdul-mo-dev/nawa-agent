import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
import { registerGeneralAgentIpc } from '../src/main/general-agent/ipc'

let directory: string
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5199/')
  directory = mkdtempSync(join(tmpdir(), 'nawa-pi-ipc-test-'))
  mocks.app.getPath.mockReturnValue(directory)
})
afterEach(() => {
  for (const [event, fn] of mocks.app.once.mock.calls) if (event === 'will-quit') fn()
  vi.unstubAllEnvs()
  rmSync(directory, { force: true, recursive: true })
})

function shell() {
  const home = Object.assign(new EventEmitter(), {
    mainFrame: { url: 'http://localhost:5199/' },
    isDestroyed: () => false,
    send: vi.fn(),
  })
  const window = { webContents: home, isDestroyed: () => false }
  registerGeneralAgentIpc(() => window as never)
  const handler = mocks.handler.mock.calls[0][1]
  const call = (op: string, ...args: unknown[]) =>
    handler({ sender: home, senderFrame: home.mainFrame }, op, ...args)
  return { home, handler, call }
}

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

it('only changes cwd via the native picker, denies pending tools on main-frame reload and drains on quit', async () => {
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
  await vi.waitFor(async () => expect((await call('get', chat.id)).approvals).toHaveLength(1))
  home.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  await vi.waitFor(() => expect(decision).toHaveBeenCalledWith(false))
  const quit = mocks.app.on.mock.calls.find(([name]) => name === 'before-quit')![1]
  const event = { preventDefault: vi.fn() }
  quit(event)
  expect(event.preventDefault).toHaveBeenCalled()
  expect(mocks.app.quit).not.toHaveBeenCalled()
  complete()
  await vi.waitFor(() => expect(mocks.app.quit).toHaveBeenCalledOnce())
  expect((await call('get', chat.id)).running).toBe(false)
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
