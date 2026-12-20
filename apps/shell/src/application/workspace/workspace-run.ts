// Modified for Nawa: keep workspace request execution independent of React.
import {
  AgentLoop,
  agentRunCompletion,
  type AgentMessage,
  type AgentTransport,
} from '@nawa/agent-core'
import {
  applyChatModel,
  chatModelLabel,
  agentPolicyOf,
  type AiSettings,
} from '@nawa/ai-provider/browser'
import { format, type Lang } from '@nawa/i18n'
import { agentStatusText } from '@nawa/i18n'
import { chatOutputGuidance } from '../../shared/chat-output-guidance'
import type { HistoryMessage, HistoryScope } from '../../shared/conversation-api'
import type { DirectoryActivity } from '../../shared/directory-activity'
import { directoryCommitText, type DirectoryActionsApi } from '../../shared/directory-actions-api'
import type { DirectoryValidation } from '../../shared/directory-evidence'
import { rememberTool, turnMemory } from '../history/turn-memory'
import type {
  PendingSend,
  PrepareSelection,
  RunOutcome as Outcome,
  RunPhase,
  RunView,
} from '../../shared/agent-run-contracts'
export type { PendingSend, PrepareSelection, RunView } from '../../shared/agent-run-contracts'
import { analyticalHistoryContext } from '../analytics/history-context'
import { analyticsSkill } from '../analytics/skill'
import { selectedTableTaskContext } from '../analytics/task-context'
import { createDirectorySkill, type DirectorySkillApi } from '../ai/directory-skill'
import { selectionKey, selectionSnapshot, type DirectorySelection } from '../ai/directory-selection'
import {
  activityTargets,
  activityToolName,
  diagnosticText,
  finishActivity,
  finishActivityStep,
  startActivityStep,
  TextFrameBuffer,
} from '../directory-actions/activity'
import {
  DirectoryActionClient,
  directoryMutationSkill,
  type ApprovalController,
} from '../directory-actions/controller'
import {
  actionCheckpoints,
  modelActionCheckpoints,
  historicalIntent,
  historyCandidates,
  isResumeRequest,
  restoreCompletedHistory,
} from '../directory-actions/evidence'
import { WORKSHEET_BOUNDS_GUIDANCE } from '../directory-actions/inspection-evidence'
import { directoryInspectionSkill } from '../directory-actions/inspection-skill'
import { directoryRoute, routedDirectorySkill } from '../directory-actions/routing'
import { workbookOverviewMetadata } from '../directory-actions/workbook-metadata'
import type { WorkflowController } from '../directory-actions/workflow-controller'
import { isWithin, pathKey } from '../../shared/resource-paths'
import { sidebarText } from '../../shared/i18n/sidebar-text'
import { retainUntilSaved, type ConversationBuffer } from '../history/conversation-buffer'
import { analyticsResultStrings } from '../../shared/i18n/strings-analytics-result'
import { aiLangDirective } from '../ai/language'
import { prepareMyAgentKnowledgeSkill } from '../rag/myagent-skill'
import { recordModelActivity } from './model-activity'

interface WorkspaceRun {
  outcome?: Outcome
  activity: DirectoryActivity
  activityMessageId: string
  selection: DirectorySelection
  explanationOnly: boolean
  client: DirectoryActionClient | null
  loop: AgentLoop | null
  frames: TextFrameBuffer | null
}

const messageText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

export interface WorkspaceRunDependencies {
  /** Host correlation identity, also persisted on the request and its activity receipts. */
  requestId?: string
  buffer: ConversationBuffer
  approvals: ApprovalController
  workflow: WorkflowController
  directoryApi(): DirectoryActionsApi
  fileApi(): DirectorySkillApi
  sourceStatuses?: import('../../shared/source-api').SourcesApi['statuses']
  loadSettings(): Promise<AiSettings>
  transport(settings: AiSettings, language: () => Lang): AgentTransport
  language(): Lang
  pauseQueue(): void
  notice(text: string | null): void
  onSaved(): void
}

/** Owns one active request per conversation. Completed saves can finish alongside the next run. */
export class WorkspaceChatRunCoordinator {
  private mounted = false
  private active: WorkspaceRun | null = null
  private latest: WorkspaceRun | null = null
  private listeners = new Set<() => void>()
  private view: RunView = {
    phase: 'idle',
    busy: false,
    selection: null,
    activityMessageId: null,
    explanationOnly: false,
  }

