import { chatError, type Lang } from '@nawa/i18n'
import type { DirectoryInteractionReply } from '@nawa/agent-core'
import type { HistoryScope } from '../../../shared/conversation-api'
import type {
  WorkspaceRunApi,
  WorkspaceRunSnapshot,
  WorkspaceRunStart,
} from '../../../shared/workspace-run-api'
import type { ConversationBuffer } from '../../../application/history/conversation-buffer'
import type {
  PendingSend,
  PrepareSelection,
  RunView,
} from '../../../application/workspace/workspace-run'

const idle: RunView = {
  phase: 'idle',
  busy: false,
  selection: null,
  activityMessageId: null,
  explanationOnly: false,
}

/** A renderer projection only. Detaching the view never stops the backend's task. */
export class RemoteWorkspaceRun {
  private snapshot: WorkspaceRunSnapshot | null = null
  private view: RunView = idle
  private listeners = new Set<() => void>()
  private unsubscribe?: () => void
  private starting = false
  private stopRequested = false
  private mounted = false
  private refreshPending = false
  private refreshAgain = false
  private attempt: WorkspaceRunStart | null = null
  private reconnectRequired = false
  private submissionEpoch = 0
  private submittedDraft: { requestId: string; revision: number } | null = null
  constructor(
    private readonly api: WorkspaceRunApi,
    private readonly buffer: ConversationBuffer,
    private readonly language: () => Lang,
    private readonly notice: (text: string | null) => void,
    private readonly saved: () => void,
    private readonly pauseQueue: () => void,
  ) {}
  private get id() {
    return this.buffer.getSnapshot().id
  }
  get busy() {
    return this.view.busy
  }
  get needsReconnect() {
    return this.reconnectRequired
  }
  getSnapshot = () => this.view
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private emit() {
    this.view = { ...this.view }
    for (const listener of this.listeners) listener()
  }
  readonly approvals = {
    subscribe: this.subscribe,
    getSnapshot: () => this.snapshot?.approval ?? null,
    decide: (key: number, allow: boolean, confirmation?: string) => {
      const token = this.snapshot?.token
      if (token)
        void this.api
          .approve(this.id, token, key, allow, confirmation)
          .catch((error) => this.notice(chatError(this.language(), error)))
    },
  }
  readonly workflow = {
    subscribe: this.subscribe,
    getSnapshot: () => this.snapshot?.workflow ?? null,
    decide: async (reply: DirectoryInteractionReply) => {
      const token = this.snapshot?.token
      if (token)
        try {
          await this.api.respond(this.id, token, reply)
        } catch (error) {
          this.notice(chatError(this.language(), error))
        }
    },
  }
  private retry = async () => {
    const token = this.snapshot?.token
    if (token) {
      await this.api.retrySave(this.id, token)
      await this.refresh()
    }
  }
  private apply(next: WorkspaceRunSnapshot | null): boolean {
    if (!next || !this.mounted || next.record.id !== this.id) return false
    const attempted = this.attempt?.requestId
    // A pending submission is reconciled only with its own run, including terminal results.
    if (attempted && next.requestId !== attempted) return false
    const previous = this.snapshot
    const current = this.buffer.getSnapshot()
    if (previous?.token === next.token && previous.sequence >= next.sequence) return true
    // Cached terminal results cannot replace edits saved after that run. Starting is not an exemption.
    if (
      next.record.revision < current.revision &&
      (next.terminal || previous?.token !== next.token)
    )
      return false
    if (
      next.terminal &&
      !attempted &&
      previous?.token !== next.token &&
      next.record.revision <= current.revision
    )
      return false
    this.snapshot = next
    this.view = { ...next.view, busy: !next.terminal }
    this.buffer.adoptRemote(next.record, next.terminal, next.saveError, this.retry)
    if (next.submitted && this.submittedDraft?.requestId === next.requestId) {
      const revision = this.submittedDraft.revision
      this.submittedDraft = null
      // The backend proves that the user message and draft consumption committed atomically.
      void this.buffer
        .consumeDraft(revision)
        .catch((error) => this.notice(chatError(this.language(), error)))
    }
    if (previous?.notice !== next.notice) this.notice(next.notice)
    this.reconnectRequired = false
    if (next.terminal) {
      if (next.view.phase !== 'completed') this.pauseQueue()
      this.saved()
    }
    this.emit()
    return true
  }
  private async refresh() {
    if (!this.mounted) return
    if (this.refreshPending) {
      this.refreshAgain = true
      return
    }
    this.refreshPending = true
    try {
      do {
        this.refreshAgain = false
        const epoch = this.submissionEpoch
        const requestId = this.attempt?.requestId
        const next = await this.api.get(this.id, requestId)
        // A fetch initiated before a submission cannot overwrite its state afterward.
        if (epoch === this.submissionEpoch && requestId === this.attempt?.requestId)
          this.apply(next)
      } while (this.refreshAgain && this.mounted)
    } catch (error) {
      if (this.mounted) this.notice(chatError(this.language(), error))
    } finally {
      this.refreshPending = false
    }
  }
  setMounted(mounted: boolean) {
    this.mounted = mounted
    this.unsubscribe?.()
    this.unsubscribe = undefined
    if (mounted) {
      this.unsubscribe = this.api.onChanged((id) => {
        if (id === this.id) void this.refresh()
      })
      void this.refresh()
    }
  }
  setWaiting(_waiting: boolean) {
    /* The backend derives approval state from the actual pending decision. */
  }
  private async dispatchAttempt() {
    const attempt = this.attempt
    if (!attempt || this.starting) return
    this.starting = true
    this.reconnectRequired = false
    this.emit()
    try {
      const next = await this.api.start(attempt)
      if (this.attempt !== attempt) return
      this.apply(next)
      if (this.stopRequested) await this.api.stop(this.id, next.token)
      this.attempt = null
      await this.refresh()
    } catch (error) {
      if (this.attempt !== attempt) return
      try {
        // get(requestId) waits for an in-flight acceptance, so null is a definite rejection.
        const current = await this.api.get(this.id, attempt.requestId)
        if (current) {
          if (this.apply(current) && this.stopRequested && !current.terminal)
            await this.api.stop(this.id, current.token)
          this.attempt = null
          await this.refresh()
        } else {
          this.attempt = null
          this.submittedDraft = null
          this.buffer.abandonRemote()
          this.view = idle
          this.pauseQueue()
          this.notice(chatError(this.language(), error))
          this.emit()
        }
      } catch {
        // Preserve exactly the submitted request. Retry must never execute a different prompt.
        this.reconnectRequired = true
        this.pauseQueue()
        this.notice(chatError(this.language(), error))
        this.emit()
      }
    } finally {
      this.starting = false
    }
  }
  async reconnect() {
    if (this.attempt) await this.dispatchAttempt()
    else await this.refresh()
  }
  async send(
    scope: HistoryScope,
    preparation?: PrepareSelection,
    options?: PendingSend,
    onStart?: () => void,
    reasoning?: WorkspaceRunStart['reasoning'],
  ) {
    if (this.busy || this.starting || this.attempt || !this.mounted) return
    this.submissionEpoch++
    this.stopRequested = false
    this.view = { ...idle, phase: 'preparing', busy: true, selection: scope }
    this.emit()
    onStart?.()
    this.notice(null)
    try {
      const revision = await this.buffer.beginRemote(this.retry)
      if (this.stopRequested) {
        this.buffer.abandonRemote()
        this.view = { ...idle, phase: 'cancelled' }
        this.pauseQueue()
        this.emit()
        return
      }
      const submitted = this.buffer.submittedDraft
      const question = options?.question ?? submitted?.text ?? this.buffer.getSnapshot().draft
      this.attempt = {
        id: this.id,
        requestId: crypto.randomUUID(),
        revision,
        scope,
        language: this.language(),
        ...(reasoning ? { reasoning } : {}),
        preparation,
        options: { ...options, question },
        draftRevision: options?.question === undefined ? submitted?.revision : undefined,
      }
      if (this.attempt.draftRevision !== undefined)
        this.submittedDraft = {
          requestId: this.attempt.requestId,
          revision: this.attempt.draftRevision,
        }
      await this.dispatchAttempt()
    } catch (error) {
      this.buffer.abandonRemote()
      this.view = idle
      this.pauseQueue()
      this.notice(chatError(this.language(), error))
      this.emit()
    }
  }
  cancel() {
    if (this.busy || this.starting || this.attempt) this.stopRequested = true
    const token = this.snapshot?.token
    if (
      token &&
      !this.snapshot?.terminal &&
      (!this.attempt || this.snapshot?.requestId === this.attempt.requestId)
    )
      void this.api.stop(this.id, token).then(
        () => this.refresh(),
        (error) => this.notice(chatError(this.language(), error)),
      )
  }
}
