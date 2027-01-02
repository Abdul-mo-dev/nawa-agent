import { chatError } from '@nawa/i18n'
import { createHash, randomUUID } from 'node:crypto'
import type { RunCoordinator, RunLease, RunStatus } from './run-coordinator'
import type { Lang } from '@nawa/i18n'
import type { AgentTransport, DirectoryInteractionReply } from '@nawa/agent-core'
import type { AiSettings } from '@nawa/ai-provider'
import { isReasoningSelection } from '@nawa/ai-provider/browser'
import type { ConversationHistoryApi } from '../../shared/conversation-api'
import type { DirectoryActionsApi } from '../../shared/directory-actions-api'
import type { ResourceSelection } from '../../shared/resource-selection'
import { decodeResourceSelection } from '../../shared/resource-selection'
import type { SourcesApi } from '../../shared/source-api'
import type {
  WorkspaceRunSnapshot,
  WorkspaceRunStart,
  WorkspaceRunSummary,
} from '../../shared/workspace-run-api'
import { ConversationBuffer } from '../../application/history/conversation-buffer'
import { ApprovalController } from '../../application/directory-actions/controller'
import { WorkflowController } from '../../application/directory-actions/workflow-controller'
import type { DirectorySkillApi } from '../../application/ai/directory-skill'
import { WorkspaceChatRunCoordinator } from '../../application/workspace/workspace-run'

interface Dependencies {
  history: Pick<ConversationHistoryApi, 'get' | 'save'> &
    Partial<Pick<ConversationHistoryApi, 'consumeDraft'>>
  createOwner(): { api: DirectoryActionsApi; close(): Promise<void> }
  fileApi: DirectorySkillApi
  sourceStatuses: SourcesApi['statuses']
  authorize(path: string, kind: 'file' | 'directory'): Promise<void>
  loadSettings(): Promise<AiSettings>
  transport(settings: AiSettings, language: () => Lang): AgentTransport
  notify(id: string): void
  runs?: RunCoordinator | (() => RunCoordinator)
}
interface Run {
  id: string
  lease?: RunLease
  ledgerStatus?: RunStatus
  token: string
  requestId: string
  fingerprint: string
  updatedAt: number
  sequence: number
  buffer: ConversationBuffer
  coordinator: WorkspaceChatRunCoordinator
  approval: ApprovalController
  workflow: WorkflowController
  owner: ReturnType<Dependencies['createOwner']>
  notice: string | null
  saveError: string | null
  terminal: boolean
  finalizing: boolean
  timer?: ReturnType<typeof setTimeout>
  checkpoint?: ReturnType<typeof setInterval>
  unsubscribe: (() => void)[]
  finalization?: Promise<void>
}
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-f\d-]{36}$/i.test(id)
const terminalPhase = (phase: string) =>
  ['completed', 'cancelled', 'failed', 'incomplete', 'save-failed'].includes(phase)

