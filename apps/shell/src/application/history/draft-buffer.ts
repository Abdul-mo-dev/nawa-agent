import type { ConversationDraft, ConversationDraftApi } from '../../shared/conversation-api'
import { sameAgentDraft, type AgentDraftSettings } from '../../shared/general-agent-draft'

/** One ordered writer for a composer, independent of the conversation transcript. */
export class DraftBuffer {
  private snapshot: ConversationDraft
  private persisted: ConversationDraft
  private generation = 0
  private savedGeneration = 0
  private tail: Promise<unknown> = Promise.resolve()
  private failure: string | null = null
  private consumeFailure: string | null = null
  private pendingConsume: number | undefined
  private scheduled = false
  private listeners = new Set<() => void>()

  constructor(
    snapshot: ConversationDraft,
    private readonly api: ConversationDraftApi,
  ) {
    this.snapshot = snapshot
    this.persisted = snapshot
  }

  static async load(id: string, api: ConversationDraftApi): Promise<DraftBuffer> {
    return new DraftBuffer(await api.getDraft(id), api)
  }

  getSnapshot = (): ConversationDraft => this.snapshot
  get dirty(): boolean {
    return this.generation !== this.savedGeneration
  }
  get error(): string | null {
    return this.failure ?? this.consumeFailure
  }
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  private emit() {
    for (const listener of this.listeners) listener()
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation)
    this.tail = result.catch(() => undefined)
    return result
  }

  edit(text: string): void {
    this.replace(text, this.snapshot.agent)
  }

  /** Replace one complete draft. Later edits cannot mutate an in-flight submission. */
  replace(text: string, agent?: AgentDraftSettings): void {
    if (text === this.snapshot.text && sameAgentDraft(agent, this.snapshot.agent)) return
    this.generation++
    this.snapshot = { ...this.snapshot, text, agent: agent && structuredClone(agent) }
    this.emit()
    // Submit promptly, including while a backend run owns the transcript. A
    // detached buffer's queued write still completes after its view unmounts.
    if (!this.scheduled) {
      this.scheduled = true
      queueMicrotask(() => {
        this.scheduled = false
        void this.saveOnce().catch(() => undefined)
      })
    }
  }

  /** Capture text now; later typing cannot become part of this submission. */
  capture(): Promise<ConversationDraft> {
    const generation = this.generation
    const text = this.snapshot.text
    const agent = this.snapshot.agent && structuredClone(this.snapshot.agent)
    return this.enqueue(async () => {
      if (
        generation === this.savedGeneration &&
        text === this.persisted.text &&
        sameAgentDraft(agent, this.persisted.agent)
      )
        return this.persisted
      try {
        let saved: ConversationDraft
        try {
          saved = await this.api.saveDraft({
            id: this.snapshot.id,
            revision: this.persisted.revision,
            text,
            agent: agent ?? null,
          })
        } catch (error) {
          const current = await this.api.getDraft(this.snapshot.id)
          if (
            current.text === text &&
            sameAgentDraft(current.agent, agent) &&
            current.revision === this.persisted.revision + 1 &&
            current.consumedRevision === null
          ) {
            // The worker can commit before its reply is lost. Exact readback
            // acknowledges that write without replacing any newer version.
            saved = current
          } else {
            // An accepted send may consume the previous version concurrently.
            // Rebase only over that explicit empty reset, never over another edit.
            if (current.text !== '' || current.consumedRevision !== this.persisted.revision)
              throw error
            this.persisted = current
            saved = await this.api.saveDraft({
              id: current.id,
              revision: current.revision,
              text,
              agent: agent ?? null,
            })
          }
        }
        this.persisted = saved
        this.savedGeneration = generation
        this.failure = null
        this.snapshot = {
          ...saved,
          text: generation === this.generation ? saved.text : this.snapshot.text,
          agent: generation === this.generation ? saved.agent : this.snapshot.agent,
        }
        this.emit()
        return saved
      } catch (error) {
        this.failure = error instanceof Error ? error.message : String(error)
        this.snapshot = { ...this.snapshot }
        this.emit()
        throw error
      }
    })
  }

  saveOnce = async (): Promise<void> => {
    await this.capture()
  }

  flush = async (): Promise<void> => {
    await this.tail
    if (this.pendingConsume !== undefined) await this.consume(this.pendingConsume)
    while (this.dirty) await this.saveOnce()
  }

  /** Clear only the submitted version; preserve newer saved or unsaved typing. */
  consume(revision: number): Promise<void> {
    this.pendingConsume = revision
    return this.enqueue(async () => {
      try {
        const result = await this.api.consumeDraft({ id: this.snapshot.id, revision })
        const keepLocal = this.dirty
        const knownVersion =
          result.draft.revision === this.persisted.revision &&
          result.draft.text === this.persisted.text &&
          sameAgentDraft(result.draft.agent, this.persisted.agent)
        const consumedReset =
          result.draft.text === '' &&
          !result.draft.agent &&
          result.draft.revision === this.persisted.revision + 1 &&
          result.draft.consumedRevision === this.persisted.revision
        // A failed compare-and-swap may return another window's newer draft.
        // Never adopt that revision beneath unsaved local edits: the next save
        // would otherwise overwrite that window without a conflict.
        if (!result.consumed && keepLocal && !knownVersion && !consumedReset)
          throw new Error(
            'This draft changed in another window. Your unsaved draft is still here; copy it before reloading.',
          )
        this.persisted = result.draft
        this.snapshot = {
          ...result.draft,
          text: keepLocal ? this.snapshot.text : result.draft.text,
          agent: keepLocal ? this.snapshot.agent : result.draft.agent,
        }
        if (this.pendingConsume === revision) this.pendingConsume = undefined
        this.consumeFailure = null
        this.emit()
      } catch (error) {
        this.consumeFailure = error instanceof Error ? error.message : String(error)
        this.snapshot = { ...this.snapshot }
        this.emit()
        throw error
      }
    })
  }
}
