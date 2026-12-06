import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({
  root: '',
  handlers: new Map<string, (...args: any[]) => any>(),
  choose: vi.fn(),
}))
vi.mock('electron', () => ({
  app: { getPath: () => state.root },
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showOpenDialog: state.choose },
  ipcMain: {
    handle: (channel: string, handler: (...args: any[]) => any) =>
      state.handlers.set(channel, handler),
  },
}))
import { registerChatSkillsIpc } from '../src/main/chat-skills-ipc'
import { registerDirectoryStage } from '../../../packages/electron-utils/src/directory-stage'
import { CHAT_SKILLS_CHANNELS as C } from '@nawa/agent-core/chat-skills-api'
afterEach(async () => {
  state.handlers.clear()
  state.choose.mockReset()
  if (state.root) await rm(state.root, { recursive: true, force: true })
})

it('only native picker results can import, cancellation is inert, and directory stages cannot access skills', async () => {
  state.root = await mkdtemp(join(tmpdir(), 'nawa-skill-ipc-'))
  const source = join(state.root, 'picked.md')
  await writeFile(
    source,
    '---\nname: editor-style\ndescription: DOCX editing\n---\nUse short headings.',
  )
  registerChatSkillsIpc()
  const sender = { isDestroyed: () => false }
  const invoke = (channel: string, ...args: unknown[]) =>
    Promise.resolve().then(() => state.handlers.get(channel)!({ sender }, ...args))
  expect(await invoke(C.available)).toBe(true)
  state.choose.mockResolvedValueOnce({ canceled: true, filePaths: [] })
  expect(await invoke(C.import, 'file')).toBeNull()
  expect(await invoke(C.list)).toEqual([])
  await expect(invoke(C.import, '../a.md')).rejects.toThrow('Choose')
  state.choose.mockResolvedValueOnce({ canceled: false, filePaths: [source] })
  expect(await invoke(C.import, 'file')).toMatchObject({ id: 'editor-style' })
  expect(await invoke(C.resolve, ['editor-style'])).toMatchObject([{ body: 'Use short headings.' }])
  const removal = await invoke(C.remove, 'editor-style')
  expect(removal.receipt).toMatch(/^[a-f0-9]{32}$/)
  expect(await invoke(C.deleted)).toEqual([removal])
  expect(await invoke(C.restore, removal.receipt)).toMatchObject({ id: 'editor-style' })
  await expect(invoke(C.restore, '../skills')).rejects.toThrow()
  registerDirectoryStage(sender, join(state.root, 'stage.docx'))
  expect(await invoke(C.available)).toBe(false)
  for (const channel of [C.list, C.resolve, C.import, C.remove, C.deleted, C.restore])
    await expect(
      invoke(channel, channel === C.resolve ? ['editor-style'] : 'file'),
    ).rejects.toThrow('unavailable')
})
