// Modified for Nawa: product branding and upgrade compatibility.
import { createIpcTransport, type AgentTransport } from '@nawa/agent-core'
import type { AiSettings } from '@nawa/ai-provider'
import type { Lang } from '@nawa/i18n'
import { agentStatusText } from '@nawa/ui'

export function createShellTransport(
  getSettings: () => AiSettings,
  getLanguage: () => Lang = () => 'en',
): AgentTransport {
  return createIpcTransport<AiSettings>({
    onStream: (listener) => window.aiOffice.onAiStreamChunk(listener),
    start: (request) => window.aiOffice.aiStream(request),
    cancel: (requestId) => void window.aiOffice.aiStreamCancel(requestId),
    getSettings,
    unknownErrorText: () => agentStatusText(getLanguage()).requestFailed,
    timeoutErrorText: () => agentStatusText(getLanguage()).requestTimeout,
    creditsErrorText: () => agentStatusText(getLanguage()).noCredits,
    networkErrorText: () => agentStatusText(getLanguage()).networkError,
    overloadedErrorText: () => agentStatusText(getLanguage()).overloadedError,
  })
}
