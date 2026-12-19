import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { beforeEach, expect, it, vi } from 'vitest'

const handlers = new Map<string, (...args: any[]) => any>()
const listFolder = vi.fn(() => ({ dir: 'C:\\Documents', folders: [], files: [] }))
vi.mock('electron', () => ({
  app: { getPath: (key: string) => `C:\\Users\\Example\\${key}` },
  ipcMain: {
    handle: (channel: string, handler: (...args: any[]) => any) => handlers.set(channel, handler),
  },
}))
vi.mock('../src/main/folder-tree', () => ({ listFolder }))
vi.mock('../src/main/folder-roots', () => ({
  describeExtraRoot: (path: string) => ({ path, usable: true, readable: true }),
}))
vi.mock('node:fs/promises', () => ({ access: vi.fn(async () => {}) }))

beforeEach(() => {
  handlers.clear()
  listFolder.mockClear()
})

it('serves local folder listings only to the shell main frame', async () => {
  const { registerExplorerBrowser } = await import('../src/main/explorer-browser')
  const sender = { mainFrame: {} }
  const folder = resolve(tmpdir(), 'Documents')
  const starred = new Set([resolve(folder, 'Report.md')])
  registerExplorerBrowser(
    (candidate) => candidate === sender,
    () => starred,
  )
  const list = handlers.get('nawa:explorer-list-folder')!
  const event = { sender, senderFrame: sender.mainFrame }
  list(event, folder)
  expect(listFolder).toHaveBeenCalledWith(folder, starred)
  expect(() => list({ ...event, senderFrame: {} }, folder)).toThrow()
  expect(() => list({ sender: {}, senderFrame: {} }, folder)).toThrow()
  expect(() => list(event, 'relative')).toThrow('absolute folder path')
  expect(() => list(event, folder + '\0')).toThrow('absolute folder path')
})
