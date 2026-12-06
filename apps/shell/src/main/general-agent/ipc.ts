import { app, dialog, ipcMain, shell, type BrowserWindow, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readDesktopAiSettings } from '@nawa/electron-utils/desktop-ai-ipc'
import { decodeResourceSelection } from '../../shared/resource-selection'
import { GENERAL_AGENT_CHANGED, GENERAL_AGENT_CHANNEL } from '../../shared/general-agent-api'
import { prepareAgentMcpConfig, readAgentMcpServers } from './mcp-config'
import { generalAgentModel } from './model'
import { GeneralAgentService } from './service'
import { GeneralAgentStore } from './store'
import { conversationDatabasePath } from '../conversations/database'
import { applicationRunCoordinator } from '../agents/run-coordinator'
import type { ScopedHostTools } from '../agents/selected-resource-tools'
import type { ResourceSelection } from '../../shared/resource-selection'
import type { AgentHistoryQuery } from '../../shared/general-agent-api'

/** No HTTP bridge or editor preload exposes this capability. */
export function registerGeneralAgentIpc(
  getWindow: () => BrowserWindow | null,
  authorizeWorkspaceFolder?: (folder: string) => Promise<string>,
  authorizeResource?: (path: string, kind: 'file' | 'directory') => Promise<void>,
  selectedTools?: (selection: ResourceSelection, signal: AbortSignal) => ScopedHostTools,
) {
  const shellUrl = new URL(
    (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) ||
      pathToFileURL(join(__dirname, '../renderer/index.html')).href,
  )
  shellUrl.hash = ''
  let service: GeneralAgentService | undefined
  let owner: WebContents | undefined
  const stopAll = () => service?.stopAll()
  let draining = false
  app.on('before-quit', (event) => {
    if (draining) {
      event.preventDefault()
      return
    }
    const pending = stopAll()
    if (pending) {
      event.preventDefault()
      draining = true
      void pending.finally(() => {
        draining = false
        app.quit()
      })
    }
  })
  app.once('will-quit', () => service?.store.close())
  const getService = () =>
    (service ??= new GeneralAgentService(
      new GeneralAgentStore(
        join(app.getPath('userData'), 'general-agent'),
        conversationDatabasePath(app.getPath('userData')),
      ),
      async (turn) => {
        const { runPiTurn } = await import('./pi')
        const { createGeneralAgentHostTools } = await import('./host-tools')
        const { createAgentNativeTools } = await import('../mcp/app-mcp')
        turn.signal.throwIfAborted()
        const { combineHostTools } = await import('../agents/selected-resource-tools')
        const scoped = turn.resources && selectedTools?.(turn.resources, turn.signal)
        try {
          const hostTools = createGeneralAgentHostTools(
            join(app.getPath('userData'), 'general-agent'),
            turn.cwd,
            readDesktopAiSettings,
            turn.model.vision,
            combineHostTools([createAgentNativeTools(turn.cwd, turn.signal), scoped]),
          )
          try {
            await runPiTurn({ ...turn, hostTools })
          } finally {
            await hostTools.close()
          }
        } finally {
          await scoped?.close()
        }
      },
      (profileId, chatId) => generalAgentModel(readDesktopAiSettings(), profileId, chatId),
      (id) => {
        try {
          if (owner && !owner.isDestroyed() && owner.mainFrame.url.split('#')[0] === shellUrl.href)
            owner.send(GENERAL_AGENT_CHANGED, id)
        } catch {
          // A closing renderer can lose its frame between the check and delivery.
          // Reopening loads the latest SQLite snapshot.
        }
      },
      applicationRunCoordinator(app.getPath('userData')),
    ))
  ipcMain.handle(GENERAL_AGENT_CHANNEL, async (event, action: unknown, ...args: unknown[]) => {
    const window = getWindow()
    if (
      !window ||
      window.isDestroyed() ||
      window.webContents !== event.sender ||
      !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame ||
      event.senderFrame.url.split('#')[0] !== shellUrl.href
    )
      throw new Error('General agent controls are available only in the Nawa desktop workspace.')
    if (owner !== event.sender) {
      owner = event.sender
      const current = owner
      owner.once('destroyed', () => {
        if (owner === current) owner = undefined
      })
    }
    if (draining) throw new Error('Nawa is stopping the general agent.')
    if (action === 'showMcpConfig' || action === 'checkMcpConfig') {
      const directory = join(app.getPath('userData'), 'general-agent')
      if (action === 'showMcpConfig') {
        const file = await prepareAgentMcpConfig(directory)
        shell.showItemInFolder(file)
        return
      }
      return (await readAgentMcpServers(directory)).map(({ name }) => name)
    }
    const active = getService()
    if (action === 'list') return active.list()
    if (action === 'query') return active.query(args[0] as AgentHistoryQuery | undefined)
    if (action === 'listFolders')
      return active.store.listFolders(args[0] as Pick<AgentHistoryQuery, 'view'> | undefined)
    if (action === 'create') return active.create()
    const [id, value, option, resources] = args
    if (typeof id !== 'string' || !/^[\da-f-]{36}$/i.test(id))
      throw new Error('Invalid general chat ID.')
    switch (action) {
      case 'rename':
        if (typeof value !== 'string') throw new Error('Invalid conversation title.')
        return active.rename(id, value)
      case 'archive':
        if (typeof value !== 'boolean') throw new Error('Invalid archive state.')
        return active.archive(id, value)
      case 'delete':
        return active.delete(id)
      case 'restore':
        return active.restore(id)
      case 'purge':
        return active.purge(id)
      case 'export':
        return active.store.export(id)
      case 'get':
        return active.get(id)
      case 'getHistory':
      case 'getToolDetails':
        if (
          typeof value !== 'string' ||
          (!/^[\da-f-]{36}$/i.test(value) && !(action === 'getHistory' && value === 'latest'))
        )
          throw new Error('Invalid general agent receipt ID.')
        return action === 'getHistory'
          ? active.store.history(id, value)
          : active.store.getToolDetails(id, value)
      case 'pickFolder': {
        const chat = active.requireIdle(id)
        const picked = await dialog.showOpenDialog(window, {
          defaultPath: chat.cwd,
          properties: ['openDirectory'],
        })
        if (
          !event.senderFrame ||
          window.isDestroyed() ||
          event.senderFrame !== window.webContents.mainFrame
        )
          throw new Error('The Nawa workspace closed while choosing a folder.')
        if (!picked.canceled && picked.filePaths[0]) active.setFolder(id, picked.filePaths[0])
        return active.get(id)
      }
      case 'setWorkspaceFolder': {
        active.requireIdle(id)
        if (value !== null && typeof value !== 'string')
          throw new Error('Invalid workspace folder.')
        if (value !== null && !authorizeWorkspaceFolder)
          throw new Error('Workspace folder selection is unavailable.')
        const folder = value === null ? null : await authorizeWorkspaceFolder!(value)
        // Folder authorization can await disk I/O. Recheck the sender before changing a chat.
        if (
          window.isDestroyed() ||
          !event.senderFrame ||
          event.senderFrame !== window.webContents.mainFrame ||
          event.senderFrame.url.split('#')[0] !== shellUrl.href
        )
          throw new Error('The Nawa workspace closed while selecting a folder.')
        active.setFolder(id, folder)
        return active.get(id)
      }
      case 'send': {
        // Legacy callers without an explicit opened folder keep their chat's current cwd.
        if (!resources || typeof resources !== 'object' || !('opened' in resources))
          return active.send(id, value, option, resources)
        active.requireIdle(id)
        const snapshot = decodeResourceSelection(resources)
        if (snapshot.opened !== null && !authorizeWorkspaceFolder)
          throw new Error('Workspace folder selection is unavailable.')
        const folder =
          snapshot.opened === null ? null : await authorizeWorkspaceFolder!(snapshot.opened)
        if ((snapshot.files.length || snapshot.directories.length) && !authorizeResource)
          throw new Error('Workspace resource validation is unavailable.')
        for (const path of snapshot.files) await authorizeResource!(path, 'file')
        for (const path of snapshot.directories) await authorizeResource!(path, 'directory')
        if (
          window.isDestroyed() ||
          !event.senderFrame ||
          event.senderFrame !== window.webContents.mainFrame ||
          event.senderFrame.url.split('#')[0] !== shellUrl.href
        )
          throw new Error('The Nawa workspace closed while validating resources.')
        return active.send(id, value, option, snapshot, folder)
      }
      case 'stop':
        return active.stop(id)
      case 'retrySave':
        return active.retrySave(id)
      case 'decide':
        return active.decide(id, value, option)
      default:
        throw new Error('Unknown general agent action.')
    }
  })
  return (chatId: string, userEntryId: string) =>
    getService().store.artifactFolder(chatId, userEntryId)
}