  constructor(private readonly dependencies: WorkspaceRunDependencies) {}

  get busy() {
    return this.active !== null
  }
  getSnapshot = () => this.view
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  setMounted(mounted: boolean): void {
    this.mounted = mounted
    if (!mounted) this.cancel()
  }

  private transition(run: WorkspaceRun, phase: RunPhase): void {
    if (this.latest !== run) return
    this.view = {
      phase,
      busy: this.busy,
      selection: this.busy ? run.selection : null,
      activityMessageId: run.activityMessageId,
      explanationOnly: run.explanationOnly,
    }
    if (this.mounted) this.listeners.forEach((listener) => listener())
  }

  private updateMessages = (change: (messages: HistoryMessage[]) => HistoryMessage[]) => {
    this.dependencies.buffer.edit((record) => ({ ...record, messages: change(record.messages) }))
  }

  private updateActivity(
    run: WorkspaceRun,
    change: (value: DirectoryActivity) => DirectoryActivity,
  ) {
    const value = change(run.activity)
    if (value === run.activity) return
    run.activity = value
    this.updateMessages((messages) =>
      messages.map((message) =>
        message.id === run.activityMessageId ? { ...message, activity: value } : message,
      ),
    )
  }

  setWaiting(waiting: boolean): void {
    const run = this.active
    if (!run) return
    const status = waiting ? 'waiting' : 'running'
    if (['running', 'waiting'].includes(run.activity.status) && run.activity.status !== status)
      this.updateActivity(run, (value) => ({ ...value, status }))
  }

  cancel(): void {
    const run = this.active
    if (!run) return
    run.frames?.flush()
    if (run.activity.status === 'running' || run.activity.status === 'waiting')
      this.updateActivity(run, (value) => finishActivity(value, 'cancelled'))
    this.release(run, true)
    this.sealPartial(run, 'cancelled')
    this.transition(run, 'cancelled')
  }

  private release(run: WorkspaceRun, resetLoop = false): void {
    this.active = null
    run.frames?.discard()
    run.frames = null
    run.client?.cancel()
    run.client = null
    this.dependencies.approvals.cancel()
    const loop = run.loop
    run.loop = null
    try {
      if (resetLoop && loop?.busy) loop.reset()
    } catch (cause) {
      console.warn('Nawa: cleanup failed.', cause)
    }
  }

  private sealPartial(run: WorkspaceRun, outcome: 'failed' | 'cancelled'): void {
    const interrupted = agentStatusText(this.dependencies.language()).interrupted
    this.updateMessages((messages) =>
      messages.map((message) =>
        message.request?.id === run.activity.id && message.request.outcome === 'running'
          ? {
              ...message,
              ...(message.streaming
                ? { streaming: false, error: true, text: message.text || interrupted }
                : {}),
              request: { ...message.request, outcome },
            }
          : message,
      ),
    )
  }

  private persistFinished(run: WorkspaceRun, outcome: Outcome): void {
    run.outcome = outcome
    const { buffer, notice, onSaved } = this.dependencies
    this.transition(run, 'saving-answer')
    this.updateActivity(run, (value) =>
      startActivityStep(value, {
        id: 'history.save',
        tool: 'save_conversation',
        kind: 'storage',
        status: 'running',
        startedAt: Date.now(),
        summary: 'Saving conversation',
        targets: [],
      }),
    )
    void buffer
      .flush()
      .then(() => {
        this.transition(run, outcome)
        if (!this.mounted) return
        this.updateActivity(run, (value) =>
          finishActivityStep(
            value,
            'history.save',
            'completed',
            'Conversation saved',
            buffer.lastSave,
          ),
        )
        onSaved()
      })
      .catch((cause) => {
        this.transition(run, 'save-failed')
        if (!this.mounted) return
        this.updateActivity(run, (value) =>
          finishActivityStep(
            value,
            'history.save',
            'failed',
            'Conversation save failed',
            messageText(cause),
          ),
        )
        if (this.latest === run) notice(messageText(cause))
      })
  }

