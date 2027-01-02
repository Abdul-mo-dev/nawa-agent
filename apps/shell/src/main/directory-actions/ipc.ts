// Modified for Nawa: product branding and upgrade compatibility.
import { discoverLinkedImages, stageLinkedImages, finalizeWorkflowAssets } from './assets'
import { DirectorySearchService } from '../directory-file-index/service'
import { registerRagIpc } from '../rag/service'
import { registerRemoteEmbeddingIpc } from '../remote-models/ipc'
import { registerAnalyticsIpc } from '../analytics/service'
import { PreparedFileRefresh } from '../prepared-files/refresh'
import type { AnalyticsReadAction } from '../../shared/analytics-api'
import { FILE_SEARCH_CHANNEL } from '../../shared/file-search-api'
import { convertWorkflowFile, reviewWorkflowFile } from './workflow-cli'
import { reviewFileChanges } from '@nawa/file-parse'
import { importLegacyOffice, LegacyOfficeImportError } from '@nawa/electron-utils/legacy-office'
import { legacyOfficeMessage, normalizeLang } from '@nawa/i18n'
import { importSheetsCopy } from '../../../../sheets/src/main/sheets-main'
import { WorkbookImportTooLargeError } from '../../../../sheets/src/main/workbook-import'
import { app, ipcMain, shell, type WebContents } from 'electron'
import { getSourceCatalog } from '@nawa/project-store'
import { dirname } from 'node:path'
import type { AgentToolCall, DirectoryInteractionReply } from '@nawa/agent-core'
import type {
  DirectoryActionScope,
  DirectoryProposal,
  DirectoryPrepareContext,
} from '../../shared/directory-actions-api'
import { DIRECTORY_ACTION_CHANNEL } from '../../shared/directory-actions-api'
import { createDirectoryActionsClient } from '../../shared/directory-actions-client'
import { DirectoryActionManager } from './manager'
import { assertOriginalClosed, nativeBlank, openNativeStage } from './native-runtime'
import { copyWorkspacePaths, regularFile, hashFile } from './file-safety'

import { readLocation } from '../../shared/document-read'
import { fileCapabilities } from '../../shared/file-capabilities'

