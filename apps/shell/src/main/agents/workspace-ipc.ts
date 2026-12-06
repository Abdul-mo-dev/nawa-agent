import { app, ipcMain, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  WORKSPACE_RUN_CHANGED,
  WORKSPACE_RUN_CHANNEL,
  type WorkspaceRunStart,
} from '../../shared/workspace-run-api'
import type { DirectoryInteractionReply } from '@nawa/agent-core'
import { WorkspaceRunService } from './workspace-service'
import { readDesktopAiSettings } from '@nawa/electron-utils/desktop-ai-ipc'
import { backendModelTransport } from './model-transport'
import { applicationRunCoordinator } from './run-coordinator'

/** The trusted shell is the sole caller. No generic worker RPC or backend credentials are exposed. */
export function registerWorkspaceRunIpc(
  options: Omit<
    ConstructorParameters<typeof WorkspaceRunService>[0],
    'notify' | 'loadSettings' | 'transport'
  > & { isHomeSender(sender: WebContents): boolean },
) {
  const clients = new Set<WebContents>()
  const shellUrl = new URL(
    (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) ||
      pathToFileURL(join(__dirname, '../renderer/index.html')).href,
  )
  shellUrl.hash = ''
  const trusted = (sender: WebContents) =>
    !sender.isDestroyed() &&
    options.isHomeSender(sender) &&
    sender.mainFrame.url.split('#')[0] === shellUrl.href
  const service = new WorkspaceRunService({
    ...options,
    runs: () => applicationRunCoordinator(app.getPath('userData')),
    loadSettings: async () => readDesktopAiSettings(),
    transport: backendModelTransport,
    notify: (id) => {
      for (const sender of clients) if (trusted(sender)) sender.send(WORKSPACE_RUN_CHANGED, id)
    },
  })
  ipcMain.handle(WORKSPACE_RUN_CHANNEL, async (event, action: unknown, ...args: unknown[]) => {
    if (event.senderFrame !== event.sender.mainFrame || !trusted(event.sender))
      throw new Error('Workspace task controls are only available in the Nawa shell.')
    if (!clients.has(event.sender)) {
      clients.add(event.sender)
      event.sender.once('destroyed', () => clients.delete(event.sender))
    }
    if (action === 'start') return service.start(args[0] as WorkspaceRunStart)
    if (action === 'list') return service.list()
    const [id, token, key, value, confirmation] = args
    if (typeof id !== 'string' || !/^[a-f\d-]{36}$/i.test(id))
      throw new Error('Invalid conversation ID.')
    if (action === 'get') {
      if (token !== undefined && (typeof token !== 'string' || !/^[a-f\d-]{36}$/i.test(token)))
        throw new Error('Invalid request ID.')
      return token === undefined ? service.get(id) : service.getRequest(id, token as string)
    }
    if (typeof token !== 'string' || !/^[a-f\d-]{36}$/i.test(token))
      throw new Error('Invalid run token.')
    if (action === 'stop') return service.stop(id, token)
    if (action === 'retrySave') return service.retrySave(id, token)
    if (action === 'respond') return service.respond(id, token, key as DirectoryInteractionReply)
    if (
      action === 'approve' &&
      Number.isSafeInteger(key) &&
      typeof value === 'boolean' &&
      (confirmation === undefined || typeof confirmation === 'string')
    )
      return service.approve(id, token, key as number, value, confirmation as string | undefined)
    throw new Error('Unknown workspace task operation.')
  })
  return service
}
