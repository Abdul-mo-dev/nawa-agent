import { visibleAnswer } from '@nawa/agent-core'
import { app, ipcMain, shell, type WebContents } from 'electron'
import { conversationDatabasePath } from '../conversations/database'
import { Worker } from 'node:worker_threads'
import { CONVERSATION_CHANNEL, isHistoryScanCancelled } from '../../shared/conversation-api'
import workerSource from './history-worker.cjs?raw'
import { getSourceCatalog } from '@nawa/project-store'
import { authorizePath, within } from '../directory-actions/file-safety'

interface Options {
  isHomeSender: (sender: WebContents) => boolean
  roots: () => Promise<string[]>
}
interface WorkerReply {
  requestId?: number
  result?: unknown
  error?: string
  ready?: boolean
  startupError?: string
}
const OPERATIONS = new Set([
  'initialize',
  'list',
  'listFolders',
  'create',
  'get',
  'export',
  'save',
  'getDraft',
  'saveDraft',
  'consumeDraft',
  'rename',
  'delete',
  'restore',
  'purge',
  'archive',
  'branch',
  'revise',
  'switchVersion',
  'capture',
  'compare',
  'cancelScan',
  'revealDatabase',
])

/** A single trusted worker owns the SQLite connection; filesystem scans are bounded and asynchronous. */
export function registerHistoryIpc(options: Options) {
  const databasePath = conversationDatabasePath(app.getPath('userData'))
  let worker: Worker | null = null
  let ready: Promise<void> | null = null
  let nextId = 0
  let closing = false
  let quitRequested = false
  let beforeClose: (() => Promise<unknown>) | undefined
  let busyConversation: ((id: string) => boolean) | undefined
  let beforeRead: (() => Promise<unknown>) | undefined
  let afterPurge: ((id: string) => void) | undefined
  const clients = new Set<number>()
  const pending = new Map<
    number,
    {
      resolve: (value: unknown) => void
      reject: (reason: Error) => void
      timer: ReturnType<typeof setTimeout>
    }
  >()
  const failAll = (error: Error) => {
    for (const item of pending.values()) {
      clearTimeout(item.timer)
      item.reject(error)
    }
    pending.clear()
  }
  const ensureWorker = (): Promise<void> => {
    if (closing) return Promise.reject(new Error('Nawa history is shutting down.'))
    if (ready) return ready
    ready = new Promise<void>((resolve, reject) => {
      const instance = new Worker(workerSource, { eval: true, workerData: { databasePath } })
      worker = instance
      const bootTimeout = setTimeout(() => {
        const error = new Error(
          'The conversation database did not open. Check the history folder permissions.',
        )
        reject(error)
        failAll(error)
        void instance.terminate()
      }, 15000)
      instance.on('message', (reply: WorkerReply) => {
        if (reply.ready) {
          clearTimeout(bootTimeout)
          resolve()
          return
        }
        if (reply.startupError) {
          clearTimeout(bootTimeout)
          const error = new Error(reply.startupError)
          reject(error)
          failAll(error)
          return
        }
        if (typeof reply.requestId !== 'number') return
        const item = pending.get(reply.requestId)
        if (!item) return
        pending.delete(reply.requestId)
        clearTimeout(item.timer)
        if (reply.error) item.reject(new Error(reply.error))
        else item.resolve(reply.result)
      })
      instance.on('error', (error) => {
        clearTimeout(bootTimeout)
        reject(error)
        failAll(error)
      })
      instance.on('exit', () => {
        clearTimeout(bootTimeout)
        const error = new Error(
          'History worker stopped. Unsaved text has not been discarded; retry saving.',
        )
        reject(error)
        failAll(error)
        if (worker === instance) {
          worker = null
          ready = null
        }
      })
    })
    return ready
  }
  const call = async (
    operation: string,
    payload: unknown,
    owner = 0,
    roots: string[] = [],
  ): Promise<unknown> => {
    await ensureWorker()
    if (pending.size >= 64)
      throw new Error('The history service is busy. Please retry the operation.')
    const result = await new Promise<unknown>((resolve, reject) => {
      const requestId = ++nextId
      const timer = setTimeout(
        () => {
          pending.delete(requestId)
          if (
            (operation === 'capture' || operation === 'compare') &&
            payload &&
            typeof payload === 'object'
          ) {
            worker?.postMessage({ requestId: ++nextId, operation: 'cancelScan', payload, owner })
          }
          reject(
            new Error(
              operation === 'capture' || operation === 'compare'
                ? 'Fingerprint check timed out. The directory has not been reported as unchanged.'
                : 'History operation timed out. Retry saving before leaving this conversation.',
            ),
          )
        },
        operation === 'capture' || operation === 'compare' ? 45000 : 15000,
      )
      pending.set(requestId, { resolve, reject, timer })
      try {
        worker!.postMessage({ requestId, operation, payload, roots, owner })
      } catch (error) {
        pending.delete(requestId)
        clearTimeout(timer)
        reject(error)
      }
    })
    // Worker replies are detached copies. Clean older transcripts on read
    // without migrating the database or changing user input and tool receipts.
    if (result && typeof result === 'object') {
      const clean = (record: unknown) => {
        if (
          !record ||
          typeof record !== 'object' ||
          !('messages' in record) ||
          !Array.isArray(record.messages)
        )
          return
        for (const message of record.messages) {
          if (message?.role === 'assistant' && typeof message.text === 'string')
            message.text = visibleAnswer(message.text)
        }
      }
      if (operation === 'export' && 'conversation' in result && 'versions' in result) {
        clean(result.conversation)
        if (Array.isArray(result.versions)) result.versions.forEach(clean)
      } else clean(result)
    }
    return result
  }
  ipcMain.handle(CONVERSATION_CHANNEL, async (event, operation: unknown, payload: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !options.isHomeSender(event.sender)) {
      throw new Error('Conversation history is only available to the Nawa workspace.')
    }
    if (typeof operation !== 'string' || !OPERATIONS.has(operation))
      throw new Error('Unsupported history operation.')
    if (
      operation === 'save' &&
      payload &&
      typeof payload === 'object' &&
      'consumeDraftRevision' in payload
    )
      throw new Error('Draft consumption belongs to an accepted backend request.')
    const owner = event.sender.id
    if (!clients.has(owner)) {
      clients.add(owner)
      event.sender.once('destroyed', () => {
        clients.delete(owner)
        if (worker && !closing) void call('cancelOwner', {}, owner).catch(() => undefined)
      })
    }
    if (operation === 'revealDatabase') {
      await ensureWorker()
      shell.showItemInFolder(databasePath)
      return
    }
    if (
      ['list', 'listFolders', 'get', 'create', 'getDraft', 'saveDraft', 'consumeDraft'].includes(
        operation,
      )
    )
      await beforeRead?.()
    if (
      [
        'save',
        'rename',
        'delete',
        'restore',
        'purge',
        'archive',
        'branch',
        'revise',
        'switchVersion',
        'capture',
      ].includes(operation) &&
      payload &&
      typeof payload === 'object' &&
      'id' in payload &&
      typeof payload.id === 'string' &&
      busyConversation?.(payload.id)
    )
      throw new Error(
        'Wait for the active conversation task to finish before changing its history.',
      )
    const scanning = operation === 'capture' || operation === 'compare'
    const roots = scanning ? await options.roots() : []
    if (
      operation === 'create' &&
      payload &&
      typeof payload === 'object' &&
      'folder' in payload &&
      typeof payload.folder === 'string'
    ) {
      const catalog = getSourceCatalog(app.getPath('userData'))
      const folder = payload.folder
      const { lstat } = await import('node:fs/promises')
      let chatKind = 'directory'
      try {
        chatKind = (await lstat(payload.folder)).isFile() ? 'file' : 'directory'
      } catch {
        /* Legacy/unavailable binding. */
      }
      const allowed = (await options.roots()).some((root) => within(root, folder))
      if (allowed)
        try {
          await authorizePath(await options.roots(), payload.folder)
          await catalog.observe(payload.folder)
        } catch {
          /* Retain an unavailable historical binding. */
        }
      const known = catalog.known(payload.folder)
      payload = { ...payload, sourceId: known?.sourceId, chatKind }
    }
    const result = await call(operation, payload, owner, roots)
    if (
      operation === 'purge' &&
      payload &&
      typeof payload === 'object' &&
      'id' in payload &&
      typeof payload.id === 'string'
    )
      afterPurge?.(payload.id)
    if (scanning && isHistoryScanCancelled(result)) return result
    if (scanning && JSON.stringify(roots) !== JSON.stringify(await options.roots())) {
      throw new Error('Workspace folders changed during the fingerprint check. Check again.')
    }
    return result
  })
  // Let already-submitted writes finish before closing the connection. A failed worker cannot trap Quit.
  app.on('before-quit', (event) => {
    if (event.defaultPrevented) return
    if (closing || !worker) return
    event.preventDefault()
    if (quitRequested) return
    quitRequested = true
    const instance = worker
    void (async () => {
      try {
        await beforeClose?.()
        await call('close', {})
      } catch {
        /* SQLite transactions remain crash-safe. */
      } finally {
        closing = true
        await instance.terminate().catch(() => undefined)
        failAll(new Error('Nawa closed.'))
        app.quit()
      }
    })()
  })
  return {
    beforeClose: (callback: () => Promise<unknown>) => {
      beforeClose = callback
    },
    guardActiveRuns: (callback: (id: string) => boolean) => {
      busyConversation = callback
    },
    onPurged: (callback: (id: string) => void) => {
      afterPurge = callback
    },
    repository: {
      get: async (id: string) => {
        await beforeRead?.()
        return (await call('get', {
          id,
        })) as import('../../shared/conversation-api').ConversationRecord
      },
      save: (input: import('../../shared/conversation-api').HistorySave) =>
        call('save', input) as ReturnType<
          import('../../shared/conversation-api').ConversationHistoryApi['save']
        >,
      consumeDraft: (input: { id: string; revision: number }) =>
        call('consumeDraft', input) as ReturnType<
          import('../../shared/conversation-api').ConversationHistoryApi['consumeDraft']
        >,
    },
    artifactSelection: async (id: string, messageId: string) => {
      await beforeRead?.()
      return (await call('artifactSelection', { id, messageId })) as {
        base: string | null
        files: string[]
      }
    },
    relocate: (oldPath: string, newPath: string, directory: boolean) =>
      call('relocate', { oldPath, newPath, directory }),
    beforeReads: (barrier: () => Promise<unknown>) => {
      beforeRead = barrier
    },
  }
}
