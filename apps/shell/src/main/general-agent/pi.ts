import { initialTools } from './tool-selection'
import type { AgentInference } from '../../shared/general-agent-api'
import type { FileEntry } from '@earendil-works/pi-coding-agent'
import { AnswerText, visibleAnswer } from '@nawa/agent-core'
import { computerInstructions } from '../../shared/computer-specialist'
import type { createTaskBudget } from './task-budget'
import { Worker } from 'node:worker_threads'
import type { ResourceSelection } from '../../shared/resource-selection'
import { chatOutputGuidance } from '../../shared/chat-output-guidance'
import type { AgentRuntimeContext } from '../../shared/general-agent-context'
import type { AgentModelRetry } from '../../shared/general-agent-outcome'
import type { AgentMcpServer } from './mcp-config'
import { computerSkillForRequest } from './computer-skills'
import workerPath from './pi-worker.mjs?asset'

export interface PiModel {
  id: string
  name?: string
  api: 'openai-completions' | 'openai-responses' | 'anthropic-messages' | 'google-generative-ai'
  baseUrl: string
  headers?: Record<string, string>
  apiKey?: string
  contextWindow?: number
  maxTokens?: number
  /** Host-owned ceiling on model requests in one accepted turn. */
  requestLimit?: number
  outputBudget?: number
  maxTokensField?: 'max_tokens' | 'max_completion_tokens'
  vision?: boolean
  local?: boolean
  reasoning?: import('@nawa/ai-provider').AiReasoningResolution
}

export interface PiApproval {
  id: string
  name: string
  input: Record<string, unknown>
}

export interface PiToolEvent {
  id: string
  name: string
  phase: 'start' | 'end'
  text: string
  isError?: boolean
  cancelled?: boolean
}

export interface PiModelEvent {
  inference?: AgentInference
  id: string
  phase: 'start' | 'end'
  at?: number
  status?: 'completed' | 'failed' | 'cancelled' | 'incomplete'
  error?: string
  /** Worker request IDs, translated into durable receipt IDs by the service. */
  retry?: AgentModelRetry
}

interface HostResult {
  text: string
  /** Main-process receipt only. Never forward the expanded payload to Pi. */
  savedText?: string
  images?: { type: 'image'; mimeType: string; data: string }[]
}

export interface PiTurn {
  taskBudget?: ReturnType<typeof createTaskBudget>
  /** Pi's active context only. Permissions and tool registration are always fresh. */
  sessionEntries?: FileEntry[]
  onSession?: (entries: FileEntry[]) => void
  userText?: string
  requestRepair?: (signal: AbortSignal) => Promise<string | undefined>
  /** Bootstrap for older conversations and incompatible session settings. */
  conversation?: readonly {
    question: string
    answer: string
    startedAt: number
    finishedAt: number
  }[]
  /** Optional fixture observer, never persisted or used to approve calls. */
  onProposals?: (proposals: string[]) => void
  prompt: string
  cwd: string
  sessionDir: string
  model: PiModel
  signal: AbortSignal
  approve: (request: PiApproval, signal?: AbortSignal, scope?: 'computer') => Promise<boolean>
  onText: (delta: string) => void
  onTool: (event: PiToolEvent) => void
  onModel?: (event: PiModelEvent) => void
  onUsage?: (tokens: number) => void
  resources?: ResourceSelection
  context?: AgentRuntimeContext
  /** Captured in main; MCP credentials are not transferred to the model worker. */
  mcpServers?: AgentMcpServer[]
  /** A delegated specialist has only its explicitly supplied host tools. */
  specialist?: 'research' | 'coding' | 'analysis' | 'documents' | 'computer'
  /** Main-only credentials for an explicitly selected specialist model. */
  computerModel?: PiModel
  hostTools?: {
    definitions: { name: string; description: string; parameters: object }[]
    execute: (request: PiApproval, signal: AbortSignal) => Promise<string | HostResult>
  }
}

type WorkerEvent =
  | { kind: 'verify' }
  | { kind: 'proposals'; proposals: string[] }
  | { kind: 'usage'; tokens: number }
  | { kind: 'approve'; request: PiApproval }
  | { kind: 'invoke'; id: string; name: string }
  | { kind: 'text'; delta: string }
  | { kind: 'tool'; event: PiToolEvent }
  | { kind: 'model'; event: PiModelEvent }
  | { kind: 'error'; message: string }
  | { kind: 'done'; entries?: FileEntry[] }

