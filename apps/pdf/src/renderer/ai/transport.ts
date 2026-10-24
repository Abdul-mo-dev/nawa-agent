// Modified for Nawa: product branding and upgrade compatibility.
import { directoryWorkflowActive, directoryModelSettings } from '@nawa/agent-core'
import {
  resolveRendererChatSettings,
  rememberChatModels,
  chatModelSessionKey,
} from '@nawa/ai-provider/browser'
import { createIpcTransport, type AgentTransport } from '@nawa/agent-core'
import type { AiSettings } from '@nawa/ai-provider'
import { t } from '../i18n/locale'

/** The shared IPC transport wired to the pdf preload bridge (window.pdfApi). */
export async function loadChatModelSettings(): Promise<AiSettings> {
  return rememberChatModels(await window.pdfApi.getAiSettings())
}

export function createElectronTransport(getSettings: () => AiSettings): AgentTransport {
  return createIpcTransport<AiSettings>({
    onStream: (listener) => window.pdfApi.onAiStream(listener),
    start: (request) => window.pdfApi.aiStream(request),
    cancel: (requestId) => void window.pdfApi.aiStreamCancel(requestId),
    getSettings: () =>
      directoryWorkflowActive()
        ? directoryModelSettings(getSettings())
        : resolveRendererChatSettings(getSettings()),
    sessionKey: chatModelSessionKey,
    unknownErrorText: () => t('aiUnknownError'),
    timeoutErrorText: () => t('aiTimeoutError'),
    creditsErrorText: () => t('aiCreditsExhausted'),
    networkErrorText: () => t('aiNetworkError'),
    overloadedErrorText: () => t('aiOverloadedError'),
  })
}