export function registerDirectoryActionsIpc(options: {
  roots(): Promise<string[]>
  isHomeSender(sender: WebContents): boolean
  isSettingsSender?(sender: WebContents): boolean
  extract(path: string): Promise<string>
  readText?: import('./manager').ActionDependencies['readText']
  changed(directories: string[]): void
  committed?(
    receipt: import('../../shared/directory-actions-api').DirectoryCommit,
    directory: boolean,
  ): void
}) {
  const search = new DirectorySearchService({
    stateDirectory: app.getPath('userData'),
    roots: options.roots,
  })
  const rag = registerRagIpc({
    ...options,
    onIndexed: async (folder, sources, profile) => {
      for (const source of sources)
        await getSourceCatalog(app.getPath('userData')).observe(source.path)
      await refresh.remember('search', folder, sources, profile)
    },
    onCleared: (folder) => refresh.forget('search', folder),
    onCancelled: () => refresh.pause('search'),
  })
  const isSettingsClient = (sender: WebContents) =>
    options.isHomeSender(sender) || options.isSettingsSender?.(sender) === true
  registerRemoteEmbeddingIpc(isSettingsClient, rag)
  const analytics = registerAnalyticsIpc({
    ...options,
    onPrepared: async (folder, sources) => {
      for (const source of sources)
        await getSourceCatalog(app.getPath('userData')).observe(source.path)
      await refresh.remember('analysis', folder, sources)
    },
    onCleared: (folder) => refresh.forget('analysis', folder),
    onCancelled: () => refresh.pause('analysis'),
  })
  const refresh = new PreparedFileRefresh({
    stateDirectory: app.getPath('userData'),
    roots: options.roots,
    recordIdentity: (path) => {
      const catalog = getSourceCatalog(app.getPath('userData'))
      if (!catalog.known(path)) void catalog.observe(path, false).catch(() => undefined)
    },
    refresh: async (kind, folder, path, profile, signal) => {
      if (kind === 'analysis') {
        const result = await analytics.prepareSelected(0, folder, [path], signal)
        if (result.failedFiles) throw new Error('Background table preparation failed.')
      } else await rag.refreshPrepared(folder, path, profile, signal)
    },
    remove: (kind, path, signal) =>
      kind === 'analysis'
        ? analytics.removePrepared(path, signal)
        : rag.removePrepared(path, signal),
    changed: (directory) => options.changed(directory ? [directory] : []),
  })
  refresh.start()
  let manager: DirectoryActionManager | undefined
  const owners = new Set<number>()
  const getManager = () =>
    (manager ??= new DirectoryActionManager({
      sourceIdentity: (path) => getSourceCatalog(app.getPath('userData')).known(path)?.sourceId,
      roots: options.roots,
      stateDirectory: app.getPath('userData'),
      open: openNativeStage,
      importOffice: async (path) => {
        try {
          const imported = await importLegacyOffice(path)
          return {
            bytes: imported.bytes,
            warnings: imported.dropped?.length
              ? [
                  legacyOfficeMessage(normalizeLang(app.getLocale()), 'omitted', {
                    count: imported.dropped.reduce((sum, item) => sum + item.count, 0),
                  }),
                ]
              : [],
          }
        } catch (cause) {
          if (cause instanceof LegacyOfficeImportError)
            throw new Error(legacyOfficeMessage(normalizeLang(app.getLocale()), cause.code), {
              cause,
            })
          throw cause
        }
      },
      importWorkbook: async (path) => {
        const lang = normalizeLang(app.getLocale())
        try {
          const imported = await importSheetsCopy(path)
          return {
            bytes: imported.bytes,
            warnings: [
              legacyOfficeMessage(lang, 'workbookCopy', { from: imported.format }),
              ...(['xls', 'ods', 'ots', 'xlsb'].includes(imported.format)
                ? [
                    legacyOfficeMessage(lang, 'workbookImport', {
                      formulas: imported.formulasAsValues,
                      sheets: imported.formulaReadFailures,
                    }),
                  ]
                : []),
            ],
          }
        } catch (cause) {
          if (cause instanceof WorkbookImportTooLargeError)
            throw new Error(legacyOfficeMessage(lang, 'tooLarge'), { cause })
          throw cause
        }
      },
      blank: nativeBlank,
      assertClosed: assertOriginalClosed,
      trash: (path) => shell.trashItem(path),
      extract: options.extract,
      readText: async (path, maxChars, offset, location, sourceHash, signal) => {
        if (fileCapabilities(path).search && sourceHash && signal)
          return rag.readSelected(
            path,
            { callerVerifiesRead: true, sourceHash, maxChars, offset, location },
            signal,
          )
        if (location)
          throw new Error(
            'This file type does not support structured locations. Use native inspection.',
          )
        if (options.readText) return options.readText(path, maxChars, offset)
        const text = await options.extract(path)
        return { ok: true, text: text.slice(offset, offset + maxChars), totalChars: text.length }
      },
      linkedImages: discoverLinkedImages,
      stageImages: stageLinkedImages,
      finalizeAssets: finalizeWorkflowAssets,
      search: (owner, paths, query, signal) =>
        rag.searchSelected(owner, paths, query, signal, () =>
          search.selected(owner, paths, query, signal),
        ),
      analytics: (owner, paths, action, payload, signal, preparation) =>
        analytics.selected(owner, paths, action, payload, signal, preparation),
      review: reviewFileChanges,
      convert: convertWorkflowFile,
      quality: reviewWorkflowFile,
      changed: (path) => options.changed([dirname(path)]),
      committed: options.committed,
    }))
  const trackOwner = (sender: WebContents): void => {
    const owner = sender.id
    if (!owners.has(owner)) {
      owners.add(owner)
      const revoke = () => {
        search.cancel(owner)
        void manager?.cancelOwner(owner).catch(console.error)
      }
      sender.once('destroyed', () => {
        revoke()
        owners.delete(owner)
      })
      sender.on('render-process-gone', revoke)
      sender.on('did-start-navigation', (_event, _url, _inPlace, mainFrame) => {
        if (mainFrame) revoke()
      })
    }
  }
  ipcMain.handle(FILE_SEARCH_CHANNEL, async (event, action: unknown, ...args: unknown[]) => {
    const settingsAction = action === 'settings' || action === 'saveSettings'
    if (
      event.senderFrame !== event.sender.mainFrame ||
      (!options.isHomeSender(event.sender) &&
        !(settingsAction && options.isSettingsSender?.(event.sender)))
    )
      throw new Error('File search is available only from Nawa workspace.')
    const owner = event.sender.id
    if (!settingsAction) trackOwner(event.sender)
    const folder = () => {
      if (typeof args[0] !== 'string') throw new Error('Choose a mounted directory.')
      return args[0]
    }
    switch (action) {
      case 'index':
        return search.indexFolder(owner, folder())
      case 'search':
        if (typeof args[1] !== 'string') throw new Error('Enter a query.')
        return search.search(owner, folder(), args[1], args[2] === true)
      case 'progress':
        return search.progress(owner)
      case 'cancel':
        return search.cancel(owner)
      case 'clear':
        return search.clear(owner)
      case 'settings':
        return search.settings()
      case 'saveSettings':
        if ((args[0] !== 'direct' && args[0] !== 'openrouter') || typeof args[1] !== 'string')
          throw new Error('Invalid reranker settings.')
        return search.saveSettings(args[0], args[1])
      default:
        throw new Error('Unknown file-search action.')
    }
  })
  const dispatch = async (owner: number, action: unknown, ...args: unknown[]) => {
    const m = getManager()
    const id = () => {
      if (typeof args[0] !== 'string' || args[0].length > 100)
        throw new Error('Invalid action identifier.')
      return args[0]
    }
    switch (action) {
      case 'analytics': {
        if (typeof args[1] !== 'string') throw new Error('Invalid analytical action.')
        return m.analyticsData(owner, id(), args[1] as AnalyticsReadAction, args[2])
      }
      case 'searchContents': {
        if (typeof args[1] !== 'string') throw new Error('Invalid search query.')
        return m.searchContents(owner, id(), args[1], args[2] as string[] | undefined)
      }
      case 'readFile':
        if (
          args[4] !== undefined &&
          (!args[4] || typeof args[4] !== 'object' || Array.isArray(args[4]))
        )
          throw new Error('Invalid document location.')
        return m.readFile(
          owner,
          id(),
          args[1] as string,
          args[2] as number | undefined,
          args[3] as number | undefined,
          args[4] === undefined ? undefined : readLocation(args[4] as Record<string, unknown>),
        )
      case 'validateEvidence':
        return m.validateEvidence(owner, id())
      case 'restoreEvidence':
        return m.restoreEvidence(
          owner,
          id(),
          args[1] as Parameters<DirectoryActionManager['restoreEvidence']>[2],
        )
      case 'checkCitation': {
        if (
          typeof args[0] !== 'string' ||
          typeof args[1] !== 'string' ||
          !/^[a-f\d]{64}$/.test(args[1])
        )
          throw new Error('Invalid citation.')
        try {
          await regularFile(await options.roots(), args[0])
          return (await hashFile(args[0])) === args[1]
        } catch {
          return false
        }
      }
      case 'validateFile': {
        if (typeof args[1] !== 'string') throw new Error('Invalid validation path.')
        return m.validateFile(owner, id(), args[1])
      }
      case 'inspect': {
        if (typeof args[1] !== 'string') throw new Error('Invalid inspection path.')
        return m.inspections.open(owner, id(), args[1])
      }
      case 'query': {
        if (typeof args[1] !== 'string' || args[1].length > 100)
          throw new Error('Invalid inspection identifier.')
        return m.inspections.execute(owner, id(), args[1], args[2] as AgentToolCall)
      }
      case 'closeInspection': {
        if (typeof args[1] !== 'string' || args[1].length > 100)
          throw new Error('Invalid inspection identifier.')
        return m.inspections.close(owner, id(), args[1])
      }
      case 'verifyInspections': {
        if (typeof args[1] !== 'string') throw new Error('Invalid response text.')
        return m.inspections.verify(owner, id(), args[1])
      }
      case 'verify': {
        if (typeof args[1] !== 'string') throw new Error('Invalid response text.')
        return m.verify(owner, id(), args[1])
      }
      case 'begin':
        return m.begin(owner, args[0] as DirectoryActionScope)
      case 'propose':
        return m.propose(owner, id(), args[1] as DirectoryProposal)
      case 'prepare':
        return m.prepare(owner, id(), args[1] as DirectoryPrepareContext)
      case 'pollWorkflow':
        return m.pollWorkflow(owner, id())
      case 'respondWorkflow':
        return m.respondWorkflow(owner, id(), args[1] as DirectoryInteractionReply)
      case 'execute':
        return m.execute(owner, id(), args[1] as AgentToolCall)
      case 'preview':
        return m.preview(owner, id())
      case 'commit':
        return m.commit(owner, id(), args[1])
      case 'discard':
        return m.discard(owner, id())
      case 'cancel':
        return m.cancel(owner, id())
      case 'copyPaths': {
        if (
          !Array.isArray(args[0]) ||
          !args[0].every((p) => typeof p === 'string') ||
          typeof args[1] !== 'string'
        )
          throw new Error('Invalid clipboard selection.')
        const result = await copyWorkspacePaths(await options.roots(), args[0], args[1])
        if (result.copied.length) options.changed([args[1]])
        return result
      }
      default:
        throw new Error('Unknown directory action.')
    }
  }
  ipcMain.handle(DIRECTORY_ACTION_CHANNEL, async (event, action: unknown, ...args: unknown[]) => {
    if (event.senderFrame !== event.sender.mainFrame || !options.isHomeSender(event.sender))
      throw new Error('Directory actions are available only from the Nawa workspace.')
    trackOwner(event.sender)
    return dispatch(event.sender.id, action, ...args)
  })
  // Private negative owners are never exposed by preload. Unlike renderer owners,
  // their lifetime is the run, not the selected panel or WebContents.
  let nextOwner = -1
  const createRunOwner = () => {
    const owner = nextOwner--
    let closed = false
    const pending = new Set<Promise<unknown>>()
    const api = createDirectoryActionsClient((action, ...args) => {
      if (closed) return Promise.reject(new Error('The run has ended.'))
      const work = dispatch(owner, action, ...args)
      pending.add(work)
      void work.then(
        () => pending.delete(work),
        () => pending.delete(work),
      )
      return work
    })
    return {
      api,
      async close() {
        closed = true
        await getManager().cancelOwner(owner)
        await Promise.allSettled([...pending])
        // A begin racing with cancellation may have allocated a new manager run.
        await getManager().cancelOwner(owner)
      },
    }
  }
  const expiry = setInterval(() => {
    void manager?.expire().catch(console.error)
  }, 60000)
  expiry.unref()
  app.once('will-quit', () => {
    refresh.stop()
    search.stop()
    clearInterval(expiry)
    for (const owner of owners) void manager?.cancelOwner(owner).catch(console.error)
  })
  const relocationHolds = new Map<string, () => void>()
  const hold = (oldPath: string, newPath: string) => {
    const key = JSON.stringify([oldPath, newPath])
    if (!relocationHolds.has(key)) relocationHolds.set(key, refresh.holdRelocation())
    return key
  }
  return {
    createRunOwner,
    holdRelocations: (events: import('@nawa/project-store').SourceOperation[]) => {
      for (const event of events) hold(event.oldPath, event.newPath ?? '')
    },
    deleted: async (oldPath: string, directory: boolean) => {
      const key = hold(oldPath, '')
      await refresh.deleted(oldPath, directory)
      relocationHolds.get(key)?.()
      relocationHolds.delete(key)
    },
    receipts: (paths: string[]) => analytics.request(0, { action: 'receipts', payload: { paths } }),
    forgetReceipts: (paths: string[]) =>
      analytics.request(0, { action: 'forget-receipts', payload: { paths } }),
    verifyEvidence: async (source: import('../../shared/directory-evidence').DirectoryEvidence) => {
      if (source.analytics?.length)
        await analytics.selected(
          0,
          [source.path],
          'verify',
          { sources: source.analytics },
          new AbortController().signal,
        )
    },
    relocate: async (oldPath: string, newPath: string, directory: boolean) => {
      const key = hold(oldPath, newPath)
      await refresh.relocate(oldPath, newPath, directory)
      await rag.relocate(oldPath, newPath, directory)
      await analytics.relocate(oldPath, newPath, directory)
      await search.relocate(oldPath, newPath, directory)
      relocationHolds.get(key)?.()
      relocationHolds.delete(key)
    },
    statuses: async (paths: string[], verify = true) => {
      const [searchState, analysisState, background] = await Promise.allSettled([
        rag.statuses(paths, verify),
        analytics.request(0, { action: 'statuses', paths, verify }),
        refresh.statuses(paths),
      ])
      return {
        search: searchState.status === 'fulfilled' ? searchState.value : [],
        analysis:
          analysisState.status === 'fulfilled'
            ? (analysisState.value as import('../../shared/analytics-api').AnalyticsFileStatus[])
            : [],
        background: background.status === 'fulfilled' ? background.value : [],
        errors: [searchState, analysisState, background]
          .filter((value): value is PromiseRejectedResult => value.status === 'rejected')
          .map((value) => String(value.reason)),
      }
    },
  }
}
