import { app, ipcMain, shell, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CHAT_ARTIFACT_CHANNEL, type ChatArtifactScope } from '../shared/chat-artifacts'
import {
  authorizedArtifact,
  checkOpenable,
  chatExternalUrl,
  previewArtifact,
  type ArtifactAccess,
} from './chat-artifacts'

interface Options {
  getWindow(): BrowserWindow | null
  agentFolder(chatId: string, messageId: string): string
  workspaceSelection(
    chatId: string,
    messageId: string,
  ): Promise<{ base: string | null; files: string[] }>
  roots(): readonly string[]
  openDocument(path: string): boolean
}

function validateScope(value: unknown): asserts value is ChatArtifactScope {
  if (
    !value ||
    typeof value !== 'object' ||
    !('mode' in value) ||
    (value.mode !== 'agent' && value.mode !== 'workspace') ||
    !('chatId' in value) ||
    typeof value.chatId !== 'string' ||
    !/^[\w-]{1,100}$/.test(value.chatId) ||
    !('messageId' in value) ||
    typeof value.messageId !== 'string' ||
    !/^[\w-]{1,100}$/.test(value.messageId)
  )
    throw new Error('Invalid chat artifact scope.')
}

export function registerChatArtifactsIpc(options: Options): void {
  const url = new URL(
    (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) ||
      pathToFileURL(join(__dirname, '../renderer/index.html')).href,
  )
  url.hash = ''
  const accessFor = async (scope: ChatArtifactScope): Promise<ArtifactAccess> => {
    if (scope.mode === 'agent') {
      const base = options.agentFolder(scope.chatId, scope.messageId)
      return { base, roots: [base] }
    }
    const selected = await options.workspaceSelection(scope.chatId, scope.messageId)
    return { ...selected, roots: options.roots() }
  }
  ipcMain.handle(
    CHAT_ARTIFACT_CHANNEL,
    async (event, action: unknown, scope: unknown, reference: unknown) => {
      const assertSender = () => {
        const win = options.getWindow()
        if (
          !win ||
          win.isDestroyed() ||
          win.webContents !== event.sender ||
          !event.senderFrame ||
          event.senderFrame !== event.sender.mainFrame ||
          event.senderFrame.url.split('#')[0] !== url.href
        )
          throw new Error('Chat artifacts are available only in the Nawa desktop workspace.')
      }
      assertSender()
      if (action === 'external') return shell.openExternal(chatExternalUrl(scope))
      if (action !== 'preview' && action !== 'open') throw new Error('Unknown artifact action.')
      validateScope(scope)
      const access = await accessFor(scope)
      const path = await authorizedArtifact(access, reference)
      if (action === 'open') {
        await checkOpenable(path)
        const current = await authorizedArtifact(await accessFor(scope), reference)
        assertSender()
        if (current !== path || !options.openDocument(path))
          throw new Error('The file could not be opened.')
        return
      }
      const result = await previewArtifact(path, access.roots)
      if ((await authorizedArtifact(await accessFor(scope), reference)) !== path)
        throw new Error('The file scope changed.')
      assertSender()
      return result
    },
  )
}
