import { Worker } from 'node:worker_threads'
import { chatOutputGuidance } from '../../shared/chat-output-guidance'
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
  maxTokensField?: 'max_tokens' | 'max_completion_tokens'
  vision?: boolean
  local?: boolean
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

export interface PiTurn {
  prompt: string
  cwd: string
  sessionDir: string
  model: PiModel
  signal: AbortSignal
  approve: (request: PiApproval) => Promise<boolean>
  onText: (delta: string) => void
  onTool: (event: PiToolEvent) => void
}

type WorkerEvent =
  | { kind: 'approve'; request: PiApproval }
  | { kind: 'text'; delta: string }
  | { kind: 'tool'; event: PiToolEvent }
  | { kind: 'error'; message: string }
  | { kind: 'done' }

/** The desktop main process owns the approval decision. Only this worker receives model credentials. */
export async function runPiTurn({
  signal,
  approve,
  onText,
  onTool,
  ...workerData
}: PiTurn): Promise<void> {
  signal.throwIfAborted()
  const worker = new Worker(workerPath, { workerData: { ...workerData, chatOutputGuidance } })
  let deadline: NodeJS.Timeout | undefined
  let callbackFailure: Error | undefined
  const cancel = () => {
    if (deadline) return
    worker.postMessage({ kind: 'abort' })
    // Give Pi time to kill its shell process tree and persist its final session event.
    deadline = setTimeout(() => void worker.terminate(), 10_000)
    deadline.unref()
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    await new Promise<void>((resolve, reject) => {
      worker.once('error', reject)
      worker.once('exit', (code) =>
        reject(callbackFailure ?? new Error(`Pi worker exited before completion (code ${code}).`)),
      )
      worker.on('message', (message: WorkerEvent) => {
        try {
          switch (message.kind) {
            case 'approve': {
              const answer = (allowed: boolean) =>
                worker.postMessage({
                  kind: 'decision',
                  id: message.request.id,
                  allowed: allowed === true && !signal.aborted && !callbackFailure,
                })
              if (signal.aborted || callbackFailure) answer(false)
              else
                void Promise.resolve()
                  .then(() => approve(message.request))
                  .then(answer, () => answer(false))
              break
            }
            case 'text':
              if (!callbackFailure) onText(message.delta)
              break
            case 'tool':
              if (!callbackFailure) onTool(message.event)
              break
            case 'error':
              reject(callbackFailure ?? new Error(message.message))
              break
            case 'done':
              if (callbackFailure) reject(callbackFailure)
              else resolve()
              break
          }
        } catch (error) {
          // A failed output sink (e.g. full disk) must also stop an already executing command.
          callbackFailure ??= error instanceof Error ? error : new Error(String(error))
          cancel()
        }
      })
    })
  } finally {
    signal.removeEventListener('abort', cancel)
    clearTimeout(deadline)
    await worker.terminate()
    signal.throwIfAborted()
  }
}
