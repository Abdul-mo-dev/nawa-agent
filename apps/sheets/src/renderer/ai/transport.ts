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

/** The shared IPC transport wired to the sheets preload bridge (window.desktopApi). */
export async function loadChatModelSettings(): Promise<AiSettings> {
  return rememberChatModels(await window.desktopApi.getAiSettings())
}

export function createElectronTransport(getSettings: () => AiSettings): AgentTransport {
  return createIpcTransport<AiSettings>({
    onStream: (listener) => window.desktopApi.onAiStream(listener),
    start: (request) => window.desktopApi.aiStream(request),
    cancel: (requestId) => void window.desktopApi.aiStreamCancel(requestId),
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

/** Explicit model choices must reach the agent, including its validation errors. */
export function shouldUseWorkbookAgent(settings: AiSettings | null): boolean {
  if (directoryWorkflowActive()) return true
  if (!settings) return false
  let resolved: AiSettings
  try {
    resolved = resolveRendererChatSettings(settings)
  } catch {
    // A removed/invalid profile must surface through the transport; silently
    // switching to the offline parser would ignore the user's selected model.
    return true
  }
  if (resolved.selectedChatModelId) return true
  const config = resolved.providers[resolved.provider]
  if (!config?.model?.trim()) return false
  return (
    resolved.provider === 'codex' ||
    (resolved.provider === 'custom' ? !!config.baseUrl?.trim() : !!config.apiKey?.trim())
  )
}
