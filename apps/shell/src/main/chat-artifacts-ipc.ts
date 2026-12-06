import { app, ipcMain, shell, type BrowserWindow } from 'electron'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  CHAT_ARTIFACT_CHANNEL,
  type ChatArtifactScope,
  type ChatArtifactResult,
} from '../shared/chat-artifacts'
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
  listResults?(chatId: string, messageId: string): Promise<ChatArtifactResult[]>
  checkResult?(chatId: string, messageId: string, resultId: string): Promise<ChatArtifactResult>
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
      if (!['preview', 'open', 'reveal', 'list', 'check'].includes(String(action)))
        throw new Error('Unknown artifact action.')
      validateScope(scope)
      if (action === 'list' || action === 'check') {
        if (scope.mode !== 'agent') {
          if (action === 'list') return []
          throw new Error('Recorded output checks are available for General Agent tasks.')
        }
        if (
          action === 'check' &&
          (typeof reference !== 'string' || !/^[\da-f-]{36}$/i.test(reference))
        )
          throw new Error('Invalid task result ID.')
        const result =
          action === 'list'
            ? ((await options.listResults?.(scope.chatId, scope.messageId)) ?? [])
            : options.checkResult
              ? await options.checkResult(scope.chatId, scope.messageId, reference as string)
              : undefined
        assertSender()
        if (result === undefined) throw new Error('Output checks are unavailable.')
        return result
      }
      const access = await accessFor(scope)
      const path = await authorizedArtifact(access, reference)
      if (action === 'open' || action === 'reveal') {
        if (action === 'open') await checkOpenable(path)
        else {
          const info = await lstat(path)
          if (!info.isFile() || info.nlink !== 1) throw new Error('Select a regular file.')
        }
        const current = await authorizedArtifact(await accessFor(scope), reference)
        assertSender()
        if (current !== path) throw new Error('The file scope changed.')
        if (action === 'reveal') shell.showItemInFolder(path)
        else if (!options.openDocument(path)) throw new Error('The file could not be opened.')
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
