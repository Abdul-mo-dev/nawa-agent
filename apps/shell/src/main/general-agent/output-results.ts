import { lstat } from 'node:fs/promises'
import { extname } from 'node:path'
import { OPENABLE_FILE_EXTENSIONS } from '@nawa/file-formats'
import type { ChatArtifactReceipt, ChatArtifactResult } from '../../shared/chat-artifacts'
import { resourcePathKey } from '../../shared/resource-selection'
import { authorizedArtifact } from '../chat-artifacts'
import {
  artifactSourceStamp,
  checkArtifactFormat,
  checkMessage,
  MAX_OUTPUT_BYTES,
  OutputCheckLimitError,
  readArtifactSnapshot,
  type ArtifactCheckOptions,
} from './output-checks'
import type { GeneralAgentStore } from './store'

/** One visible entry per output path; later writes replace stale check evidence. */
export function latestArtifactReceipts(
  receipts: readonly ChatArtifactReceipt[],
): ChatArtifactReceipt[] {
  const outputs = new Map<string, ChatArtifactReceipt>()
  for (const receipt of receipts) {
    const key = resourcePathKey(receipt.reference)
    const previous = outputs.get(key)
    outputs.set(
      key,
      previous?.operation === 'created' && receipt.operation === 'modified'
        ? { ...receipt, operation: 'created' }
        : receipt,
    )
  }
  return [...outputs.values()]
}

export class GeneralAgentResults {
  private readonly pending = new Map<string, Promise<ChatArtifactResult>>()
  private readonly reads = new Set<Promise<ChatArtifactResult[]>>()
  private readonly controller = new AbortController()
  private readonly signal: AbortSignal

  constructor(
    private readonly store: GeneralAgentStore,
    private readonly options: ArtifactCheckOptions = {},
  ) {
    this.signal = options.signal
      ? AbortSignal.any([this.controller.signal, options.signal])
      : this.controller.signal
  }

  /** Drain snapshots and their child processes before the shared store is closed. */
  stopAll(): Promise<unknown> | undefined {
    this.controller.abort(new Error('Nawa is stopping file checks.'))
    const work = [...this.pending.values(), ...this.reads]
    if (work.length) return Promise.allSettled(work)
  }

  list(chatId: string, userEntryId: string): Promise<ChatArtifactResult[]> {
    if (this.signal.aborted) return Promise.reject(this.signal.reason)
    const work = this.listCurrent(chatId, userEntryId)
    this.reads.add(work)
    void work.finally(() => this.reads.delete(work)).catch(() => undefined)
    return work
  }

  private async listCurrent(chatId: string, userEntryId: string): Promise<ChatArtifactResult[]> {
    this.signal.throwIfAborted()
    const receipts = latestArtifactReceipts(this.store.artifactReceipts(chatId, userEntryId))
    if (!receipts.length) return []
    const cwd = this.store.artifactFolder(chatId, userEntryId)
    // Bounded batches avoid opening hundreds of filesystem requests at once.
    const results: ChatArtifactResult[] = []
    for (let offset = 0; offset < receipts.length; offset += 8) {
      this.signal.throwIfAborted()
      results.push(
        ...(await Promise.all(
          receipts.slice(offset, offset + 8).map((receipt) => this.current(cwd, receipt)),
        )),
      )
    }
    this.signal.throwIfAborted()
    this.store.artifactReceipts(chatId, userEntryId)
    return results
  }

  check(
    chatId: string,
    userEntryId: string,
    resultId: string,
    originalVersion = false,
  ): Promise<ChatArtifactResult> {
    if (this.signal.aborted) return Promise.reject(this.signal.reason)
    if (!/^[\da-f-]{36}$/i.test(resultId))
      return Promise.reject(new Error('Invalid task result ID.'))
    const key = `${chatId}/${userEntryId}/${resultId}`
    const pending = this.pending.get(key)
    if (pending) return pending
    if (this.pending.size >= 2)
      return Promise.reject(
        new Error('Two file checks are already running. Try again when one finishes.'),
      )
    const work = this.runCheck(chatId, userEntryId, resultId, originalVersion)
    this.pending.set(key, work)
    void work.finally(() => this.pending.delete(key)).catch(() => undefined)
    return work
  }

  private async runCheck(
    chatId: string,
    userEntryId: string,
    resultId: string,
    originalVersion: boolean,
  ): Promise<ChatArtifactResult> {
    this.signal.throwIfAborted()
    const receipt = latestArtifactReceipts(this.store.artifactReceipts(chatId, userEntryId)).find(
      (output) => output.id === resultId,
    )
    if (!receipt) throw new Error('Task result is no longer available. Refresh the results.')
    const cwd = this.store.artifactFolder(chatId, userEntryId)
    let checked: ChatArtifactReceipt
    try {
      const snapshot = await readArtifactSnapshot(cwd, receipt.reference, true, this.signal)
      if (
        originalVersion &&
        (snapshot.fingerprint !== receipt.fingerprint ||
          snapshot.sourceStamp !== receipt.sourceStamp)
      )
        return this.current(cwd, receipt)
      const format = await checkArtifactFormat(receipt.reference, snapshot, {
        ...this.options,
        signal: this.signal,
      })
      checked = {
        ...receipt,
        fingerprint: snapshot.fingerprint,
        sourceStamp: snapshot.sourceStamp,
        checks: [
          {
            kind: 'readable',
            status: 'passed',
            checkedAt: Date.now(),
            fingerprint: snapshot.fingerprint,
          },
          ...(format ? [format] : []),
        ],
      }
    } catch (error) {
      this.signal.throwIfAborted()
      if (originalVersion) return this.current(cwd, receipt)
      checked = {
        ...receipt,
        checks: [
          {
            kind: 'readable',
            status: error instanceof OutputCheckLimitError ? 'not-checked' : 'failed',
            checkedAt: Date.now(),
            details: [checkMessage(error)],
          },
        ],
      }
    }
    const result = await this.current(cwd, checked)
    this.signal.throwIfAborted()
    // Do not resurrect a purged turn or attach checks to a subsequently replaced receipt.
    this.store.updateArtifactReceipt(
      chatId,
      userEntryId,
      checked,
      false,
      originalVersion ? receipt : undefined,
    )
    return result
  }

  private async current(cwd: string, receipt: ChatArtifactReceipt): Promise<ChatArtifactResult> {
    try {
      this.signal.throwIfAborted()
      const path = await authorizedArtifact({ base: cwd, roots: [cwd] }, receipt.reference)
      this.signal.throwIfAborted()
      const info = await lstat(path)
      this.signal.throwIfAborted()
      if (!info.isFile() || info.nlink !== 1) throw new Error('Output is not a regular file.')
      return {
        ...receipt,
        availability:
          receipt.sourceStamp && receipt.sourceStamp !== artifactSourceStamp(info)
            ? 'changed'
            : 'available',
        canOpen:
          info.size <= MAX_OUTPUT_BYTES &&
          OPENABLE_FILE_EXTENSIONS.includes(extname(path).slice(1).toLowerCase()),
      }
    } catch (error) {
      this.signal.throwIfAborted()
      return {
        ...receipt,
        availability:
          (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unavailable',
        canOpen: false,
      }
    }
  }
}
