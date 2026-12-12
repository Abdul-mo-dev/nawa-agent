import { app, ipcMain, safeStorage, shell, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  CONNECTIONS_CHANGED,
  CONNECTIONS_CHANNEL,
  type ConnectionConnectInput,
  type ConnectionSetupInput,
} from '../../shared/connections-api'
import { ConnectionVault } from './vault'
import { ConnectionsService } from './service'
import type { OAuthClientConfig } from './types'
import { safeConnectionError } from './errors'

export function registerConnectionsIpc(
  getWindow: () => BrowserWindow | null | undefined,
  getSettingsWindow?: () => BrowserWindow | null | undefined,
): ConnectionsService {
  const source = new URL(
    (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) ||
      pathToFileURL(join(__dirname, '../renderer/index.html')).href,
  )
  source.hash = ''
  const registeredWindows = () => new Set([getWindow(), getSettingsWindow?.()])
  const trusted = (window: BrowserWindow | null | undefined): window is BrowserWindow =>
    !!window &&
    !window.isDestroyed() &&
    window.webContents.mainFrame.url.split('#')[0] === source.href
  const defaults: Partial<Record<'google' | 'microsoft', OAuthClientConfig>> = {}
  if (process.env.NAWA_GOOGLE_CLIENT_ID)
    defaults.google = {
      provider: 'google',
      clientId: process.env.NAWA_GOOGLE_CLIENT_ID,
      clientSecret: process.env.NAWA_GOOGLE_CLIENT_SECRET,
      tenant: 'common',
    }
  if (process.env.NAWA_MICROSOFT_CLIENT_ID)
    defaults.microsoft = {
      provider: 'microsoft',
      clientId: process.env.NAWA_MICROSOFT_CLIENT_ID,
      tenant: process.env.NAWA_MICROSOFT_TENANT ?? 'common',
    }
  const service = new ConnectionsService({
    vault: new ConnectionVault(join(app.getPath('userData'), 'connections', 'accounts.v1.enc'), {
      available: () =>
        app.isReady() &&
        safeStorage.isEncryptionAvailable() &&
        (process.platform !== 'linux' ||
          !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())),
      encrypt: (value) => safeStorage.encryptString(value),
      decrypt: (value) => safeStorage.decryptString(value),
    }),
    openExternal: (url) => shell.openExternal(url),
    defaults,
    changed: () => {
      for (const window of registeredWindows()) {
        try {
          if (trusted(window)) window.webContents.send(CONNECTIONS_CHANGED)
        } catch {
          /* A closing renderer reloads metadata on its next visit. */
        }
      }
    },
  })
  ipcMain.handle(CONNECTIONS_CHANNEL, async (event, action: unknown, ...args: unknown[]) => {
    if (
      !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame ||
      ![...registeredWindows()].some(
        (window) => trusted(window) && event.sender === window.webContents,
      )
    )
      throw new Error('Connected accounts can be managed only in Nawa settings.')
    if (args.length > 1) throw new Error('Invalid connection request.')
    try {
      switch (action) {
        case 'get':
          return service.get()
        case 'configure':
          return service.configure(args[0] as ConnectionSetupInput)
        case 'cancel':
          service.cancel()
          return
        case 'disconnect':
          if (typeof args[0] !== 'string') throw new Error('Choose the account to disconnect.')
          return service.disconnect(args[0])
        case 'connect': {
          const cancel = () => service.cancel()
          const navigating = (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
            if (details.isMainFrame && !details.isSameDocument) cancel()
          }
          event.sender.once('destroyed', cancel)
          event.sender.on('did-start-navigation', navigating)
          try {
            return await service.connect(args[0] as ConnectionConnectInput)
          } finally {
            event.sender.removeListener('destroyed', cancel)
            event.sender.removeListener('did-start-navigation', navigating)
          }
        }
        default:
          throw new Error('Unknown connection action.')
      }
    } catch (error) {
      throw safeConnectionError(error)
    }
  })
  app.on('before-quit', (event) => {
    if (!event.defaultPrevented) service.cancel()
  })
  app.once('will-quit', () => service.dispose())
  return service
}
