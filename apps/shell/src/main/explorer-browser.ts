import { app, ipcMain, type WebContents } from 'electron'
import { access } from 'node:fs/promises'
import { basename, isAbsolute, parse } from 'node:path'
import { describeExtraRoot } from './folder-roots'
import { listFolder } from './folder-tree'
import type { ExplorerLocations } from '../shared/explorer-layout'

/** Local navigation is a shell action. Agent access still uses registered workspace scopes. */
export function registerExplorerBrowser(
  isShell: (sender: WebContents) => boolean,
  starredPaths: () => ReadonlySet<string>,
) {
  const authorize = (event: Electron.IpcMainInvokeEvent) => {
    if (!isShell(event.sender) || event.senderFrame !== event.sender.mainFrame)
      throw new Error('Open local folders from the Nawa file browser.')
  }
  ipcMain.handle('nawa:explorer-locations', async (event): Promise<ExplorerLocations> => {
    authorize(event)
    const paths =
      process.platform === 'win32'
        ? Array.from({ length: 26 }, (_, index) => String.fromCharCode(65 + index) + ':\\')
        : [parse(app.getPath('home')).root]
    const available = await Promise.all(
      paths.map(async (path) => {
        try {
          await access(path)
          return path
        } catch {
          return null
        }
      }),
    )
    return {
      drives: available
        .filter((path): path is string => path !== null)
        .map((path) => ({ path, name: path, usable: true, readable: true, removable: false })),
      folders: (['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos'] as const)
        .map((key) => ({
          ...describeExtraRoot(app.getPath(key)),
          name: basename(app.getPath(key)),
          removable: false,
        }))
        .filter((folder) => folder.readable),
    }
  })
  ipcMain.handle('nawa:explorer-list-folder', (event, path: unknown) => {
    authorize(event)
    if (typeof path !== 'string' || path.length > 32768 || path.includes('\0') || !isAbsolute(path))
      throw new Error('Enter an absolute folder path.')
    return listFolder(path, starredPaths())
  })
}
