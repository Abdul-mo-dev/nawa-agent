import { app, dialog, ipcMain, shell, type BrowserWindow, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readDesktopAiSettings } from '@nawa/electron-utils/desktop-ai-ipc'
import { GENERAL_AGENT_CHANGED, GENERAL_AGENT_CHANNEL } from '../../shared/general-agent-api'
import { prepareAgentMcpConfig, readAgentMcpServers } from './mcp-config'
import { generalAgentModel } from './model'
import { GeneralAgentService } from './service'
import { GeneralAgentStore } from './store'

/** No HTTP bridge or editor preload exposes this capability. */
export function registerGeneralAgentIpc(getWindow: () => BrowserWindow | null) {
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
      new GeneralAgentStore(join(app.getPath('userData'), 'general-agent')),
      async (turn) => {
        const { runPiTurn } = await import('./pi')
        const { createGeneralAgentHostTools } = await import('./host-tools')
        turn.signal.throwIfAborted()
        const hostTools = createGeneralAgentHostTools(
          join(app.getPath('userData'), 'general-agent'),
          turn.cwd,
          readDesktopAiSettings,
          turn.model.vision,
        )
        try {
          await runPiTurn({ ...turn, hostTools })
        } finally {
          await hostTools.close()
        }
      },
      (profileId, chatId) => generalAgentModel(readDesktopAiSettings(), profileId, chatId),
      (id) => {
        try {
          if (owner && !owner.isDestroyed()) owner.send(GENERAL_AGENT_CHANGED, id)
        } catch {
          // A closing renderer can lose its frame between the check and delivery.
          // Reopening loads the latest SQLite snapshot.
        }
      },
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
      owner.once('destroyed', stopAll)
      owner.on('render-process-gone', stopAll)
      owner.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) stopAll()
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
    if (action === 'create') return active.create()
    const [id, value, option] = args
    if (typeof id !== 'string' || !/^[\da-f-]{36}$/i.test(id))
      throw new Error('Invalid general chat ID.')
    switch (action) {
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
      case 'send':
        return active.send(id, value, option)
      case 'stop':
        return active.stop(id)
      case 'decide':
        return active.decide(id, value, option)
      default:
        throw new Error('Unknown general agent action.')
    }
  })
  return (chatId: string, userEntryId: string) =>
    getService().store.artifactFolder(chatId, userEntryId)
}
