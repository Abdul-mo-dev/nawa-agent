import type { LegacyConversation } from '../../../shared/conversation-api'

/** Import remaining legacy chats, not just the opened folder; never delete the source keys. */
export function collectLegacyChats(
  storage: Pick<Storage, 'length' | 'key' | 'getItem'>,
): LegacyConversation[] {
  const conversations = new Set<string>()
  for (let i = 0; i < storage.length; i++) {
    const name = storage.key(i) ?? ''
    for (const prefix of ['home-ws-chat:', 'home-ws-draft:']) {
      if (name.startsWith(prefix)) conversations.add(name.slice(prefix.length))
    }
  }
  const result: LegacyConversation[] = []
  for (const conversation of conversations) {
    let messages: unknown[] = []
    try {
      const parsed: unknown = JSON.parse(storage.getItem(`home-ws-chat:${conversation}`) ?? '[]')
      if (Array.isArray(parsed)) messages = parsed
    } catch {
      /* A corrupt transcript must not block importing other chats. */
    }
    const draft = storage.getItem(`home-ws-draft:${conversation}`) ?? ''
    if (!messages.length && !draft) continue
    const folder = conversation === 'nawa-main-selection' ? null : conversation
    result.push({
      key: `home-ws-chat:${conversation}`,
      folder,
      folderName: folder?.replace(/\\/g, '/').split('/').filter(Boolean).pop() || 'Workspace',
      draft,
      modelId: storage.getItem(`nawa.chat-model:${conversation}`) || '',
      messages,
    })
  }
  return result
}
let initialization: Promise<{ databasePath: string; imported: number }> | null = null
export function initializeHistory(): Promise<{ databasePath: string; imported: number }> {
  if (initialization) return initialization
  initialization = (async () => {
    if (!window.nawaHistory)
      throw new Error(
        'History preload is missing. Rebuild the shell, fully close Nawa, and restart it.',
      )
    const initial = await window.nawaHistory.initialize()
    let legacy: LegacyConversation[] = []
    try {
      legacy = collectLegacyChats(localStorage)
    } catch {
      /* localStorage can be disabled. */
    }
    let imported = 0
    for (let i = 0; i < legacy.length; i += 20) {
      const result = await window.nawaHistory.initialize(legacy.slice(i, i + 20))
      imported += result.imported
    }
    return { databasePath: initial.databasePath, imported }
  })().catch((error: unknown) => {
    initialization = null
    throw error
  })
  return initialization
}
