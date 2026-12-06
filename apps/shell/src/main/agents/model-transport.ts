import { createIpcTransport, type AgentTransport } from '@nawa/agent-core'
import type { AiSettings, AiStreamChunk } from '@nawa/ai-provider'
import { streamDesktopAi } from '@nawa/electron-utils/desktop-ai-ipc'
import type { Lang } from '@nawa/i18n'
import { agentStatusText } from '@nawa/i18n'

/** In-process transport uses precisely the same model resolution and stream error mapping as the editor IPC. */
export function backendModelTransport(settings: AiSettings, language: () => Lang): AgentTransport {
  const listeners = new Set<(chunk: AiStreamChunk) => void>()
  const streams = new Map<string, AbortController>()
  return createIpcTransport<AiSettings>({
    onStream: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    start: async (request) => {
      const controller = new AbortController()
      streams.set(request.requestId, controller)
      try {
        await streamDesktopAi(request, controller.signal, (chunk) => {
          for (const listener of listeners) listener(chunk)
        }, settings)
      } finally { streams.delete(request.requestId) }
    },
    cancel: (id) => streams.get(id)?.abort(),
    getSettings: () => settings,
    unknownErrorText: () => agentStatusText(language()).requestFailed,
    timeoutErrorText: () => agentStatusText(language()).requestTimeout,
    creditsErrorText: () => agentStatusText(language()).noCredits,
    networkErrorText: () => agentStatusText(language()).networkError,
    overloadedErrorText: () => agentStatusText(language()).overloadedError,
  })
}
