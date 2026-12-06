import { beforeEach, expect, it, vi } from 'vitest'
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { registerChatArtifactsIpc } from '../src/main/chat-artifacts-ipc'
import type { ChatArtifactResult } from '../src/shared/chat-artifacts'
const electron = vi.hoisted(() => ({
  handle: vi.fn(),
  openExternal: vi.fn(),
  showItemInFolder: vi.fn(),
}))
vi.mock('electron', () => ({
  app: { isPackaged: false },
  ipcMain: { handle: electron.handle },
  shell: { openExternal: electron.openExternal, showItemInFolder: electron.showItemInFolder },
}))
beforeEach(() => {
  vi.clearAllMocks()
})

it('rejects child frames, navigated shell documents, and unrelated renderers on every action', async () => {
  const original = process.env.ELECTRON_RENDERER_URL
  process.env.ELECTRON_RENDERER_URL = 'http://localhost:5199/'
  const frame = { url: 'http://localhost:5199/' },
    sender = { mainFrame: frame }
  const getWindow = () =>
    ({ webContents: sender, isDestroyed: () => false }) as unknown as BrowserWindow
  const agentFolder = vi.fn(),
    workspaceSelection = vi.fn(),
    openDocument = vi.fn()
  try {
    registerChatArtifactsIpc({
      getWindow,
      agentFolder,
      workspaceSelection,
      roots: () => [],
      openDocument,
    })
    const handle = electron.handle.mock.calls[0][1]
    for (const invalid of [
      { sender, senderFrame: { url: frame.url } },
      { sender: { mainFrame: frame }, senderFrame: frame },
    ]) {
      await expect(handle(invalid, 'external', 'https://example.org')).rejects.toThrow(
        'desktop workspace',
      )
      await expect(
        handle(
          invalid,
          'preview',
          { mode: 'agent', chatId: 'chat', messageId: 'id' },
          'picture.png',
        ),
      ).rejects.toThrow('desktop workspace')
    }
    frame.url = 'http://localhost:5199/other.html'
    await expect(
      handle({ sender, senderFrame: frame }, 'external', 'https://example.org'),
    ).rejects.toThrow('desktop workspace')
    frame.url = 'http://localhost:5199/#agent'
    await expect(
      handle({ sender, senderFrame: frame }, 'external', 'data:text/html,hello'),
    ).rejects.toThrow('Unsupported')
    await handle({ sender, senderFrame: frame }, 'external', 'https://example.org')
    expect(electron.openExternal).toHaveBeenCalledTimes(1)
    expect(electron.openExternal).toHaveBeenCalledWith('https://example.org/')
    expect(agentFolder).not.toHaveBeenCalled()
    expect(workspaceSelection).not.toHaveBeenCalled()
    expect(openDocument).not.toHaveBeenCalled()
  } finally {
    if (original === undefined) delete process.env.ELECTRON_RENDERER_URL
    else process.env.ELECTRON_RENDERER_URL = original
  }
})

it('rechecks source authorization before delivering a preview or opening a file', async () => {
  vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5199/')
  const dir = await mkdtemp(join(tmpdir(), 'nawa-artifacts-ipc-'))
  try {
    const file = join(dir, 'hello.txt')
    await writeFile(file, 'hello')
    const sender = { mainFrame: { url: 'http://localhost:5199/' } }
    let roots: readonly string[] = [dir]
    const selection = { base: dir, files: [file] },
      workspaceSelection = vi.fn(async () => selection),
      openDocument = vi.fn(() => true)
    registerChatArtifactsIpc({
      getWindow: () =>
        ({ webContents: sender, isDestroyed: () => false }) as unknown as BrowserWindow,
      agentFolder: () => dir,
      workspaceSelection,
      roots: () => roots,
      openDocument,
    })
    const handle = electron.handle.mock.calls[0][1]
    const call = (action: string) =>
      handle(
        { sender, senderFrame: sender.mainFrame },
        action,
        { mode: 'workspace', chatId: 'chat', messageId: 'msg' },
        'hello.txt',
      )
    await expect(call('preview')).resolves.toMatchObject({ source: 'hello' })
    expect(openDocument).not.toHaveBeenCalled()
    await call('open')
    expect(openDocument).toHaveBeenCalledWith(file)
    workspaceSelection.mockResolvedValueOnce(selection).mockImplementationOnce(async () => {
      roots = []
      return selection
    })
    await expect(call('preview')).rejects.toThrow()
    expect(openDocument).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllEnvs()
    await rm(dir, { recursive: true, force: true })
  }
})

