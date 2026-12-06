import { app, BrowserWindow, dialog, ipcMain, type WebContents } from 'electron'
import { lstat } from 'node:fs/promises'
import { extname } from 'node:path'
import { isSupportedTreeFile } from './folder-tree'
import { getSourceCatalog } from '@nawa/project-store'
import { SOURCE_CHANNEL, type SourceView } from '../shared/source-api'
import { authorizePath, within } from './directory-actions/file-safety'
import { confirmedMissing } from './prepared-files/source'
import type { registerDirectoryActionsIpc } from './directory-actions/ipc'
import type { registerHistoryIpc } from './history/history-ipc'

export function registerSourceManagement(options: {
  roots(): Promise<string[]>
  isHomeSender(sender: WebContents): boolean
  preparation: ReturnType<typeof registerDirectoryActionsIpc>
  history: ReturnType<typeof registerHistoryIpc>
  changed(): void
  moved?(oldPath: string, newPath: string, directory: boolean, operationId?: string): void
  isOpenPath?(path: string): boolean
  attach?(folder: string): Promise<void>
  relocateRoots?(oldPath: string, newPath: string): Promise<void>
  inventory?(folder: string): Promise<import('../shared/workspace-api').WorkspaceScope>
}) {
  const catalog = getSourceCatalog(app.getPath('userData'))
  let historyPending: Promise<void> = Promise.resolve()
  let preparationPending: Promise<void> = Promise.resolve()
  const reconcile = () => {
    options.preparation.holdRelocations(catalog.operations('workspace-preparation'))
    historyPending = historyPending
      .catch(() => undefined)
      .then(async () => {
        let changed = false
        for (const event of catalog.operations('workspace-editors')) {
          try {
            if (event.kind === 'move')
              options.moved?.(
                event.oldPath,
                event.newPath!,
                event.directory,
                event.token ?? String(event.id),
              )
            catalog.acknowledge('workspace-editors', event.id)
          } catch (error) {
            console.warn('Nawa: editor source bindings will retry.', error)
            // Later moves may depend on this old path. Keep this consumer in
            // journal order while allowing transcript recovery to continue.
            break
          }
          changed = true
        }
        for (const event of catalog.operations('workspace-history')) {
          if (event.kind === 'move' && event.directory)
            await options.relocateRoots?.(event.oldPath, event.newPath!)
          if (event.kind === 'move')
            await options.history.relocate(event.oldPath, event.newPath!, event.directory)
          catalog.acknowledge('workspace-history', event.id)
          changed = true
        }
        if (changed) options.changed()
      })
    preparationPending = preparationPending
      .catch(() => undefined)
      .then(async () => {
        await historyPending
        let changed = false
        for (const event of catalog.operations('workspace-preparation')) {
          if (event.kind === 'move')
            await options.preparation.relocate(event.oldPath, event.newPath!, event.directory)
          catalog.acknowledge('workspace-preparation', event.id)
          changed = true
        }
        if (changed) options.changed()
      })
    void historyPending.catch((error) =>
      console.warn('Nawa: history source reconciliation will retry.', error),
    )
    void preparationPending.catch((error) =>
      console.warn('Nawa: preparation source reconciliation will retry.', error),
    )
  }
  reconcile()
  const retry = setInterval(reconcile, 30000)
  retry.unref()
  app.once('before-quit', () => clearInterval(retry))
  const execute = async (sender: WebContents | null, action: unknown, input: unknown, verify: unknown = false) => {
      if (
        !Array.isArray(input) ||
        input.length > 256 ||
        Buffer.byteLength(JSON.stringify(input)) > 256000
      )
        throw new Error('Check at most 256 selected sources with bounded evidence.')
      const paths = input.map((value) => {
        if (action !== 'evidence') return value
        const known = typeof value?.sourceId === 'string' ? catalog.byId(value.sourceId) : undefined
        return known && (known.path === value.path || known.previousPaths.includes(value.path))
          ? known.path
          : value?.path
      })
      if (paths.some((path) => typeof path !== 'string' || path.length > 4096))
        throw new Error('Invalid source paths.')
      const roots = await options.roots()
      if (action === 'locate') {
        if (paths.length !== 1) throw new Error('Choose one source to reconnect.')
        const oldPath = paths[0] as string,
          previous = catalog.known(oldPath)
        if (!previous && !roots.some((root) => within(root, oldPath)))
          throw new Error('This source has no saved workspace binding.')
        const kind = previous?.kind ?? (isSupportedTreeFile(oldPath) ? 'file' : 'directory')
        if (kind === 'file' && options.isOpenPath?.(oldPath))
          throw new Error(
            'Save or close the original source tab before reconnecting it. Its saved conversation remains available in workspace history.',
          )
        const owner = sender && BrowserWindow.fromWebContents(sender)
        if (!owner) throw new Error('The source picker window is unavailable.')
        const picked = await dialog.showOpenDialog(owner, {
          title: 'Locate conversation source',
          properties: kind === 'file' ? ['openFile'] : ['openDirectory'],
        })
        if (picked.canceled || !picked.filePaths[0]) return null
        const path = picked.filePaths[0],
          stat = await lstat(path)
        if (stat.isSymbolicLink() || (kind === 'directory' ? !stat.isDirectory() : !stat.isFile()))
          throw new Error('Choose the matching source type.')
        if (kind === 'file' && extname(path).toLowerCase() !== extname(oldPath).toLowerCase())
          throw new Error('Choose a source with the same file format.')
        const { fingerprintSource } = await import('@nawa/project-store')
        if (
          kind === 'file' &&
          previous?.contentHash &&
          (await fingerprintSource(path)) !== previous.contentHash
        ) {
          const answer = await dialog.showMessageBox(owner, {
            type: 'question',
            title: 'Reconnect changed source',
            message:
              'The selected file has different contents. Reconnect this conversation to it as a new source revision?',
            detail:
              'Earlier answers retain their historical evidence and must be checked before use.',
            buttons: ['Reconnect', 'Cancel'],
            defaultId: 1,
            cancelId: 1,
          })
          if (answer.response !== 0) return null
        }
        if (kind === 'directory' && !roots.some((root) => within(root, path)))
          await options.attach?.(path)
        catalog.move(oldPath, path, kind === 'directory')
        await catalog.observe(path)
        reconcile()
        await historyPending
        return { path, kind }
      }
      if (action === 'receipts' || action === 'forget-receipts') {
        if (paths.length !== 1) throw new Error('Choose one source for saved analysis.')
        const path = paths[0] as string
        if (!roots.some((root) => within(root, path)) && !catalog.known(path))
          throw new Error('This source has no saved history in the workspace.')
        // Reading immutable stored results does not treat them as current-source evidence.
        const known = catalog.known(path)
        const aliases = [path, ...(known?.previousPaths ?? [])].slice(0, 32)
        if (action === 'forget-receipts') {
          if (verify !== true) throw new Error('Confirm deletion of the saved analytical receipts.')
          return options.preparation.forgetReceipts(aliases)
        }
        return options.preparation.receipts(aliases)
      }
      const values: SourceView[] = []
      const attached: string[] = []
      for (const path of paths as string[]) {
        const attachedRoot = roots.some((root) => within(root, path))
        const opened = options.isOpenPath?.(path) === true
        if (!attachedRoot && !opened) {
          values.push({ path, source: catalog.known(path) ?? null, access: 'detached', errors: [] })
          continue
        }
        try {
          if (attachedRoot) await authorizePath(roots, path)
          const source = await catalog.observe(path, action === 'evidence' || verify === true)
          if (catalog.operations('workspace-history').some((event) => event.kind === 'move'))
            reconcile()
          values.push({
            path,
            source,
            access: attachedRoot ? 'attached' : 'opened-file',
            errors: [],
          })
          if (attachedRoot && source.availability === 'available' && source.kind === 'file')
            attached.push(path)
        } catch (error) {
          // No file bytes are accessed when authorization or root availability fails.
          let known = catalog.known(path)
          if (
            known?.availability !== 'missing-confirmed' &&
            (await confirmedMissing(roots, path).catch(() => false))
          ) {
            catalog.deleted(path, known?.kind === 'directory')
            known = catalog.known(path)
          }
          values.push({
            path,
            source: known
              ? {
                  ...known,
                  availability:
                    known.availability === 'missing-confirmed' ? 'missing-confirmed' : 'unknown',
                  verificationBasis: 'unavailable',
                  reason: String(error),
                  checkedAt: Date.now(),
                }
              : null,
            access: 'attached',
            errors: [String(error)],
          })
        }
      }
      if (JSON.stringify(roots) !== JSON.stringify(await options.roots()))
        throw new Error('Workspace access changed during the source check.')
      if (action === 'evidence')
        return Promise.all(
          input.map(async (source, i) => {
            if (!source || typeof source.hash !== 'string' || !/^[a-f0-9]{64}$/.test(source.hash))
              throw new Error('Invalid evidence fingerprint.')
            const value = values[i]!
            let state =
              value.access === 'detached'
                ? 'detached'
                : value.source?.availability !== 'available' ||
                    value.source.verificationBasis !== 'hash'
                  ? 'unavailable'
                  : value.source.contentHash === source.hash
                    ? 'current'
                    : 'changed'
            if (source.sourceId && source.sourceId !== value.source?.sourceId) state = 'changed'
            if (state === 'current')
              try {
                await options.preparation.verifyEvidence({
                  ...source,
                  path: value.path,
                  analytics: source.analytics?.map(
                    (ref: import('../shared/analytics-api').SourceRef) => ({
                      ...ref,
                      path: value.path,
                    }),
                  ),
                  myAgent: source.myAgent ? { ...source.myAgent, path: value.path } : undefined,
                })
              } catch (error) {
                state = /changed|generation|revision/i.test(String(error))
                  ? 'changed'
                  : 'unavailable'
              }
            return { path: source.path, state, checkedAt: Date.now() }
          }),
        )
      if (action !== 'statuses') throw new Error('Unknown source operation.')
      const prepared = attached.length
        ? await options.preparation.statuses(attached, verify === true)
        : null
      for (const value of values) {
        if (
          catalog
            .operations('workspace-editors')
            .some(
              (event) =>
                event.oldPath === value.path ||
                event.newPath === value.path ||
                (event.directory &&
                  (within(event.oldPath, value.path) ||
                    (!!event.newPath && within(event.newPath, value.path)))),
            )
        )
          value.errors.push(
            'The filesystem operation completed; editor history bindings are still being reconciled.',
          )
        if (
          verify === true &&
          value.source?.kind === 'directory' &&
          value.source.availability === 'available' &&
          options.inventory
        ) {
          const inventory = await options.inventory(value.path)
          const readiness = await options.preparation.statuses(inventory.paths, false)
          value.inventory = {
            files: inventory.paths.length,
            complete: !inventory.truncated,
            indexed: readiness.search.filter((file) => file.status === 'embedded').length,
            analysisReady: readiness.analysis.filter((file) => file.state === 'ready').length,
            needsReview: readiness.analysis.filter((file) => file.state === 'needs-review').length,
            changed: new Set(
              [
                ...readiness.search.filter((file) => file.status === 'stale'),
                ...readiness.analysis.filter((file) => file.state === 'changed'),
              ].map((file) => file.path),
            ).size,
            checkedAt: Date.now(),
            basis: 'recorded-preparation-status',
          }
          value.errors.push(...readiness.errors)
        }
        value.search = prepared?.search.find((status) => status.path === value.path)
        value.analysis = prepared?.analysis.find((status) => status.path === value.path)
        if (
          value.analysis?.sourceId &&
          value.source &&
          value.analysis.sourceId !== value.source.sourceId
        )
          value.analysis = {
            ...value.analysis,
            state: 'changed',
            message: 'This file replaced an earlier source. Prepare its tables before analysis.',
          }
        value.background = prepared?.background.find((status) => status.path === value.path)
        value.errors.push(...(prepared?.errors ?? []))
        if (!value.source) continue
        for (const [kind, artifact] of [
          ['search', value.search],
          ['analysis', value.analysis],
        ] as const) {
          if (!artifact) continue
          catalog.artifact({
            sourceId: value.source.sourceId,
            kind,
            sourceRevision: artifact.sourceHash ?? null,
            generation: artifact.sourceHash ?? '',
            profile: '',
            state: 'status' in artifact ? artifact.status : artifact.state,
            updatedAt: Date.now(),
            details: { ...artifact },
          })
        }
      }
      return values
  }
  ipcMain.handle(SOURCE_CHANNEL, (event, action: unknown, input: unknown, verify: unknown = false) => {
    if (event.senderFrame !== event.sender.mainFrame || !options.isHomeSender(event.sender))
      throw new Error('Source metadata is available only in the workspace.')
    return execute(event.sender, action, input, verify)
  })
  return {
    statuses: (paths: string[], verify = false) => execute(null, 'statuses', paths, verify) as Promise<SourceView[]>,
    moved(oldPath: string, newPath: string, directory: boolean) {
      catalog.move(oldPath, newPath, directory)
      reconcile()
    },
    deleted(path: string, directory: boolean) {
      catalog.deleted(path, directory)
      reconcile()
    },
    ready: () => historyPending,
  }
}
