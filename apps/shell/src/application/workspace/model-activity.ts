import { chatFailure } from '@nawa/i18n'
import type { AgentTransport } from '@nawa/agent-core'
import type { DirectoryActivity } from '../../shared/directory-activity'
import { finishActivityStep, startActivityStep } from '../directory-actions/activity'

/** Record one provider request without coupling transport callbacks to the chat view. */
export function recordModelActivity(
  base: AgentTransport,
  current: () => boolean,
  updateActivity: (change: (activity: DirectoryActivity) => DirectoryActivity) => void,
): AgentTransport {
  return {
    stream(request, callbacks) {
      const id = `model:${crypto.randomUUID()}`,
        startedAt = Date.now()
      let firstEventMs: number | undefined,
        calls = 0,
        stopReason: string | undefined,
        ended = false
      const received = () => {
        firstEventMs ??= Date.now() - startedAt
      }
      if (current())
        updateActivity((value) =>
          startActivityStep(value, {
            id,
            tool: 'model_request',
            kind: 'model',
            status: 'running',
            startedAt,
            summary: 'Calling chat model',
            targets: [],
          }),
        )
      const end = (status: 'completed' | 'failed' | 'cancelled', error?: string) => {
        if (ended || !current()) return
        ended = true
        updateActivity((value) =>
          finishActivityStep(
            value,
            id,
            status,
            status === 'completed'
              ? 'Model response received'
              : status === 'failed'
                ? 'Model request failed'
                : 'Model request stopped',
            {
              firstEventMs,
              returnedToolCalls: calls,
              advertisedTools: request.tools.length,
              stopReason,
              error: error ? chatFailure(error) : undefined,
            },
          ),
        )
      }
      try {
        const handle = base.stream(request, {
          ...callbacks,
          onDelta: (text) => {
            received()
            callbacks.onDelta(text)
          },
          onReasoning: (text) => {
            received()
            callbacks.onReasoning?.(text)
          },
          onToolCall: (call) => {
            received()
            calls++
            callbacks.onToolCall(call)
          },
          onStopReason: (reason) => {
            stopReason = reason
            callbacks.onStopReason?.(reason)
          },
          onDone: () => {
            end('completed')
            callbacks.onDone()
          },
          onError: (error) => {
            end('failed', error)
            callbacks.onError(error)
          },
        })
        return {
          cancel() {
            end('cancelled')
            handle.cancel()
          },
        }
      } catch (cause) {
        end('failed', cause instanceof Error ? cause.message : String(cause))
        throw cause
      }
    },
  }
}