// Only link URLs returned by approved public web tools. Label fallback
// links as results, since a search snippet may not support every claim.
function collectWebResults(results: Set<string>, name: string, text: string) {
  if (name !== 'web_search' && name !== 'web_fetch') return
  try {
    const value = JSON.parse(text)
    const pages = name === 'web_fetch' ? [value] : value?.results
    if (!Array.isArray(pages)) return
    for (const page of pages) {
      if (results.size >= 5) break
      if (typeof page?.url !== 'string' || page.url.length > 4096 || !URL.canParse(page.url))
        continue
      const url = new URL(page.url)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue
      results.add(url.href)
    }
  } catch {
    // A plain-text or partial result has no trustworthy link metadata.
  }
}

/** The desktop main process owns the approval decision. Only this worker receives model credentials. */
export async function runPiTurn({
  signal,
  approve,
  onText,
  onTool,
  onModel,
  onUsage,
  onProposals,
  onSession,
  requestRepair,
  hostTools,
  resources: _resources,
  mcpServers,
  computerModel: _computerModel,
  ...workerData
}: PiTurn): Promise<void> {
  signal.throwIfAborted()
  const definitions = hostTools?.definitions ?? []
  // OAuth client setup belongs to main. Workers (and their approved child
  // commands) otherwise inherit process.env, even without credential workerData.
  const workerEnvironment = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => name.toUpperCase() !== 'NAWA_GOOGLE_CLIENT_SECRET',
    ),
  )
  const worker = new Worker(workerPath, {
    workerData: {
      ...workerData,
      preferredTools:
        workerData.userText === undefined
          ? undefined
          : initialTools(workerData.userText, workerData.context, _resources),
      spawnedAt: Date.now(),
      hasResources: !!(_resources?.files.length || _resources?.directories.length),
      verifyBeforeFinish: !!requestRepair,
      captureSession: !!onSession && !workerData.specialist,
      computerInstructions: workerData.specialist === 'computer' ? computerInstructions : undefined,
      observeProposals: !!onProposals,
      chatOutputGuidance,
      hostTools: definitions,
    },
    env: workerEnvironment,
  })
  const approved = new Map<string, PiApproval>()
  const hostInvocations = new Map<string, { name: string; completed: boolean }>()
  const pendingHostCalls = new Set<Promise<void>>()
  const lifetime = new AbortController()
  const hostSignal = AbortSignal.any([signal, lifetime.signal])
  let deadline: NodeJS.Timeout | undefined
  let callbackFailure: Error | undefined
  let accepting = true
  // Pi retains its own provider context. Only pass answer text to the host.
  const results = new Set<string>()
  let response = ''
  const emit = (text: string) => {
    if (results.size) response += text
    onText(text)
  }
  let answer = new AnswerText()
  const finishAnswer = (final = false) => {
    const tail = answer.finish()
    answer = new AnswerText()
    if (tail) emit(tail)
    if (
      final &&
      response.trim() &&
      !/^\s*(?:[[{]|```|~~~|<)/.test(response) &&
      ![...results].some((url) => response.includes(url))
    ) {
      const links = [...results].map((url) => {
        const target = url.replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))
        return `[${new URL(url).hostname}](${target})`
      })
      if (links.length) onText('\n\nWeb results · ' + links.join(' · '))
    }
    response = ''
  }
  const cancel = () => {
    accepting = false
    if (deadline) return
    lifetime.abort()
    try {
      worker.postMessage({ kind: 'abort' })
    } catch {
      /* An exited worker still has host calls to drain. */
    }
    // Give Pi time to kill its shell process tree and finish reporting task events.
    deadline = setTimeout(() => void worker.terminate(), 10_000)
    deadline.unref()
  }
  const callbackFailed = (error: unknown) => {
    callbackFailure ??= error instanceof Error ? error : new Error(String(error))
    cancel()
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    await new Promise<void>((resolve, reject) => {
      worker.once('error', (error) => {
        accepting = false
        reject(error)
      })
      worker.once('exit', (code) => {
        accepting = false
        reject(callbackFailure ?? new Error(`Pi worker exited before completion (code ${code}).`))
      })
      worker.on('message', (message: WorkerEvent) => {
        try {
          switch (message.kind) {
            case 'verify': {
              if (!accepting || hostSignal.aborted || !requestRepair) break
              const verify = requestRepair
              requestRepair = undefined
              const work = verify(hostSignal)
                .then((prompt) => {
                  if (accepting && !hostSignal.aborted)
                    worker.postMessage({ kind: 'verification', prompt })
                })
                .catch(callbackFailed)
              pendingHostCalls.add(work)
              void work.finally(() => pendingHostCalls.delete(work))
              break
            }
            case 'proposals':
              onProposals?.(message.proposals)
              break
            case 'usage':
              onUsage?.(message.tokens)
              break
            case 'approve': {
              const answer = (allowed: boolean) => {
                if (!accepting) return
                const accepted =
                  allowed === true && accepting && !hostSignal.aborted && !callbackFailure
                if (accepted && definitions.some((tool) => tool.name === message.request.name)) {
                  // Providers may reuse IDs in a later, sequential model response.
                  hostInvocations.delete(message.request.id)
                  approved.set(message.request.id, message.request)
                }
                worker.postMessage({
                  kind: 'decision',
                  id: message.request.id,
                  allowed: accepted,
                })
              }
              if (signal.aborted || callbackFailure) answer(false)
              else
                void Promise.resolve()
                  .then(() => approve(message.request))
                  .then(answer, () => answer(false))
                  .catch(callbackFailed)
              break
            }
            case 'invoke': {
              // Run the exact arguments that were shown for this call. The worker
              // supplies only its ID and name and cannot replace them after approval.
              const request = approved.get(message.id)
              approved.delete(message.id)
              const reply = (ok: boolean, result: string | HostResult) => {
                if (accepting && !hostSignal.aborted)
                  worker.postMessage({
                    kind: 'result',
                    id: message.id,
                    ok,
                    computerSkill:
                      ok && request ? computerSkillForRequest(mcpServers, request) : undefined,
                    ...(typeof result === 'string'
                      ? { text: result }
                      : { text: result.text, images: result.images }),
                  })
              }
              if (!hostTools || !request || request.name !== message.name || callbackFailure)
                reply(false, 'No matching approved tool call.')
              else if (accepting && !hostSignal.aborted) {
                const invocation = { name: request.name, completed: false }
                hostInvocations.set(message.id, invocation)
                const work = (async () => {
                  let ok = true
                  let result: string | HostResult
                  try {
                    result = await hostTools.execute(request, hostSignal)
                    collectWebResults(
                      results,
                      request.name,
                      typeof result === 'string' ? result : result.text,
                    )
                  } catch (error) {
                    ok = false
                    result = error instanceof Error ? error.message : String(error)
                  }
                  invocation.completed = true
                  // The main process owns host-tool outcomes. Pi can stop or crash
                  // before receiving the result, but a completed mutation still needs
                  // its accurate receipt. Suppress Pi's duplicate terminal event below.
                  try {
                    onTool({
                      id: request.id,
                      name: request.name,
                      phase: 'end',
                      text: typeof result === 'string' ? result : (result.savedText ?? result.text),
                      isError: !ok,
                      cancelled: !ok && hostSignal.aborted,
                    })
                    reply(ok, result)
                  } catch (error) {
                    callbackFailed(error)
                  }
                })()
                pendingHostCalls.add(work)
                void work.finally(() => pendingHostCalls.delete(work))
              }
              break
            }
            case 'text':
              if (!callbackFailure) {
                const text = answer.push(message.delta)
                if (text) emit(text)
              }
              break
            case 'tool':
              if (message.event.phase === 'end') approved.delete(message.event.id)
              {
                const host = hostInvocations.get(message.event.id)
                // An abort notification from the worker is not proof that an
                // in-process native mutation stopped. Its actual promise owns this.
                if (
                  host?.name === message.event.name &&
                  (host.completed || message.event.phase === 'end')
                )
                  break
                if (!callbackFailure) onTool(message.event)
              }
              break
            case 'model':
              if (!callbackFailure) {
                if (message.event.phase === 'end')
                  finishAnswer(message.event.inference?.stopReason === 'stop')
                onModel?.(message.event)
              }
              break
            case 'error':
              accepting = false
              reject(callbackFailure ?? new Error(message.message))
              break
            case 'done':
              if (!callbackFailure) finishAnswer()
              if (!callbackFailure && onSession && message.entries) {
                for (const entry of message.entries) {
                  if (entry.type === 'compaction') entry.summary = visibleAnswer(entry.summary)
                  if (entry.type === 'message' && entry.message.role === 'assistant') {
                    for (const block of entry.message.content)
                      if (block.type === 'text') block.text = visibleAnswer(block.text)
                  }
                }
                onSession(message.entries)
              }
              accepting = false
              if (callbackFailure) reject(callbackFailure)
              else resolve()
              break
          }
        } catch (error) {
          // A failed output sink (e.g. full disk) must also stop an already executing command.
          callbackFailed(error)
        }
      })
    })
  } finally {
    accepting = false
    lifetime.abort()
    approved.clear()
    signal.removeEventListener('abort', cancel)
    clearTimeout(deadline)
    try {
      await worker.terminate()
    } finally {
      // Tool handlers can have native RPCs that cannot be interrupted after dispatch.
      // Keep the service and exclusive conversation lease alive until they settle,
      // including when shutting down the worker itself reports an error.
      await Promise.allSettled([...pendingHostCalls])
      clearTimeout(deadline)
    }
    signal.throwIfAborted()
  }
  if (callbackFailure) throw callbackFailure
}