function normalizeStart(raw: WorkspaceRunStart): WorkspaceRunStart {
  if (
    !raw ||
    !validId(raw.id) ||
    (raw.reasoning !== undefined && !isReasoningSelection(raw.reasoning)) ||
    !Number.isSafeInteger(raw.revision) ||
    raw.revision < 0 ||
    !['en', 'ja', 'ar'].includes(raw.language) ||
    (raw.requestId !== undefined && !validId(raw.requestId)) ||
    (raw.draftRevision !== undefined &&
      (!Number.isSafeInteger(raw.draftRevision) || raw.draftRevision < 0))
  )
    throw new Error('Invalid workspace task.')
  const scope = decodeResourceSelection(raw.scope)
  const supplied = raw.options
  if (
    supplied &&
    (typeof supplied.question !== 'string' ||
      supplied.question.length > 128000 ||
      (supplied.displayText !== undefined &&
        (typeof supplied.displayText !== 'string' || supplied.displayText.length > 128000)) ||
      (supplied.previousAnswer !== undefined &&
        (typeof supplied.previousAnswer !== 'string' ||
          supplied.previousAnswer.length > 1000000)) ||
      (supplied.answerOnly !== undefined && typeof supplied.answerOnly !== 'boolean') ||
      (supplied.userId !== undefined && !validId(supplied.userId)))
  )
    throw new Error('Invalid workspace message.')
  const options = supplied && {
    question: supplied.question,
    ...(supplied.displayText !== undefined ? { displayText: supplied.displayText } : {}),
    ...(supplied.previousAnswer !== undefined ? { previousAnswer: supplied.previousAnswer } : {}),
    ...(supplied.answerOnly !== undefined ? { answerOnly: supplied.answerOnly } : {}),
    ...(supplied.userId !== undefined ? { userId: supplied.userId } : {}),
    ...(supplied.scope ? { scope: decodeResourceSelection(supplied.scope) } : {}),
  }
  let preparation: WorkspaceRunStart['preparation']
  if (raw.preparation) {
    const selected = decodeResourceSelection({
      opened: raw.preparation.folder,
      files: raw.preparation.paths,
      directories: [],
    })
    preparation = { folder: selected.opened, paths: [...selected.files] }
  }
  return {
    id: raw.id,
    requestId: raw.requestId ?? randomUUID(),
    revision: raw.revision,
    ...(raw.draftRevision !== undefined ? { draftRevision: raw.draftRevision } : {}),
    scope,
    language: raw.language,
    ...(raw.reasoning ? { reasoning: raw.reasoning } : {}),
    ...(options ? { options } : {}),
    ...(preparation ? { preparation } : {}),
  }
}

