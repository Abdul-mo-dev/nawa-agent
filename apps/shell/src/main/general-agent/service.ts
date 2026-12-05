import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import type {
  AgentApproval,
  AgentChat,
  AgentChatSummary,
  AgentEntryActivity,
} from '../../shared/general-agent-api'
import type { runPiTurn } from './pi'
import { GeneralAgentStore, MAX_VIEW } from './store'

type RunTurn = typeof runPiTurn
type Turn = Parameters<RunTurn>[0]

interface ToolReceipt {
  id: string
  decision?: AgentEntryActivity['decision']
  ended?: boolean
  lastOutput?: string
}
type Review = AgentApproval & { resolve: (allow: boolean) => void; receipt: ToolReceipt }
interface ActiveRun {
  controller: AbortController
  done?: Promise<void>
  reviews: Map<string, Review>
  /** Retain display errors if the database becomes unwritable. */
  fault?: string
}

const MAX_ENTRY = 256_000
function bounded(text: string) {
  return text.length <= MAX_ENTRY ? text : text.slice(0, MAX_ENTRY) + '\n[Display truncated]'
}

function reviewText(args: Record<string, unknown>) {
  // Keep Arabic and other ordinary text readable, while showing invisible direction controls literally.
  return JSON.stringify(args, null, 2).replace(
    /[\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g,
    (char) => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'),
  )
}

export class GeneralAgentService {
  private readonly active = new Map<string, ActiveRun>()
  private readonly failures = new Map<string, string>()

  constructor(
    readonly store: GeneralAgentStore,
    private readonly runTurn: RunTurn,
    private readonly resolveModel: (profileId: string, chatId: string) => Turn['model'],
    private readonly notify: (id: string) => void,
  ) {}

  list(): AgentChatSummary[] {
    return this.store.list().map((chat) => {
      const run = this.active.get(chat.id)
      return run ? { ...chat, runState: run.reviews.size ? 'waiting' : 'running' } : chat
    })
  }

  create() {
    const id = this.store.create()
    this.notify(id)
    return this.get(id)
  }

  get(id: string): AgentChat {
    const run = this.active.get(id)
    const summary = this.store.summary(id)
    const approvals = Array.from(run?.reviews.values() ?? [], ({ id, tool, details }) => ({
      id,
      tool,
      details,
    }))
    // Pending decisions always contain the complete reviewed arguments.
    const envelope = { ...summary, running: !!run, approvals }
    const fault = this.failures.get(id) ?? run?.fault
    const errorEntry = fault
      ? { id: 'storage-error', role: 'status' as const, text: bounded(fault) }
      : undefined
    const budget =
      MAX_VIEW -
      JSON.stringify(envelope).length -
      (errorEntry ? JSON.stringify(errorEntry).length + 1 : 0)
    const page = this.store.history(id, undefined, budget)
    if (errorEntry) page.entries.push(errorEntry)
    return { ...envelope, ...page }
  }

  setFolder(id: string, directory: string) {
    this.requireIdle(id)
    if (!statSync(directory).isDirectory()) throw new Error('Choose an existing directory.')
    this.store.setFolder(id, directory)
    this.notify(id)
  }

  send(id: string, prompt: unknown, profile: unknown) {
    const chat = this.requireIdle(id)
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 128_000)
      throw new Error('Enter a task of up to 128,000 characters.')
    const modelId = profile === undefined ? chat.modelId : profile
    if (typeof modelId !== 'string' || modelId.length > 120)
      throw new Error('Invalid model profile.')
    const model = this.resolveModel(modelId, chat.id)
    if (!statSync(chat.cwd, { throwIfNoEntry: false })?.isDirectory())
      throw new Error('The working folder is unavailable. Choose another folder for this chat.')
    const run: ActiveRun = { controller: new AbortController(), reviews: new Map() }
    this.store.start(id, prompt, modelId)
    this.failures.delete(id)
    this.active.set(id, run)
    this.notify(id)
    run.done = this.execute({ id, cwd: chat.cwd, prompt, model }, run)
  }

  requireIdle(id: string) {
    const summary = this.store.summary(id)
    if (this.active.has(id)) throw new Error('Wait for this turn to finish or stop it first.')
    return summary
  }

  private async execute(
    { id, cwd, prompt, model }: { id: string; cwd: string; prompt: string; model: Turn['model'] },
    run: ActiveRun,
  ) {
    const signal = run.controller.signal
    let assistantId = '',
      assistantText = '',
      timer: ReturnType<typeof setTimeout> | undefined
    const tools = new Map<string, ToolReceipt>()
    const toolReceipt = (callId: string, name: string, startsCall: boolean) => {
      const existing = tools.get(callId)
      // Some providers reuse a call ID in a later model response. Pi runs these calls sequentially.
      if (existing && !(startsCall && existing.ended)) return existing
      const receipt: ToolReceipt = {
        id: this.store.append(id, 'tool', '', name, { status: 'running', startedAt: Date.now() }),
      }
      tools.set(callId, receipt)
      return receipt
    }
    const flush = () => {
      clearTimeout(timer)
      timer = undefined
      if (!assistantText) return
      if (assistantId) this.store.setText(assistantId, assistantText)
      else assistantId = this.store.append(id, 'assistant', assistantText)
    }
    const endSegment = () => {
      flush()
      assistantId = assistantText = ''
    }
    const storageFailed = (error: unknown) => this.storageFailed(id, run, error)
    let outcome: string | undefined
    try {
      await this.runTurn({
        cwd,
        prompt,
        model,
        signal,
        sessionDir: join(this.store.directory, 'sessions', id),
        onText: (delta) => {
          if (signal.aborted || !delta) return
          assistantText = bounded(assistantText + delta)
          // Batch token writes and renderer invalidations; persist each segment before a tool starts.
          timer ??= setTimeout(() => {
            try {
              flush()
            } catch (error) {
              storageFailed(error)
            }
            this.notify(id)
          }, 150)
        },
        onTool: (event) => {
          // End events during cancellation may still carry a real tool result.
          try {
            endSegment()
            const receipt = toolReceipt(event.id, event.name, event.phase === 'start')
            if (receipt.ended) return
            const ended = event.phase === 'end'
            const blocked = receipt.decision === 'denied' || receipt.decision === 'cancelled'
            // The worker observes the terminal event before sending it to main: a real success
            // may arrive after Stop. A denied invocation never ran, irrespective of Pi's end event.
            const status =
              blocked || event.cancelled ? 'cancelled' : event.isError ? 'failed' : 'completed'
            let output = event.text && bounded((event.isError ? 'Error: ' : '') + event.text)
            if (
              ended &&
              event.cancelled &&
              receipt.lastOutput &&
              !output.includes(receipt.lastOutput)
            )
              output = bounded(output ? receipt.lastOutput + '\n' + output : receipt.lastOutput)
            if (!blocked)
              this.store.updateTool(
                receipt.id,
                ended ? { status, finishedAt: Date.now() } : {},
                output ? { output } : {},
              )
            if (ended) {
              receipt.ended = true
              receipt.lastOutput = undefined
            } else if (output) {
              receipt.lastOutput = output
            }
            this.notify(id)
          } catch (error) {
            storageFailed(error)
          }
        },
        approve: (request) => {
          if (signal.aborted) return Promise.resolve(false)
          try {
            endSegment()
            const receipt = toolReceipt(request.id, request.name, true)
            const details = reviewText(request.input)
            if (details.length > MAX_ENTRY) {
              this.store.updateTool(receipt.id, {
                status: 'cancelled',
                decision: 'denied',
                finishedAt: Date.now(),
              })
              receipt.decision = 'denied'
              this.store.append(
                id,
                'status',
                'Denied: the proposed tool input is too large to review.',
                request.name,
              )
              this.notify(id)
              return Promise.resolve(false)
            }
            const approvalId = randomUUID()
            const target =
              request.input.path ??
              request.input.directory ??
              request.input.url ??
              request.input.server
            const targets =
              typeof target === 'string' && target ? [target.slice(0, 320)] : undefined
            this.store.updateTool(receipt.id, { status: 'waiting', targets }, { input: details })
            return new Promise<boolean>((resolve) => {
              run.reviews.set(approvalId, {
                id: approvalId,
                tool: request.name,
                details,
                receipt,
                resolve,
              })
              this.notify(id)
            })
          } catch (error) {
            storageFailed(error)
            return Promise.resolve(false)
          }
        },
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      outcome = model.apiKey ? message.split(model.apiKey).join('[redacted]') : message
      outcome = 'Pi: ' + bounded(outcome)
    } finally {
      this.cancelReviews(run)
      try {
        flush()
        this.store.finish(
          id,
          signal.aborted ? 'Turn stopped.' : outcome,
          signal.aborted ? 'cancelled' : outcome ? 'failed' : 'completed',
        )
      } catch (error) {
        storageFailed(error)
      }
      this.active.delete(id)
      this.notify(id)
    }
  }

  private storageFailed(id: string, run: ActiveRun, error: unknown) {
    run.fault = `Unable to save general chat: ${error instanceof Error ? error.message : String(error)}`
    this.failures.set(id, run.fault)
    this.stop(id)
  }

  decide(id: string, approvalId: unknown, allow: unknown) {
    const run = this.active.get(id)
    const approval = typeof approvalId === 'string' && run?.reviews.get(approvalId)
    if (!run || !approval || typeof allow !== 'boolean' || run.controller.signal.aborted)
      throw new Error('This approval is no longer pending.')
    // Record the user's decision before releasing a side effect.
    try {
      const decision = allow ? 'approved' : 'denied'
      this.store.updateTool(
        approval.receipt.id,
        allow
          ? { status: 'running', decision }
          : { status: 'cancelled', decision, finishedAt: Date.now() },
      )
      approval.receipt.decision = decision
    } catch (error) {
      this.storageFailed(id, run, error)
      throw error
    }
    run.reviews.delete(approval.id)
    approval.resolve(allow)
    this.notify(id)
  }

  private cancelReviews(run: ActiveRun) {
    for (const approval of run.reviews.values()) {
      try {
        this.store.updateTool(approval.receipt.id, {
          status: 'cancelled',
          decision: 'cancelled',
          finishedAt: Date.now(),
        })
        approval.receipt.decision = 'cancelled'
      } catch (error) {
        run.fault = `Unable to save cancellation: ${String(error)}`
      }
      approval.resolve(false)
    }
    run.reviews.clear()
  }

  stop(id: string) {
    const run = this.active.get(id)
    if (run) {
      run.controller.abort()
      this.cancelReviews(run)
      this.notify(id)
    }
  }

  stopAll() {
    if (!this.active.size) return
    const pending = Array.from(this.active.values(), (run) => run.done)
    for (const id of this.active.keys()) this.stop(id)
    return Promise.allSettled(pending)
  }
}
