// Modified for Nawa: product branding and upgrade compatibility.
import { registerHistoryIpc } from './history/history-ipc'
import { registerDirectoryActionsIpc } from './directory-actions/ipc'
import { app, BrowserWindow, dialog, ipcMain, type WebContents } from 'electron'
import { watch, type FSWatcher } from 'node:fs'
import { join, extname, isAbsolute } from 'node:path'
import { authorizePath } from './directory-actions/file-safety'
import { readFile, stat } from 'node:fs/promises'
import { PREVIEW_IMAGE_EXTENSIONS } from '@nawa/file-formats'
import { ocrImage } from './rag/ocr'
import type { WorkspaceFileText } from '../shared/home-api'
import { HOME_CHANNELS } from '../shared/home-api'
import { WorkspaceFolderStore } from './workspace-folders'
import { registerSourceManagement } from './source-management'
import { registerWorkspaceRunIpc } from './agents/workspace-ipc'
import {
  createSelectedResourceTools,
  type ResourceToolDependencies,
  type ScopedHostTools,
} from './agents/selected-resource-tools'
import type { ResourceSelection } from '../shared/resource-selection'

interface WorkspaceIpcOptions {
  initialRoot: () => string
  isHomeSender: (sender: WebContents) => boolean
  isSettingsSender?: (sender: WebContents) => boolean
  getWindow: () => BrowserWindow | null
  readFile: (path: string, maxChars: number, offset?: number) => Promise<WorkspaceFileText>
  starredPaths: () => ReadonlySet<string>
  rootsChanged?: () => void
  contentsChanged?: () => void
  sourceMoved?: (oldPath: string, newPath: string, directory: boolean, operationId?: string) => void
  isOpenPath?: (path: string) => boolean
}

