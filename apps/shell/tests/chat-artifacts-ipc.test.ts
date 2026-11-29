import { beforeEach, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { registerChatArtifactsIpc } from '../src/main/chat-artifacts-ipc'
const electron = vi.hoisted(() => ({ handle: vi.fn(), openExternal: vi.fn() }))
vi.mock('electron', () => ({
  app: { isPackaged: false },
  ipcMain: { handle: electron.handle },
  shell: { openExternal: electron.openExternal },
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