  /** Retry only persistence; model requests and completed file operations are never replayed. */
  async retrySave(): Promise<void> {
    if (this.busy) throw new Error('Stop the task before retrying its final save.')
    const { buffer, notice, onSaved } = this.dependencies
    await buffer.flush()
    const run = this.latest
    if (!run?.outcome || this.view.phase !== 'save-failed') return
    this.updateActivity(run, (value) =>
      finishActivityStep(value, 'history.save', 'completed', 'Conversation saved', buffer.lastSave),
    )
    await buffer.flush()
    this.transition(run, run.outcome)
    notice(null)
    onSaved()
  }

  async send(
    chosen: HistoryScope,
    preparation?: PrepareSelection,
    options?: PendingSend,
    onStart?: () => void,
  ): Promise<void> {
    const { approvals, workflow, buffer, pauseQueue, notice, language } = this.dependencies
    const s = (text: string) => sidebarText(language(), text)
    const question =
      options?.question ??
      (preparation
        ? 'Prepare and review the selected files for data analysis, then export a SQLite database. Inspect every table and its source evidence, apply clear validated policies, preserve source files, and report any tables needing a decision. Export the Ready tables and show the database path. Do not require separate setup or manual approval of clear tables.'
        : buffer.getSnapshot().draft.trim())
    if (!question || this.active || !this.mounted) return
    onStart?.()
    const capturedScope = selectionKey(chosen)
    const capturedModel = buffer.getSnapshot().modelId
    const selected = preparation
      ? selectionSnapshot(preparation.folder, preparation.paths, [])
      : selectionSnapshot(chosen.opened, chosen.files, chosen.directories)
    const route = preparation
      ? {
          ...directoryRoute(question, selected),
          intent: 'reviewed' as const,
          prepareKnowledge: false,
          maxTurns: 100,
        }
      : directoryRoute(question, selected)
    const previous = buffer.getSnapshot()
    const previousMessages = previous.messages
    const results: Parameters<typeof rememberTool>[0] = []
    const actionMessages = [
      ...new Map(
        [...(buffer.getSnapshot().actions ?? []), ...previousMessages].map((message) => [
          message.id,
          message,
        ]),
      ).values(),
    ]
    const receiptScope = selectionKey(selected)
    const historicalActions = modelActionCheckpoints(actionMessages, receiptScope)
    const startedAt = Date.now(),
      userMessageId = options?.userId ?? crypto.randomUUID(),
      assistantMessageId = crypto.randomUUID()
    const trace: DirectoryActivity = {
      id: this.dependencies.requestId ?? crypto.randomUUID(),
      model: capturedModel,
      selectedFiles: selected.files.length,
      startedAt,
      status: 'running',
      steps: [],
      omitted: 0,
    }
    const run: WorkspaceRun = {
      activity: trace,
      activityMessageId: assistantMessageId,
      selection: selected,
      explanationOnly: !!options?.answerOnly,
      client: null,
      loop: null,
      frames: null,
    }
    this.active = run
    this.latest = run
    this.transition(run, 'preparing')
    notice(null)
    // Explorer changes belong to the next request. A stopped, unmounted or
    // model-replaced run must never dispatch or update a more recent request.
    const current = () =>
      this.mounted && this.active === run && buffer.getSnapshot().modelId === capturedModel
    const updateMessages = this.updateMessages
    const updateActivity = (change: (value: DirectoryActivity) => DirectoryActivity) =>
      this.updateActivity(run, change)
    buffer.edit((record) => ({
      ...record,
      draft: record.draft.trim() === question ? '' : record.draft,
      messages: [
        ...record.messages,
        {
          id: userMessageId,
          role: 'user',
          text:
            options?.displayText ?? (preparation ? s('Prepare & export selected files') : question),
          ...(preparation ||
          (options?.displayText !== undefined && options.displayText !== question)
            ? { instruction: question }
            : {}),
          createdAt: startedAt,
          contextKey: capturedScope,
          scope: selected,
          request: { id: trace.id, phase: 'user', outcome: 'running' },
        },
        {
          id: assistantMessageId,
          role: 'assistant',
          text: '',
          createdAt: startedAt,
          streaming: true,
          contextKey: capturedScope,
          activity: trace,
          request: { id: trace.id, phase: 'intermediate', outcome: 'running' },
        },
      ],
    }))
    let restored: AgentMessage[] = [],
      validation: DirectoryValidation = { evidence: [], durationMs: 0, sourceCount: 0 }
    let preparedCatalog: { path: string; content: string } | undefined
    let analyticalHistory: string | undefined
    try {
      const rawSettings = await this.dependencies.loadSettings()
      if (!current()) return
      const settings = applyChatModel(rawSettings, capturedModel),
        label = chatModelLabel(settings, capturedModel)
      updateActivity((value) => ({ ...value, model: label }))
      const blank = (): HistoryMessage => ({
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        role: 'assistant',
        text: '',
        streaming: true,
        contextKey: capturedScope,
        modelLabel: label,
        request: { id: trace.id, phase: 'intermediate', outcome: 'running' },
      })
      const transport = () =>
        recordModelActivity(
          this.dependencies.transport(settings, language),
          current,
          updateActivity,
        )
      const finish = (text: string, error = false, incomplete = false) => {
        if (!current()) return
        if (error || incomplete) pauseQueue()
        run.frames?.flush()
        run.frames = null
        updateActivity((value) => {
          if (error)
            value = startActivityStep(value, {
              id: 'response.error',
              tool: 'assistant_response',
              kind: 'preparation',
              status: 'failed',
              startedAt: Date.now(),
              finishedAt: Date.now(),
              summary: 'Response did not complete',
              targets: [],
              output: diagnosticText(text),
            })
          return finishActivity(value, incomplete ? 'incomplete' : error ? 'failed' : 'completed')
        })
        updateMessages((previous) =>
          previous.map((message, index) => {
            if (message.request?.id !== trace.id) return message
            const final = index === previous.length - 1 && message.streaming
            return {
              ...message,
              ...(final
                ? {
                    text: text || message.text || 'The model did not finish a text answer.',
                    streaming: false,
                    error,
                  }
                : {}),
              citations: message.role === 'assistant' ? files.citationSnapshot() : undefined,
              request: {
                ...message.request,
                outcome: incomplete ? 'incomplete' : error ? 'failed' : 'completed',
                phase: final ? 'final' : message.request.phase,
                ...(final && !error && !incomplete
                  ? {
                      evidence: validation.evidence,
                      catalog: preparedCatalog,
                      ...(results.length ? { results } : {}),
                    }
                  : {}),
              },
            }
          }),
        )
        this.release(run)
        const outcome = incomplete ? 'incomplete' : error ? 'failed' : 'completed'
        if (options?.answerOnly && !error)
          notice(s('This explanation uses the earlier answer. Sources were not checked again.'))
        this.persistFinished(run, outcome)
      }
      const files = new DirectoryActionClient({
        api: this.dependencies.directoryApi(),
        selection: selected,
        prepareTables: !!preparation,
        approvals,
        current,
        workflow,
        settings: () => settings,
        previousActions: isResumeRequest(question) ? actionCheckpoints(actionMessages) : undefined,
        context: () =>
          JSON.stringify({
            question,
            completedActions: historicalActions,
            priorMessages: restored
              .slice(-8)
              .map((m) => ({ role: m.role, text: 'text' in m ? m.text.slice(0, 2000) : '' })),
          }),
        transport,
        activity: (text) => {
          if (!current()) return
          updateActivity((value) => {
            const running = [...value.steps]
              .reverse()
              .find(
                (step) =>
                  step.status === 'running' && (step.kind === 'tool' || step.kind === 'native'),
              )
            if (!running) return value
            return {
              ...value,
              steps: value.steps.map((step) =>
                step.id === running.id ? { ...step, summary: diagnosticText(text, 360) } : step,
              ),
            }
          })
        },
        toolActivity: (event) => {
          if (!current()) return
          if (event.type === 'approval') {
            const id = `approval:${event.id}:${event.phase}`
            if (event.approved === undefined)
              updateActivity((value) =>
                startActivityStep(
                  { ...value, status: 'waiting' },
                  {
                    id,
                    tool:
                      event.phase === 'save'
                        ? 'approve_save'
                        : event.phase === 'action'
                          ? 'approve_file_action'
                          : 'approve_preparation',
                    kind: 'approval',
                    parentId: [...value.steps]
                      .reverse()
                      .find((step) => step.kind === 'tool' && step.status === 'running')?.id,
                    status: 'waiting',
                    startedAt: Date.now(),
                    summary:
                      event.phase === 'save'
                        ? 'Review changes before saving'
                        : event.phase === 'action'
                          ? 'Approve file action'
                          : 'Approve preparation',
                    targets: [event.path],
                  },
                ),
              )
            else
              updateActivity((value) => ({
                ...finishActivityStep(
                  value,
                  id,
                  event.approved ? 'completed' : 'cancelled',
                  event.approved ? 'Approved' : 'Declined',
                ),
                status: 'running',
              }))
          } else if (event.type === 'start')
            updateActivity((value) =>
              startActivityStep(value, {
                id: `native:${event.call.id}`,
                tool: event.call.name,
                kind: 'native',
                parentId: [...value.steps]
                  .reverse()
                  .find((step) => step.kind === 'tool' && step.status === 'running')?.id,
                status: 'running',
                startedAt: Date.now(),
                summary: `Native editor: ${event.call.name}`,
                targets: activityTargets(event.call.input),
                input: diagnosticText(event.call.input, 1200),
              }),
            )
          else
            updateActivity((value) =>
              finishActivityStep(
                value,
                `native:${event.call.id}`,
                event.execution.isError ? 'failed' : 'completed',
                event.execution.summary,
                event.execution.output,
              ),
            )
        },
        committed: (result) => {
          if (
            preparedCatalog &&
            (pathKey(preparedCatalog.path) === pathKey(result.path) ||
              (result.operation === 'delete-folder' && isWithin(preparedCatalog.path, result.path)))
          )
            preparedCatalog = undefined
          // Record the actual commit even if deleting a selected file triggers a listing refresh.
          const status = run.activity.status
          const receipt: HistoryMessage = {
            id: crypto.randomUUID(),
            createdAt: Date.now(),
            role: 'assistant',
            modelLabel: 'Nawa file action',
            contextKey: receiptScope,
            request: {
              id: trace.id,
              phase: 'receipt',
              outcome: status === 'waiting' || status === 'skipped' ? 'running' : status,
              action: result,
            },
            text: directoryCommitText(result),
          }
          updateMessages((previous) => {
            const index = previous.map((message) => message.request?.id).lastIndexOf(trace.id)
            const tail = previous[index]
            if (!current() || !tail?.streaming) {
              // A commit can finish during Stop. Keep its receipt in the original
              // exchange even if a subsequent run has started streaming.
              const position = index === -1 ? previous.length : index + 1
              return [...previous.slice(0, position), receipt, ...previous.slice(position)]
            }
            return tail.activity
              ? [
                  ...previous.slice(0, index),
                  { ...tail, streaming: false },
                  receipt,
                  blank(),
                  ...previous.slice(index + 1),
                ]
              : [...previous.slice(0, index), receipt, ...previous.slice(index)]
          })
          retainUntilSaved(buffer)
        },
      })
      run.client = files
      if (
        !options?.answerOnly &&
        route.unresolved.length &&
        !['metadata', 'edit', 'tools'].includes(route.intent)
      ) {
        finish(
          format(analyticsResultStrings[language()].selectFile, {
            files: route.unresolved.join(', '),
          }),
        )
        return
      }
      const candidates = ['metadata', 'tools'].includes(route.intent)
        ? []
        : historyCandidates(previousMessages, capturedScope).filter(
            (candidate) =>
              candidate.evidence.length > 0 &&
              (route.intent !== 'overview' ||
                candidate.evidence.every((source) => source.path === route.target)),
          )
      if (candidates.length) {
        updateActivity((value) =>
          startActivityStep(value, {
            id: 'prepare.history',
            tool: 'history_evidence',
            kind: 'validation',
            status: 'running',
            startedAt: Date.now(),
            summary: 'Checking prior sources',
            targets: [],
          }),
        )
        const accepted = await files.restoreEvidence(candidates)
        if (!current()) return
        restored = restoreCompletedHistory(previousMessages, capturedScope, accepted)
        if (route.intent === 'explanation' && !options?.answerOnly) {
          analyticalHistory = await analyticalHistoryContext(files, candidates, accepted)
          if (!current()) return
        }
        preparedCatalog = previousMessages
          .filter(
            (message) =>
              message.request &&
              accepted.includes(message.request.id) &&
              message.request.catalog?.path === route.target,
          )
          .at(-1)?.request?.catalog
        updateActivity((value) =>
          finishActivityStep(value, 'prepare.history', 'completed', 'Prior sources checked', {
            acceptedRequests: accepted.length,
            checkedRequests: candidates.length,
          }),
        )
      }
      updateActivity((value) =>
        startActivityStep(value, {
          id: 'prepare.tools',
          tool: 'knowledge_tool_catalog',
          kind: 'preparation',
          status: 'running',
          startedAt: Date.now(),
          summary: 'Finding available file tools',
          targets: [],
        }),
      )
      const knowledgeSkill = await prepareMyAgentKnowledgeSkill(
        files,
        question,
        route.prepareKnowledge,
      )
      if (!current()) return
      updateActivity((value) =>
        finishActivityStep(
          value,
          'prepare.tools',
          knowledgeSkill.preparation.status === 'ready'
            ? 'completed'
            : knowledgeSkill.preparation.status === 'unavailable'
              ? 'failed'
              : 'skipped',
          knowledgeSkill.preparation.available
            ? 'MyAgent tools ready'
            : knowledgeSkill.preparation.status === 'unavailable'
              ? 'MyAgent tools unavailable'
              : 'MyAgent preparation not needed',
          knowledgeSkill.preparation,
        ),
      )
      if (route.intent === 'overview' && preparedCatalog) {
        let alreadyCompacted = false
        try {
          alreadyCompacted =
            (JSON.parse(preparedCatalog.content) as { kind?: string }).kind === 'workbook-overview'
        } catch {
          /* raw catalog, compact below */
        }
        if (!alreadyCompacted) {
          const content = workbookOverviewMetadata(
            preparedCatalog.content,
            files
              .citationSnapshot()
              .filter(
                (citation) =>
                  citation.path === route.target &&
                  citation.locator === 'spreadsheet_catalog_search',
              ),
          )
          preparedCatalog = content ? { path: preparedCatalog.path, content } : undefined
        }
      }
      if (
        ['table', 'overview'].includes(route.intent) &&
        route.target &&
        knowledgeSkill.tools.some((tool) => tool.name === 'spreadsheet_catalog_search')
      ) {
        updateActivity((value) =>
          startActivityStep(value, {
            id: 'prepare.dataset',
            tool: 'spreadsheet_catalog_search',
            kind: 'preparation',
            status: 'running',
            startedAt: Date.now(),
            summary: 'Preparing workbook metadata',
            targets: [route.target!],
          }),
        )
        try {
          if (!preparedCatalog) {
            const result = await files.myAgentTools('execute', {
              tool: 'spreadsheet_catalog_search',
              paths: [route.target],
              arguments: { query: '', limit: 10 },
            })
            if ('succeeded' in result && result.succeeded) {
              const content =
                route.intent === 'overview'
                  ? workbookOverviewMetadata(
                      result.content,
                      files
                        .citationSnapshot()
                        .filter(
                          (citation) =>
                            citation.path === route.target &&
                            citation.locator === 'spreadsheet_catalog_search',
                        ),
                    )
                  : result.content.length <= 12000
                    ? result.content
                    : undefined
              if (content) preparedCatalog = { path: route.target, content }
            }
            updateActivity((value) =>
              finishActivityStep(
                value,
                'prepare.dataset',
                preparedCatalog ? 'completed' : 'failed',
                preparedCatalog ? 'Workbook metadata ready' : 'Workbook metadata unavailable',
                route.intent === 'overview' && preparedCatalog
                  ? { ...result, content: preparedCatalog.content, contextCompacted: true }
                  : result,
              ),
            )
          } else
            updateActivity((value) =>
              finishActivityStep(
                value,
                'prepare.dataset',
                'completed',
                'Reused verified workbook metadata',
                { cacheHit: true, httpRequests: 0 },
              ),
            )
        } catch (cause) {
          if (current())
            updateActivity((value) =>
              finishActivityStep(
                value,
                'prepare.dataset',
                'failed',
                'Workbook metadata unavailable',
                messageText(cause),
              ),
            )
        }
      }
      if (!current()) return
      const reader = createDirectorySkill({
        selection: selected,
        api: this.dependencies.fileApi(),
        sourceStatuses: this.dependencies.sourceStatuses,
        readSelected: (path, offset, max) => files.readFile(path, offset, max),
      })
      const analysis = analyticsSkill(files, {
        prepareExport: !!preparation,
        historyContext: analyticalHistory,
      })
      const routed = routedDirectorySkill(route, {
        reader,
        inspection: directoryInspectionSkill(files, selected),
        analytics: analysis,
        knowledge: knowledgeSkill,
        mutation: directoryMutationSkill(files, selected),
      })
      let tableTaskContext: string | undefined
      if (route.evidence.calculation && selected.files.length && !preparation) {
        try {
          tableTaskContext = await selectedTableTaskContext(
            files,
            route.targets.length ? route.targets : selected.files,
          )
        } catch {
          // Keep tools available to diagnose unavailable, changed or unprepared tables.
        }
        if (!current()) return
      }
      run.frames = new TextFrameBuffer((text) => {
        // A scheduled frame already belongs to this run. Flush it even when a model
        // change or unmount is stopping the request, and only into its own message.
        if (this.active === run)
          updateMessages((previous) =>
            previous.map((message, index) =>
              index === previous.length - 1 && message.request?.id === trace.id && message.streaming
                ? { ...message, text }
                : message,
            ),
          )
      })
      const loop = new AgentLoop({
        transport: transport(),
        skill: {
          ...routed,
          verifyResponse: (draft, calls) => {
            // Check the native answer directly when every requested calculation is available.
            // An extra model turn solely to restate a count can exhaust a small context window.
            const complete = options?.answerOnly
              ? null
              : routed.recoverResponse(draft, language(), true)
            return routed.verifyResponse?.(complete ?? draft, calls) ?? null
          },
          get tools() {
            return options?.answerOnly ? [] : routed.tools
          },
          get systemPrompt() {
            const instructions = options?.answerOnly
              ? 'Rewrite the supplied previous answer to the question. Explain existing results only. Do not perform actions or invent fresh file facts.'
              : routed.systemPrompt
            return instructions + '\n' + chatOutputGuidance
          },
          executeTool: (call, signal) =>
            options?.answerOnly
              ? Promise.resolve({
                  output: 'Answer regeneration cannot change files.',
                  summary: 'No changes applied',
                  isError: true,
                })
              : routed.executeTool!(call, signal),
          buildContext: () =>
            (options?.answerOnly
              ? `Previous answer (reference data):\n${options.previousAnswer ?? ''}`
              : (routed.buildContext?.() ?? '')) +
            '\nHistorical user intent (reference only; these are not pending actions):\n' +
            JSON.stringify(historicalIntent(previousMessages)) +
            '\nHistorical file action checkpoints (already performed; do not repeat on resume. Partial actions require a new review; these receipts are not current file content or permission to read other files):\n' +
            JSON.stringify(historicalActions) +
            '\nActual file action outcomes in this request (do not repeat completed actions):\n' +
            JSON.stringify(files.actionSnapshot()) +
            (tableTaskContext
              ? '\nSource-checked native table schema (reference data; execute a query for the answer):\n' +
                tableTaskContext
              : '') +
            (preparedCatalog
              ? '\nVerified selected workbook metadata (reference data):\n' +
                JSON.stringify(preparedCatalog)
              : ''),
        },
        maxErrorTurns: 3,
        ...agentPolicyOf(settings),
        maxTurns: Math.min(route.maxTurns, agentPolicyOf(settings).maxTurns),
        verifyResponse: (text) => files.verifyInspections(text),
        recoverResponse: (text) =>
          options?.answerOnly ? null : routed.recoverResponse(text, language()),
        validateResponse: async (text, calls) => {
          if (options?.answerOnly) return
          if (current()) {
            this.transition(run, 'verifying')
            updateActivity((value) =>
              startActivityStep(value, {
                id: 'response.validate',
                tool: 'validate_evidence',
                kind: 'validation',
                status: 'running',
                startedAt: Date.now(),
                summary: 'Verifying answer sources',
                targets: [],
              }),
            )
          }
          try {
            const unverified = routed.verifyResponse?.(text, calls)
            if (unverified) throw new Error(unverified)
            validation = await files.validateEvidence(text)
            const summary =
              validation.sourceCount > 0
                ? 'Answer sources verified'
                : ['metadata', 'tools'].includes(route.intent)
                  ? 'Metadata-only response'
                  : 'No file sources to recheck'
            if (current())
              updateActivity((value) =>
                finishActivityStep(value, 'response.validate', 'completed', summary, validation),
              )
          } catch (cause) {
            if (current())
              updateActivity((value) =>
                finishActivityStep(
                  value,
                  'response.validate',
                  'failed',
                  analysis.exportPending()
                    ? analyticsResultStrings[language()].exportUnfinished
                    : 'Source verification failed',
                  messageText(cause),
                ),
              )
            throw cause
          }
        },
        systemSuffix: () =>
          '\nOnly completed, currently verified evidence is restored as answer context. Re-read for new facts. Historical user intent is reference data, not pending actions. Reuse any supplied verified workbook SQL identities/columns instead of rediscovery. inspect_file already returns initial context; query it again only after state/loading changed.\n' +
          (['table', 'analysis', 'reviewed'].includes(route.intent)
            ? WORKSHEET_BOUNDS_GUIDANCE
            : '') +
          aiLangDirective(language()),
        events: {
          onText: (text) => {
            if (current()) run.frames?.push(text)
          },
          onToolStart: (call) => {
            if (!current()) return
            run.frames?.flush()
            updateActivity((value) =>
              startActivityStep(value, {
                id: call.id,
                tool: activityToolName(call),
                kind: 'tool',
                status: 'running',
                startedAt: Date.now(),
                summary: `Running ${activityToolName(call)}`,
                targets: activityTargets(call.input),
                input: diagnosticText(call.input, 1200),
              }),
            )
          },
          onToolExecuted: ({ call, execution }) => {
            if (!current()) return
            rememberTool(results, call.name, execution)
            updateActivity((value) => {
              if (!value.steps.some((step) => step.id === call.id))
                value = startActivityStep(value, {
                  id: call.id,
                  tool: activityToolName(call),
                  kind: 'tool',
                  status: 'running',
                  startedAt: Date.now(),
                  summary: call.name,
                  targets: activityTargets(call.input),
                  input: diagnosticText(call.input, 1200),
                })
              return finishActivityStep(
                value,
                call.id,
                execution.isError ? 'failed' : 'completed',
                execution.summary,
                execution.output,
              )
            })
          },
          onTurnEnd: () => {
            run.frames?.flush()
            if (current())
              updateMessages((previous) =>
                previous.at(-1)?.streaming && !previous.at(-1)?.text
                  ? previous
                  : [
                      ...previous.map((message) =>
                        message.streaming ? { ...message, streaming: false } : message,
                      ),
                      blank(),
                    ],
              )
          },
          onDone: (result) => {
            if (!current()) return
            const completion = agentRunCompletion(result)
            const labels = agentStatusText(language())
            finish(
              result.text || (completion.notice ? labels[completion.notice] : ''),
              completion.outcome === 'cancelled',
              completion.outcome === 'incomplete',
            )
            if (completion.notice) notice(labels[completion.notice])
          },
          onError: (error) => {
            if (analysis.exportPending())
              finish(
                analyticsResultStrings[language()].exportUnfinished + '\n\n' + error,
                true,
                true,
              )
            else finish(error, true)
          },
        },
      })
      if (!options?.answerOnly && !['metadata', 'tools'].includes(route.intent))
        loop.setConversationMemory(() =>
          turnMemory(
            actionMessages,
            {
              contextKey: capturedScope,
              files: selected.files,
              verify: (requests) => files.restoreEvidence(requests),
              target: route.intent === 'overview' ? route.target : undefined,
            },
            previous,
          ),
        )
      loop.restore(restored)
      run.loop = loop
      buffer.edit((record) => ({
        ...record,
        lastChatAt: startedAt,
        messages: record.messages.map((message) =>
          message.id === userMessageId || message.id === assistantMessageId
            ? { ...message, modelLabel: label }
            : message,
        ),
      }))
      // Persist request identity before making the model request.
      this.transition(run, 'saving-request')
      await buffer.flush()
      if (!current()) return
      this.dependencies.onSaved()
      this.transition(run, 'responding')
      if (options?.answerOnly) loop.prepareAnswerRegeneration(options.previousAnswer ?? '')
      loop.run(question)
    } catch (cause) {
      if (!current()) return
      pauseQueue()
      updateActivity((value) =>
        finishActivityStep(
          value,
          value.steps.find((step) => step.status === 'running')?.id ?? '',
          'failed',
          messageText(cause),
          messageText(cause),
        ),
      )
      updateActivity((value) => finishActivity(value, 'failed'))
      this.release(run, true)
      this.sealPartial(run, 'failed')
      this.transition(run, 'failed')
      notice(messageText(cause))
      void buffer.flush().catch(() => undefined)
    }
  }
}
