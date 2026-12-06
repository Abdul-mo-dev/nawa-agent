import type {
  ConversationDraftApi,
  ConversationHistoryApi,
  ConversationRecord,
  HistorySave,
} from '../../shared/conversation-api'
import { DraftBuffer } from './draft-buffer'
import { reuseUnchangedEntries } from '../../shared/reuse-snapshot'

/** Serialize saves per conversation; an old async response must never replace a newer draft. */
export class ConversationBuffer {
  private record: ConversationRecord
  private generation = 0
  private savedGeneration = 0
  private pending: Promise<void> | null = null
  private listeners = new Set<() => void>()
  private failure: string | null = null
  private remoteOwned = false
  private remoteDraft: string | undefined
  private retryRemote: (() => Promise<void>) | undefined
  private savedMessages: Map<string, ConversationRecord['messages'][number]>
  private readonly draftWriter?: DraftBuffer
  private submission: { text: string; revision?: number } | undefined
  lastSave?: {
    durationMs: number
    changedMessages: number
    removedMessages: number
    payloadChars: number
  }

  constructor(
    record: ConversationRecord,
    private readonly api: Pick<ConversationHistoryApi, 'save'> & Partial<ConversationDraftApi>,
  ) {
    this.record = record
    this.savedMessages = new Map(record.messages.map((message) => [message.id, message]))
    if (api.getDraft && api.saveDraft && api.consumeDraft) {
      this.draftWriter = new DraftBuffer(
        {
          id: record.id,
          text: record.draft,
          revision: record.draftRevision ?? 0,
          updatedAt: record.updatedAt,
          consumedRevision: null,
        },
        api as ConversationDraftApi,
      )
      this.draftWriter.subscribe(() => {
        const draft = this.draftWriter!.getSnapshot()
        this.record = { ...this.record, draft: draft.text, draftRevision: draft.revision }
        this.emit()
      })
    }
  }
  getSnapshot = (): ConversationRecord => this.record
  subscribe = (callback: () => void): (() => void) => {
    this.listeners.add(callback)
    return () => this.listeners.delete(callback)
  }
  get dirty(): boolean {
    return this.generation !== this.savedGeneration || !!this.draftWriter?.dirty
  }
  get error(): string | null {
    return this.failure ?? this.draftWriter?.error ?? null
  }
  get submittedDraft(): { text: string; revision?: number } | undefined {
    return this.submission
  }
  consumeDraft(revision: number): Promise<void> {
    return this.draftWriter?.consume(revision) ?? Promise.resolve()
  }
  hasSavedRequest(message: ConversationRecord['messages'][number]): boolean {
    if (this.remoteOwned) return false // A streamed backend snapshot is not a persisted artifact authorization.
    const saved = this.savedMessages.get(message.id)
    return (
      !!saved &&
      saved.request?.id === message.request?.id &&
      saved.request?.outcome === message.request?.outcome
    )
  }
  private emit(): void {
    for (const callback of this.listeners) callback()
  }
  edit(change: (record: ConversationRecord) => ConversationRecord): void {
    const next = change(this.record)
    if (next === this.record) return
    if (next.id !== this.record.id) throw new Error("Cannot change a buffer's conversation ID.")
    const transcriptChanged = Object.keys(next).some(
      (key) =>
        key !== 'draft' &&
        key !== 'draftRevision' &&
        next[key as keyof ConversationRecord] !== this.record[key as keyof ConversationRecord],
    )
    this.draftWriter?.edit(next.draft)
    if (this.remoteOwned) {
      // The backend owns transcript, model and source mutations for the leased turn.
      // A user may still type or queue the next message while it executes.
      if (!this.draftWriter && next.draft !== this.record.draft) {
        this.remoteDraft = next.draft
        this.record = { ...this.record, draft: next.draft }
        this.emit()
      }
      return
    }
    this.record = this.draftWriter
      ? {
          ...next,
          draft: this.draftWriter.getSnapshot().text,
          draftRevision: this.draftWriter.getSnapshot().revision,
        }
      : next
    if (!this.draftWriter || transcriptChanged) this.generation++
    this.emit()
  }
  /** Save at most one snapshot; suitable for the bounded autosave timer during streaming. */
  saveOnce = async (): Promise<void> => {
    const draftSave = this.draftWriter?.saveOnce()
    if (this.remoteOwned || this.pending || this.generation === this.savedGeneration) {
      await Promise.all([draftSave, this.pending])
      return
    }
    const generation = this.generation
    const record = this.record
    const started = Date.now(),
      ids = new Set(record.messages.map((message) => message.id))
    const payload: HistorySave = {
      id: record.id,
      revision: record.revision,
      draft: record.draft,
      modelId: record.modelId,
      ...(this.draftWriter ? { preserveDraft: true } : {}),
      messages: record.messages.filter((message) => this.savedMessages.get(message.id) !== message),
      delta: true,
      removedIds: [...this.savedMessages.keys()].filter((id) => !ids.has(id)),
      baselineId: record.baselineId,
      lastChatAt: record.lastChatAt,
    }
    this.pending = this.api
      .save(payload)
      .then((result) => {
        this.lastSave = {
          durationMs: Date.now() - started,
          changedMessages: payload.messages.length,
          removedMessages: payload.removedIds?.length ?? 0,
          payloadChars: JSON.stringify(payload).length,
        }
        this.savedGeneration = generation
        this.savedMessages = new Map(record.messages.map((message) => [message.id, message]))
        this.failure = null
        this.record = {
          ...this.record,
          revision: result.revision,
          updatedAt: result.updatedAt,
          title: result.title,
        }
        this.emit()
      })
      .catch((error: unknown) => {
        this.failure = error instanceof Error ? error.message : String(error)
        // Notify without replacing the buffered content. The UI offers an explicit Retry.
        this.record = { ...this.record }
        this.emit()
        throw error
      })
      .finally(() => {
        this.pending = null
      })
    await Promise.all([this.pending, draftSave])
  }
  /** Hand transcript ownership to the backend only after existing client writes have drained. */
  async beginRemote(retry: () => Promise<void>): Promise<number> {
    const text = this.record.draft
    const captured = this.draftWriter?.capture()
    const [, draft] = await Promise.all([this.flush(), captured])
    if (this.remoteOwned) throw new Error('A backend run already owns this conversation.')
    this.remoteOwned = true
    this.remoteDraft = undefined
    this.retryRemote = retry
    this.submission = { text: draft?.text ?? text, revision: draft?.revision }
    return this.record.revision
  }
  adoptRemote(
    record: ConversationRecord,
    terminal: boolean,
    error: string | null,
    retry: () => Promise<void>,
  ) {
    if (record.id !== this.record.id) throw new Error('Unexpected backend conversation.')
    if (!this.draftWriter && !this.remoteOwned && this.dirty) this.remoteDraft = this.record.draft
    const draft = this.draftWriter?.getSnapshot().text ?? this.remoteDraft ?? record.draft
    this.remoteOwned = !terminal
    this.retryRemote = terminal ? undefined : retry
    this.record = {
      ...record,
      messages: reuseUnchangedEntries(this.record.messages, record.messages),
      draft,
      ...(this.draftWriter ? { draftRevision: this.draftWriter.getSnapshot().revision } : {}),
    }
    this.failure = error
    this.savedMessages = new Map(this.record.messages.map((message) => [message.id, message]))
    this.savedGeneration = this.generation
    if (terminal) {
      this.remoteDraft = undefined
      if (!this.draftWriter && draft !== record.draft) this.generation++
    }
    this.emit()
  }
  abandonRemote() {
    if (!this.remoteOwned) return
    this.remoteOwned = false
    this.retryRemote = undefined
    if (this.remoteDraft !== undefined) this.generation++
    this.remoteDraft = undefined
    this.emit()
  }
  /** Use after cancelling a run and before switching chats or closing the sidebar. */
  flush = async (): Promise<void> => {
    if (this.remoteOwned) {
      await this.draftWriter?.flush()
      if (this.failure) await this.retryRemote?.()
      return
    }
    if (this.pending) await this.pending
    while (this.generation !== this.savedGeneration) await this.saveOnce()
    await this.draftWriter?.flush()
  }
}

const detachedBuffers = new Set<ConversationBuffer>()
export function retainUntilSaved(buffer: ConversationBuffer): void {
  detachedBuffers.add(buffer)
  void buffer
    .flush()
    .then(() => detachedBuffers.delete(buffer))
    .catch(() => undefined)
}
export async function flushDetachedBuffers(): Promise<void> {
  for (const buffer of detachedBuffers) {
    await buffer.flush()
    detachedBuffers.delete(buffer)
  }
}
