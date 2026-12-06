import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { CHAT_SKILLS_CHANNELS } from '@nawa/agent-core/chat-skills-api'
import { directoryStageFor } from '../../../../packages/electron-utils/src/directory-stage'
import { ChatSkillsStore } from './chat-skills-store'

export function registerChatSkillsIpc(): void {
  const store = new ChatSkillsStore(app.getPath('userData'))
  const allowed = (sender: { isDestroyed(): boolean }) => {
    if (sender.isDestroyed() || directoryStageFor(sender))
      throw new Error('Chat skills are unavailable in this workflow.')
  }
  ipcMain.handle(
    CHAT_SKILLS_CHANNELS.available,
    ({ sender }) => !sender.isDestroyed() && !directoryStageFor(sender),
  )
  ipcMain.handle(CHAT_SKILLS_CHANNELS.list, ({ sender }) => {
    allowed(sender)
    return store.list()
  })
  ipcMain.handle(CHAT_SKILLS_CHANNELS.resolve, ({ sender }, ids) => {
    allowed(sender)
    return store.resolve(ids)
  })
  ipcMain.handle(CHAT_SKILLS_CHANNELS.remove, ({ sender }, id) => {
    allowed(sender)
    return store.remove(id)
  })
  ipcMain.handle(CHAT_SKILLS_CHANNELS.deleted, ({ sender }) => {
    allowed(sender)
    return store.deleted()
  })
  ipcMain.handle(CHAT_SKILLS_CHANNELS.restore, ({ sender }, receipt) => {
    allowed(sender)
    return store.restore(receipt)
  })
  ipcMain.handle(CHAT_SKILLS_CHANNELS.import, async ({ sender }, kind: unknown) => {
    allowed(sender)
    if (kind !== 'file' && kind !== 'folder') throw new Error('Choose a skill file or folder.')
    const options: Electron.OpenDialogOptions = {
      properties: [kind === 'folder' ? 'openDirectory' : 'openFile'],
      ...(kind === 'file'
        ? { filters: [{ name: 'Instruction skills', extensions: ['md', 'zip'] }] }
        : {}),
    }
    const window = BrowserWindow.fromWebContents(sender)
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    allowed(sender)
    if (result.canceled || !result.filePaths[0]) return null
    const path = result.filePaths[0]
    if (kind === 'folder') return store.importFolder(path)
    if (/\.md$/i.test(path)) return store.importMarkdown(path)
    if (/\.zip$/i.test(path)) return store.importZip(path)
    throw new Error('Choose a Markdown skill file or ZIP archive.')
  })
}