/** Application-owned workspace execution. Renderer subscriptions never own tool or model lifetimes. */
export class WorkspaceRunService {
  private readonly runs = new Map<string, Run>()
  private readonly starting = new Set<string>()
  private readonly attempts = new Map<
    string,
    { fingerprint: string; promise: Promise<WorkspaceRunSnapshot> }
  >()
  private closing = false
  constructor(private readonly deps: Dependencies) {}
  private ledger() {
    return typeof this.deps.runs === 'function' ? this.deps.runs() : this.deps.runs
  }
  isBusy(id: string): boolean {
    return this.starting.has(id) || (!!this.runs.get(id) && !this.runs.get(id)!.terminal)
  }
  private snapshot(run: Run): WorkspaceRunSnapshot {
    return {
      submitted: run.buffer
        .getSnapshot()
        .messages.some(
          (value) =>
            value.role === 'user' &&
            value.request?.id === run.requestId &&
            run.buffer.hasSavedRequest(value),
        ),
      token: run.token,
      requestId: run.requestId,
      sequence: run.sequence,
      record: run.buffer.getSnapshot(),
      view: run.coordinator.getSnapshot(),
      approval: run.approval.getSnapshot(),
      workflow: run.workflow.getSnapshot(),
      notice: run.notice,
      saving: run.finalizing,
      saveError: run.saveError,
      terminal: run.terminal,
    }
  }
  get(id: string): WorkspaceRunSnapshot | null {
    const run = this.runs.get(id)
    return run ? this.snapshot(run) : null
  }
  forget(id: string): void {
    if (this.isBusy(id))
      throw new Error(
        'Wait for the active conversation task to finish before deleting its history.',
      )
    const run = this.runs.get(id)
    if (run) this.dispose(run)
    this.runs.delete(id)
    try {
      this.deps.notify(id)
    } catch {
      /* The deleted conversation may have no mounted view. */
    }
  }
  list(): WorkspaceRunSummary[] {
    return [...this.runs.values()]
      .filter((run) => !run.terminal)
      .map((run) => ({
        id: run.id,
        token: run.token,
        requestId: run.requestId,
        phase: run.coordinator.getSnapshot().phase,
        status: (run.saveError
          ? 'save-failed'
          : run.finalizing
            ? 'saving'
            : run.approval.getSnapshot() || run.workflow.getSnapshot()?.interaction
              ? 'waiting'
              : 'running') as WorkspaceRunSummary['status'],
        title: run.buffer.getSnapshot().title,
        updatedAt: run.updatedAt,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }
  async getRequest(id: string, requestId: string): Promise<WorkspaceRunSnapshot | null> {
    // A null result must mean no accepted task, not merely an authorization still in progress.
    await this.attempts.get(`${id}:${requestId}`)?.promise.catch(() => undefined)
    return this.recoverRequest(id, requestId)
  }
  private async recoverRequest(
    id: string,
    requestId: string,
  ): Promise<WorkspaceRunSnapshot | null> {
    const active = this.runs.get(id)
    if (active?.requestId === requestId) return this.snapshot(active)
    const stored = this.ledger()?.request(id, requestId)
    if (!stored) return null
    if (stored.finishedAt === null)
      throw new Error('This accepted task is still recovering. Retry the connection.')
    const record = await this.deps.history.get(id)
    const phase =
      stored.status === 'running' || stored.status === 'waiting' ? 'incomplete' : stored.status
    return {
      submitted: record.messages.some(
        (value) => value.role === 'user' && value.request?.id === requestId,
      ),
      token: stored.id,
      requestId,
      sequence: stored.sequence,
      record,
      view: {
        phase,
        busy: false,
        selection: null,
        activityMessageId: null,
        explanationOnly: false,
      },
      approval: null,
      workflow: null,
      notice:
        phase === 'incomplete'
          ? 'Nawa closed before this task finished. Review the saved results before starting another task.'
          : null,
      saving: false,
      saveError: null,
      terminal: true,
    }
  }
  private publish(run: Run) {
    clearTimeout(run.timer)
    run.timer = undefined
    run.sequence++
    run.updatedAt = Date.now()
    try {
      this.deps.notify(run.id)
    } catch {
      /* A closed UI does not end the task. */
    }
  }
  private changed(run: Run) {
    if (!run.timer) run.timer = setTimeout(() => this.publish(run), 100)
    const view = run.coordinator.getSnapshot()
    const status =
      run.approval.getSnapshot() || run.workflow.getSnapshot()?.interaction ? 'waiting' : 'running'
    if (run.lease && !run.finalizing && !run.terminal && run.ledgerStatus !== status) {
      try {
        run.lease.event('status', status)
        run.ledgerStatus = status
      } catch (error) {
        run.saveError = message(error)
        queueMicrotask(() => run.coordinator.cancel())
      }
    }
    if (!run.finalizing && !run.terminal && !view.busy && view.phase === 'save-failed') {
      run.saveError =
        run.notice ?? 'The response could not be saved. Retry saving before starting another task.'
      clearInterval(run.checkpoint)
    } else if (!run.finalizing && !run.terminal && !view.busy && terminalPhase(view.phase))
      void this.finish(run)
  }
  private async authorizeScope(scope: ResourceSelection) {
    if (scope.opened) await this.deps.authorize(scope.opened, 'directory')
    for (const path of scope.files) await this.deps.authorize(path, 'file')
    for (const path of scope.directories) await this.deps.authorize(path, 'directory')
  }
  start(input: WorkspaceRunStart): Promise<WorkspaceRunSnapshot> {
    let raw: WorkspaceRunStart
    try {
      raw = normalizeStart(input)
    } catch (error) {
      return Promise.reject(error)
    }
    const fingerprint = createHash('sha256').update(JSON.stringify(raw)).digest('hex')
    const key = `${raw.id}:${raw.requestId}`
    const pending = this.attempts.get(key)
    if (pending)
      return pending.fingerprint === fingerprint
        ? pending.promise
        : Promise.reject(new Error('A request ID cannot be reused for another message.'))
    const promise = Promise.resolve().then(() => this.startAccepted(raw, fingerprint))
    this.attempts.set(key, { fingerprint, promise })
    void promise.then(
      () => this.attempts.delete(key),
      () => this.attempts.delete(key),
    )
    return promise
  }
  private async startAccepted(
    raw: WorkspaceRunStart,
    fingerprint: string,
  ): Promise<WorkspaceRunSnapshot> {
    const id = raw.id
    const ledger = this.ledger()
    const previous = this.runs.get(id)
    const stored = ledger?.request(id, raw.requestId)
    if (stored || previous?.requestId === raw.requestId) {
      if ((stored?.fingerprint ?? previous?.fingerprint) !== fingerprint)
        throw new Error('A request ID cannot be reused for another message.')
      return (await this.recoverRequest(id, raw.requestId))!
    }
    if (this.closing) throw new Error('Nawa is closing.')
    if (this.isBusy(id) || ledger?.busy(id))
      throw new Error('This conversation already has a task in progress.')
    if (this.runs.get(id)?.saveError)
      throw new Error('Save the previous response before starting another task.')
    if (this.starting.size + [...this.runs.values()].filter((run) => !run.terminal).length >= 8)
      throw new Error('Too many active workspace tasks.')
    this.starting.add(id)
    let owner: Run['owner'] | undefined
    let lease: RunLease | undefined
    try {
      const scope = raw.scope
      await this.authorizeScope(scope)
      const options = raw.options
      const preparation = raw.preparation
      const captured = preparation
        ? decodeResourceSelection({
            opened: preparation.folder,
            files: preparation.paths,
            directories: [],
          })
        : scope
      if (preparation) await this.authorizeScope(captured)
      const record = await this.deps.history.get(id)
      if (record.revision !== raw.revision)
        throw new Error('The conversation changed. Reopen it before sending.')
      if (record.trashedAt || record.archivedAt)
        throw new Error('Restore this conversation before sending.')
      if (!preparation && !(options?.question ?? record.draft).trim())
        throw new Error('Enter a message.')
      if (this.closing) throw new Error('Nawa is closing.')
      lease = ledger?.begin(id, 'workspace', captured, record.modelId, {
        id: raw.requestId,
        fingerprint,
      })
      owner = this.deps.createOwner()
      const buffer = new ConversationBuffer(record, {
        save: (input) =>
          this.deps.history.save({
            ...input,
            preserveDraft: true,
            ...(raw.draftRevision !== undefined &&
            !preparation &&
            input.messages.some(
              (value) => value.role === 'user' && value.request?.id === raw.requestId,
            )
              ? { consumeDraftRevision: raw.draftRevision }
              : {}),
          }),
      })
      const approval = new ApprovalController(),
        workflow = new WorkflowController()
      const coordinator = new WorkspaceChatRunCoordinator({
        requestId: raw.requestId,
        buffer,
        approvals: approval,
        workflow,
        directoryApi: () => owner!.api,
        fileApi: () => this.deps.fileApi,
        sourceStatuses: this.deps.sourceStatuses,
        loadSettings: this.deps.loadSettings,
        transport: this.deps.transport,
        language: () => raw.language,
        pauseQueue: () => {},
        notice: (notice) => {
          run.notice = notice
          this.changed(run)
        },
        onSaved: () => this.changed(run),
      })
      const run: Run = {
        id,
        lease,
        ledgerStatus: 'running',
        token: lease?.id ?? randomUUID(),
        requestId: raw.requestId,
        fingerprint,
        updatedAt: Date.now(),
        sequence: 0,
        buffer,
        coordinator,
        approval,
        workflow,
        owner,
        notice: null,
        saveError: null,
        terminal: false,
        finalizing: false,
        unsubscribe: [],
      }
      const old = this.runs.get(id)
      if (old) this.dispose(old)
      this.runs.set(id, run)
      run.unsubscribe = [
        buffer.subscribe(() => this.changed(run)),
        coordinator.subscribe(() => this.changed(run)),
        approval.subscribe(() => {
          coordinator.setWaiting(!!approval.getSnapshot() || !!workflow.getSnapshot()?.interaction)
          this.changed(run)
        }),
        workflow.subscribe(() => {
          coordinator.setWaiting(!!approval.getSnapshot() || !!workflow.getSnapshot()?.interaction)
          this.changed(run)
        }),
      ]
      run.checkpoint = setInterval(() => {
        if (!run.finalizing && !run.terminal)
          void buffer.saveOnce().catch((error) => {
            run.saveError = message(error)
            this.changed(run)
          })
      }, 750)
      run.checkpoint.unref()
      coordinator.setMounted(true)
      void coordinator.send(scope, preparation, options, undefined, raw.reasoning).then(
        () => {
          // The coordinator may return before its model finishes; terminal events drive settlement.
          if (!coordinator.busy && coordinator.getSnapshot().phase === 'idle') void this.finish(run)
        },
        (error) => {
          run.notice = chatError(raw.language, error)
          coordinator.cancel()
          void this.finish(run)
        },
      )
      this.publish(run)
      return this.snapshot(run)
    } catch (error) {
      if (owner && this.runs.get(id)?.owner !== owner) await owner.close()
      if (lease && this.runs.get(id)?.lease !== lease) lease.finish('failed')
      throw error
    } finally {
      this.starting.delete(id)
    }
  }
  private dispose(run: Run) {
    clearInterval(run.checkpoint)
    clearTimeout(run.timer)
    run.unsubscribe.forEach((unsubscribe) => unsubscribe())
    run.coordinator.setMounted(false)
  }
  private finish(run: Run): Promise<void> {
    if (run.terminal) return Promise.resolve()
    if (run.finalization) return run.finalization
    run.finalizing = true
    clearInterval(run.checkpoint)
    this.publish(run)
    const task = Promise.resolve().then(() => this.finalize(run))
    run.finalization = task
    void task.then(() => {
      if (run.finalization === task) run.finalization = undefined
    })
    return task
  }
  private async finalize(run: Run) {
    try {
      // Cancel and drain every native operation before releasing the conversation lease.
      await run.owner.close()
      await run.coordinator.retrySave()
      const phase = run.coordinator.getSnapshot().phase
      run.lease?.finish(
        phase === 'completed' || phase === 'cancelled' || phase === 'failed' ? phase : 'incomplete',
      )
      run.saveError = null
      run.terminal = true
      this.dispose(run)
      // Bound completed snapshots; persisted history remains authoritative after eviction.
      const completed = [...this.runs.values()].filter((value) => value.terminal)
      while (completed.length > 16) this.runs.delete(completed.shift()!.id)
    } catch (error) {
      run.saveError = message(error)
    } finally {
      run.finalizing = false
      this.publish(run)
    }
  }
  private checked(id: string, token: string) {
    const run = this.runs.get(id)
    if (!run || run.token !== token) throw new Error('This task is no longer active.')
    return run
  }
  async stop(id: string, token: string) {
    const run = this.checked(id, token)
    if (run.terminal) return
    run.coordinator.cancel()
    await this.finish(run)
  }
  approve(id: string, token: string, key: number, allow: boolean, confirmation?: string) {
    const run = this.checked(id, token)
    if (run.terminal || run.approval.getSnapshot()?.key !== key || typeof allow !== 'boolean')
      throw new Error('This review is no longer pending.')
    const pending = run.approval.getSnapshot()!
    if (
      allow &&
      (pending.proposal.operation === 'delete-permanently' ||
        (pending.proposal.operation === 'delete-folder' && pending.proposal.permanent === true)) &&
      confirmation !== pending.proposal.path.replaceAll('\\', '/').split('/').pop()
    )
      throw new Error('Enter the exact filename to confirm permanent deletion.')
    run.lease?.event('approval-resolved', 'waiting', String(key))
    run.approval.decide(key, allow, confirmation)
  }
  respond(id: string, token: string, reply: DirectoryInteractionReply) {
    const run = this.checked(id, token)
    if (run.terminal || run.workflow.getSnapshot()?.interaction?.id !== reply?.id)
      throw new Error('This workflow question is no longer pending.')
    return run.workflow.decide(reply)
  }
  retrySave(id: string, token: string) {
    const run = this.checked(id, token)
    if (run.coordinator.busy) throw new Error('Stop the task before retrying its final save.')
    return this.finish(run)
  }
  async stopAll() {
    this.closing = true
    await Promise.allSettled(
      [...this.runs.values()]
        .filter((run) => !run.terminal)
        .map(async (run) => {
          run.coordinator.cancel()
          await this.finish(run)
          // Concurrent Stop/quit calls join the same native drain. A storage failure settles it
          // with saveError and keeps the durable lease; it never causes a tool replay.
        }),
    )
  }
}