it('restricts result listing and checks to the trusted frame and rechecks it after asynchronous work', async () => {
  vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5199/')
  const sender = { mainFrame: { url: 'http://localhost:5199/' } }
  const event = { sender, senderFrame: sender.mainFrame }
  const scope = { mode: 'agent', chatId: 'chat', messageId: 'turn' }
  const resultId = '12345678-1234-1234-1234-123456789abc'
  const listResults = vi.fn(async () => [] as ChatArtifactResult[])
  const checkResult = vi.fn(async () => ({ id: resultId }) as ChatArtifactResult)
  try {
    registerChatArtifactsIpc({
      getWindow: () =>
        ({ webContents: sender, isDestroyed: () => false }) as unknown as BrowserWindow,
      agentFolder: () => '/unused',
      listResults,
      checkResult,
      workspaceSelection: vi.fn(),
      roots: () => [],
      openDocument: vi.fn(),
    })
    const handle = electron.handle.mock.calls[0][1]
    for (const action of ['list', 'check'])
      await expect(handle({ sender, senderFrame: {} }, action, scope, resultId)).rejects.toThrow(
        'desktop workspace',
      )
    expect(listResults).not.toHaveBeenCalled()
    expect(checkResult).not.toHaveBeenCalled()
    await expect(handle(event, 'list', { ...scope, mode: 'workspace' })).resolves.toEqual([])
    await expect(handle(event, 'check', scope, '../path.txt')).rejects.toThrow(
      'Invalid task result ID',
    )
    await expect(handle(event, 'check', scope, resultId)).resolves.toMatchObject({ id: resultId })
    expect(checkResult).toHaveBeenCalledWith('chat', 'turn', resultId)
    listResults.mockImplementationOnce(async () => {
      sender.mainFrame.url = 'https://example.org/'
      return []
    })
    await expect(handle(event, 'list', scope)).rejects.toThrow('desktop workspace')
  } finally {
    vi.unstubAllEnvs()
  }
})

it('reveals ordinary scoped outputs without opening or executing them and rejects changed authorization', async () => {
  vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5199/')
  const dir = await mkdtemp(join(tmpdir(), 'nawa-artifacts-reveal-'))
  const base = join(dir, 'workspace')
  await mkdir(base)
  const script = join(base, 'generated.py')
  await writeFile(script, 'print("output")')
  await writeFile(join(dir, 'outside.py'), 'print("outside")')
  await writeFile(join(base, 'linked-source.py'), 'print("linked")')
  await link(join(base, 'linked-source.py'), join(base, 'hardlink.py'))
  if (process.platform !== 'win32') await symlink(script, join(base, 'symlink.py'))
  try {
    const sender = { mainFrame: { url: 'http://localhost:5199/' } }
    const event = { sender, senderFrame: sender.mainFrame }
    const scope = { mode: 'agent', chatId: 'chat', messageId: 'turn' }
    const agentFolder = vi.fn(() => base)
    const openDocument = vi.fn()
    registerChatArtifactsIpc({
      getWindow: () =>
        ({ webContents: sender, isDestroyed: () => false }) as unknown as BrowserWindow,
      agentFolder,
      workspaceSelection: vi.fn(),
      roots: () => [],
      openDocument,
    })
    const handle = electron.handle.mock.calls[0][1]
    await handle(event, 'reveal', scope, 'generated.py')
    expect(electron.showItemInFolder).toHaveBeenCalledExactlyOnceWith(script)
    expect(openDocument).not.toHaveBeenCalled()
    expect(electron.openExternal).not.toHaveBeenCalled()
    for (const reference of ['../outside.py', 'missing.py', 'hardlink.py', 'symlink.py', '.'])
      await expect(handle(event, 'reveal', scope, reference)).rejects.toThrow()
    await expect(
      handle({ sender, senderFrame: { url: sender.mainFrame.url } }, 'reveal', scope, script),
    ).rejects.toThrow('desktop workspace')
    agentFolder
      .mockImplementationOnce(() => base)
      .mockImplementationOnce(() => {
        sender.mainFrame.url = 'https://example.org/'
        return base
      })
    await expect(handle(event, 'reveal', scope, 'generated.py')).rejects.toThrow(
      'desktop workspace',
    )
    expect(electron.showItemInFolder).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllEnvs()
    await rm(dir, { recursive: true, force: true })
  }
})