export function registerWorkspaceIpc(options: WorkspaceIpcOptions): {
  contains: (path: unknown) => path is string
  isRoot: (path: string) => boolean
  paths: () => readonly string[]
  authorizeFolder: (folder: string) => Promise<string>
  authorizeResource: (path: string, kind: 'file' | 'directory') => Promise<void>
  selectedTools: (selection: ResourceSelection, signal: AbortSignal) => ScopedHostTools
  artifactSelection: ReturnType<typeof registerHistoryIpc>['artifactSelection']
  sourceMoved: (oldPath: string, newPath: string, directory: boolean) => void
  sourceDeleted: (path: string, directory: boolean) => void
} {
  let store: WorkspaceFolderStore | null = null
  const getStore = () =>
    (store ??= new WorkspaceFolderStore({
      statePath: join(app.getPath('userData'), 'workspace-folders.json'),
      initialRoot: options.initialRoot,
    }))
  const history = registerHistoryIpc({
    isHomeSender: options.isHomeSender,
    roots: async () => (await getStore().list()).map((root) => root.path),
  })
  const clients = new Set<WebContents>()
  const watchers = new Map<string, FSWatcher>()
  const pending = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let picking = false
  let rootsKey: string | undefined

  const send = (channel: string, payload?: unknown) => {
    for (const client of clients) {
      if (client.isDestroyed()) clients.delete(client)
      else if (options.isHomeSender(client)) client.send(channel, payload)
    }
  }
  const rootsChanged = () => {
    for (const [dir, watcher] of watchers) {
      if (!getStore().contains(dir)) {
        watcher.close()
        watchers.delete(dir)
      }
    }
    rootsKey = getStore().registeredRoots().join('\0')
    options.rootsChanged?.()
    send('home:workspace-roots-changed')
  }
  const watchDirectory = (dir: string) => {
    if (watchers.has(dir) || watchers.size >= 128) return
    try {
      const watcher = watch(dir, { persistent: false }, () => {
        pending.add(dir)
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
          timer = null
          send(HOME_CHANNELS.folderChanged, [...pending])
          pending.clear()
          options.contentsChanged?.()
        }, 200)
      })
      watcher.on('error', () => {
        watcher.close()
        watchers.delete(dir)
      })
      watchers.set(dir, watcher)
    } catch {
      /* Focus/manual refresh still works when watching is unsupported. */
    }
  }

  const handle = (
    channel: string,
    callback: (sender: WebContents, ...args: unknown[]) => unknown,
  ) => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (event.senderFrame !== event.sender.mainFrame || !options.isHomeSender(event.sender)) {
        throw new Error('Workspace access is only available from the Nawa home page.')
      }
      if (!clients.has(event.sender)) {
        clients.add(event.sender)
        event.sender.once('destroyed', () => clients.delete(event.sender))
      }
      return callback(event.sender, ...args)
    })
  }

  const preparation = registerDirectoryActionsIpc({
    roots: async () => (await getStore().list()).map((root) => root.path),
    isHomeSender: options.isHomeSender,
    isSettingsSender: options.isSettingsSender,
    readText: async (path, maxChars, offset) => {
      if (!PREVIEW_IMAGE_EXTENSIONS.includes(extname(path).slice(1).toLowerCase()))
        return options.readFile(path, maxChars, offset)
      if ((await stat(path)).size > 64 * 1024 * 1024)
        return { ok: false, error: 'Image exceeds the 64 MiB OCR limit.' }
      const text = await ocrImage(await readFile(path), AbortSignal.timeout(90000))
      if (!text?.trim())
        return {
          ok: false,
          error: 'Local OCR found no readable text, or the OCR helper is unavailable.',
        }
      const recognized =
        'Recognized image text (OCR; exact wording has not been visually verified):\n' + text
      const start = Math.min(offset, recognized.length)
      return {
        ok: true,
        offset: start,
        totalChars: recognized.length,
        text: recognized.slice(start, start + maxChars),
      }
    },
    extract: async (path) => {
      const result = await options.readFile(path, 12000, 0)
      if (!result.ok) throw new Error(result.error || 'Text extraction failed.')
      return result.text || ''
    },
    changed: (dirs) => {
      send(HOME_CHANNELS.folderChanged, dirs)
      options.contentsChanged?.()
    },
    committed: (receipt, directory) => {
      if (receipt.status) return
      if ((receipt.operation === 'rename' || receipt.operation === 'move') && receipt.destination) {
        sources.moved(receipt.path, receipt.destination, directory)
      } else if (['delete', 'delete-folder', 'delete-permanently'].includes(receipt.operation))
        sources.deleted(receipt.path, directory)
    },
  })
  const sources = registerSourceManagement({
    roots: async () => (await getStore().list()).map((root) => root.path),
    isHomeSender: options.isHomeSender,
    history,
    preparation,
    moved: options.sourceMoved,
    isOpenPath: options.isOpenPath,
    inventory: (folder) => getStore().scope(folder),
    attach: async (path) => {
      await getStore().add(path)
      rootsChanged()
    },
    relocateRoots: async (oldPath, newPath) => {
      await getStore().relocateRoots(oldPath, newPath)
      rootsChanged()
    },
    changed: () => send(HOME_CHANNELS.folderChanged, []),
  })
  history.beforeReads(sources.ready)
  const authorizeResource = async (path: string, kind: 'file' | 'directory') => {
    await getStore().ready()
    await authorizePath(getStore().registeredRoots(), path)
    const info = await stat(path)
    if (kind === 'file' ? !info.isFile() : !info.isDirectory())
      throw new Error('The selected resource changed type.')
  }
  const resourceTools: ResourceToolDependencies = {
    createOwner: preparation.createRunOwner,
    sourceStatuses: sources.statuses,
    fileApi: {
      listWorkspaceFolder: (path) => getStore().listFolder(path, options.starredPaths()),
      readFolderChatFile: async (folder, path, maxChars, offset) => {
        const canonical = await getStore().authorizeFile(folder, path)
        const result = await options.readFile(
          canonical,
          Math.max(1, Math.min(12000, maxChars)),
          offset ?? 0,
        )
        await getStore().authorizeFile(folder, canonical)
        return result
      },
    },
  }
  const workspaceRuns = registerWorkspaceRunIpc({
    ...resourceTools,
    isHomeSender: options.isHomeSender,
    history: history.repository,
    authorize: authorizeResource,
  })
  history.guardActiveRuns((id) => workspaceRuns.isBusy(id))
  history.onPurged((id) => workspaceRuns.forget(id))
  history.beforeClose(() => workspaceRuns.stopAll())

  handle('home:workspace-roots', async () => {
    const roots = await getStore().list()
    const nextKey = roots.map((root) => root.path).join('\0')
    if (rootsKey !== nextKey) {
      rootsKey = nextKey
      options.rootsChanged?.()
    }
    return roots
  })
  handle('home:workspace-pick-folder', async (sender, initialPath) => {
    if (picking) return null
    picking = true
    try {
      const parent = BrowserWindow.fromWebContents(sender) ?? options.getWindow()
      if (!parent || parent.isDestroyed()) throw new Error('The home window is not available.')
      const result = await dialog.showOpenDialog(parent, {
        title: 'Add folder to Nawa workspace',
        ...(typeof initialPath === 'string' && isAbsolute(initialPath)
          ? { defaultPath: initialPath }
          : {}),
        buttonLabel: 'Add folder',
        properties: ['openDirectory'],
      })
      if (result.canceled || !result.filePaths[0] || sender.isDestroyed()) return null
      const root = await getStore().add(result.filePaths[0])
      rootsChanged()
      return root
    } finally {
      picking = false
    }
  })
  handle('home:workspace-remove-folder', async (_sender, path) => {
    if (typeof path !== 'string') throw new Error('Invalid workspace folder.')
    await getStore().remove(path)
    rootsChanged()
  })
  handle('home:workspace-list-folder', async (_sender, dir) => {
    if (typeof dir !== 'string') throw new Error('Invalid workspace directory.')
    const listing = await getStore().listFolder(dir, options.starredPaths())
    if (!listing.missing) watchDirectory(listing.dir)
    return listing
  })
  handle('home:workspace-scope', async (_sender, folder) => {
    if (typeof folder !== 'string') throw new Error('Invalid chat folder.')
    return getStore().scope(folder)
  })
  handle('home:workspace-directories', async (_sender, folder) => {
    if (typeof folder !== 'string') throw new Error('Invalid chat folder.')
    return getStore().listDirectories(folder)
  })
  handle('home:workspace-search-files', async (_sender, folder, query, limit) => {
    if (typeof folder !== 'string' || typeof query !== 'string') throw new Error('Invalid search.')
    return getStore().searchFiles(folder, query, typeof limit === 'number' ? limit : 50)
  })
  handle('home:workspace-read-file', async (_sender, folder, path, maxChars, offset) => {
    if (typeof folder !== 'string' || typeof path !== 'string') {
      return { ok: false, error: 'Invalid chat file.' }
    }
    try {
      const canonical = await getStore().authorizeFile(folder, path)
      const limit =
        typeof maxChars === 'number' && Number.isFinite(maxChars)
          ? Math.max(1, Math.min(12_000, Math.floor(maxChars)))
          : 12_000
      const start =
        typeof offset === 'number' && Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0
      const result = await options.readFile(canonical, limit, start)
      // A removal while extraction was running must not deliver newly unauthorized content.
      await getStore().authorizeFile(folder, canonical)
      return result
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  app.once('will-quit', () => {
    if (timer) clearTimeout(timer)
    for (const watcher of watchers.values()) watcher.close()
    watchers.clear()
    clients.clear()
  })
  return {
    contains: (path: unknown): path is string => getStore().contains(path),
    isRoot: (path: string) => getStore().isRoot(path),
    paths: () => getStore().registeredRoots(),
    authorizeFolder: (folder: string) => getStore().authorize(folder),
    authorizeResource,
    selectedTools: (selection, signal) =>
      createSelectedResourceTools(resourceTools, selection, signal),
    artifactSelection: async (chatId, messageId) => {
      await getStore().ready()
      return history.artifactSelection(chatId, messageId)
    },
    sourceMoved: sources.moved,
    sourceDeleted: sources.deleted,
  }
}
