import { join } from 'node:path'
import { app, ipcMain, net, safeStorage, webContents } from 'electron'
import { createI18n, getUiLang } from '@nawa/i18n'
import {
  AiCreditsError,
  AiTimeoutError,
  activeProvider,
  applyChatModel,
  chatForProvider,
  defaultAiSettings,
  isAiNetworkError,
  isAiOverloadedError,
  maxOutputTokensOf,
  redactAiSettings,
  resolveAiSettings,
  restoreRedactedAiKeys,
  sanitizeAiSettings,
  sanitizeCliPath,
  setAiUserAgent,
  setRescueFetch,
  streamForProvider,
  testModelCapabilities,
  type AiChatRequest,
  type AiSettings,
  type AiStreamChunk,
  type AiStreamRequest,
  type LegacyAiSettings,
} from '@nawa/ai-provider'
import { listCodexModels, shutdownCodexAppServers } from '@nawa/ai-provider/codex-app-server'
import { listCustomModelsForIpc, resolveModelCatalogRequest } from '@nawa/ai-provider/custom-models'
import { abortOnDestroyed } from './abort-on-destroyed'
import { createAiSettingsStore } from './ai-settings-store'
import { assertDirectoryStagePicker } from './directory-stage'

const translate = createI18n({
  en: {
    errNoApiKey: 'No API key configured for {provider}',
    errAiBusy: 'The AI service is busy right now — please try again in a moment',
    errNoModel: 'No model name configured',
  },
  ja: {
    errNoApiKey: '{provider} の API キーが設定されていません',
    errAiBusy: 'AI サービスが混み合っています。しばらくしてからもう一度お試しください',
    errNoModel: 'モデル名が設定されていません',
  },
  ar: {
    errNoApiKey: 'لم يتم تكوين مفتاح API لـ {provider}',
    errAiBusy: 'خدمة الذكاء الاصطناعي مشغولة حاليًا — يرجى المحاولة مرة أخرى بعد قليل',
    errNoModel: 'لم يتم تكوين اسم النموذج',
  },
})
const tm = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) =>
  translate(getUiLang(), key, params)

const settingsPath = () => join(app.getPath('userData'), 'ai-settings.json')
const settingsStore = createAiSettingsStore(safeStorage)

export function readDesktopAiSettings(): AiSettings {
  const stored = settingsStore.read<Partial<AiSettings> & LegacyAiSettings>(settingsPath(), {})
  return resolveAiSettings(stored, defaultAiSettings())
}

/** The provider stream implementation is shared by IPC and backend-owned agent runs. */
export async function streamDesktopAi(
  request: AiStreamRequest,
  signal: AbortSignal,
  send: (chunk: AiStreamChunk) => void,
  trustedSettings?: AiSettings,
): Promise<void> {
  const { requestId, system, messages } = request
  // Only the trusted application runtime may supply a captured, resolved profile.
  // Renderer IPC still resolves against the saved catalog, never accepts caller credentials.
  const saved = trustedSettings ?? readDesktopAiSettings()
  const settings =
    trustedSettings ??
    applyChatModel(
      { ...saved, provider: activeProvider(saved) },
      request.settings?.selectedChatModelId,
    )
  const tools = request.tools ?? []
  const maxTokens = request.maxTokens ?? maxOutputTokensOf(settings)
  const provider = settings.provider
  const config = settings.providers?.[provider]
  if (!config || (provider !== 'codex' && provider !== 'custom' && !config.apiKey?.trim())) {
    send({
      requestId,
      type: 'error',
      error: tm('errNoApiKey', { provider }),
    })
    return
  }
  if (provider !== 'codex' && !config.model) {
    send({ requestId, type: 'error', error: tm('errNoModel') })
    return
  }
  // wire-activity keepalive: lets the renderer's silence watchdog tell a slow turn from a dead one
  let lastPing = 0
  const ping = () => {
    const now = Date.now()
    if (now - lastPing < 5_000) return
    lastPing = now
    send({ requestId, type: 'ping' })
  }
  try {
    let stopReason: string | undefined
    await streamForProvider(
      provider,
      config,
      system,
      messages,
      tools,
      maxTokens,
      {
        ...(request.sessionId ? { sessionId: request.sessionId } : {}),
        signal: signal,
        onDelta: (text) => send({ requestId, type: 'delta', text }),
        onReasoningDelta: (text) => send({ requestId, type: 'reasoning', text }),
        onProviderState: (providerState) =>
          send({ requestId, type: 'provider-state', providerState }),
        onToolCall: (toolCall) => send({ requestId, type: 'tool-call', toolCall }),
        onActivity: ping,
        onStopReason: (reason) => {
          stopReason = reason
        },
      },
      trustedSettings ? trustedSettings.selectedReasoning : request.settings?.selectedReasoning,
    )
    send({ requestId, type: 'done', stopReason })
  } catch (err) {
    if (signal.aborted) {
      send({ requestId, type: 'done' })
    } else {
      send({
        requestId,
        type: 'error',
        error: err instanceof Error ? err.message : String(err),
        ...(err instanceof AiTimeoutError
          ? { errorCode: 'timeout' as const }
          : err instanceof AiCreditsError
            ? { errorCode: 'credits' as const }
            : isAiNetworkError(err)
              ? { errorCode: 'network' as const }
              : isAiOverloadedError(err)
                ? { errorCode: 'overloaded' as const }
                : {}),
      })
    }
  }
}

/** The standalone Docs window and unified shell each register the app-wide channels once. */
export function registerDesktopAiIpc(): void {
  // Chromium fetch supplies a fallback when Node's connection fails, for example under a VPN.
  setRescueFetch((url, init) => net.fetch(url, init))
  setAiUserAgent(`Nawa/${app.getVersion()}`)
  const activeAiStreams = new Map<string, AbortController>()

  app.once('will-quit', shutdownCodexAppServers)
  ipcMain.handle('ai:get-settings', async (): Promise<AiSettings> => {
    const settings = readDesktopAiSettings()
    // Preserve the configured provider; request validation reports incomplete connections.
    settings.provider = activeProvider(settings)
    settings.settingsRevision = settingsStore.revision(settingsPath())
    return redactAiSettings(settings)
  })

  ipcMain.handle('ai:set-settings', (_event, input: AiSettings) => {
    assertDirectoryStagePicker(_event.sender)

    const settings = sanitizeAiSettings(input)
    if (!settings) throw new Error('Invalid AI settings payload.')
    if (!settings.settingsRevision) throw new Error('Reload AI settings before saving.')
    settingsStore.write(
      settingsPath(),
      restoreRedactedAiKeys(settings, readDesktopAiSettings()),
      settings.settingsRevision,
    )
    // Both the composer and settings page can write settings from different windows.
    for (const wc of webContents.getAllWebContents()) {
      if (!wc.isDestroyed()) wc.send('ai:settings-changed')
    }
  })

  ipcMain.handle('ai:test-model', async (_event, input: AiSettings) => {
    assertDirectoryStagePicker(_event.sender)

    const candidate = sanitizeAiSettings(input)
    if (!candidate) return { ok: false, error: 'Invalid AI settings payload.' }
    const settings = applyChatModel(
      restoreRedactedAiKeys(candidate, readDesktopAiSettings()),
      candidate.selectedChatModelId,
    )
    const provider = settings.provider
    const config = settings.providers[provider]
    if (!config) return { ok: false, error: 'Choose a configured model before testing.' }
    return testModelCapabilities(provider, config)
  })

  ipcMain.handle('ai:codex-models', async (_event, cliPath: unknown) => {
    assertDirectoryStagePicker(_event.sender)

    // the probe spawns the path directly, so it gets the same metacharacter and
    // existence check as the stored setting (anything else: auto-detect)
    return listCodexModels(sanitizeCliPath(cliPath))
  })

  ipcMain.handle('ai:custom-models', (_event, input: unknown) => {
    assertDirectoryStagePicker(_event.sender)
    return listCustomModelsForIpc(resolveModelCatalogRequest(input, readDesktopAiSettings()))
  })

  ipcMain.handle('ai:stream', async (event, request: AiStreamRequest) => {
    const { requestId } = request
    const controller = new AbortController()
    const key = `${event.sender.id}:${requestId}`
    if (activeAiStreams.has(key)) throw new Error('This model request is already active.')
    activeAiStreams.set(key, controller)
    const unwatchSender = abortOnDestroyed(event.sender, controller)
    try {
      await streamDesktopAi(request, controller.signal, (chunk) => {
        if (!event.sender.isDestroyed()) event.sender.send('ai:stream-chunk', chunk)
      })
    } finally {
      unwatchSender()
      activeAiStreams.delete(key)
    }
  })

  ipcMain.handle('ai:stream-cancel', (event, requestId: string) => {
    activeAiStreams.get(`${event.sender.id}:${requestId}`)?.abort()
  })

  ipcMain.handle('ai:chat', async (_event, request: AiChatRequest) => {
    const { system, user } = request
    const candidate = sanitizeAiSettings(request.settings)
    if (!candidate) return { ok: false, error: 'Invalid AI settings payload.' }
    const settings = restoreRedactedAiKeys(candidate, readDesktopAiSettings())
    const provider = settings.provider
    const config = settings.providers?.[provider]
    if (!config || (provider !== 'codex' && provider !== 'custom' && !config.apiKey?.trim())) {
      return {
        ok: false,
        error: tm('errNoApiKey', { provider }),
      }
    }
    if (provider !== 'codex' && !config.model) return { ok: false, error: tm('errNoModel') }
    try {
      const result = await chatForProvider(
        provider,
        { ...config, policy: { ...config.policy, outputTokens: maxOutputTokensOf(settings) } },
        system,
        user,
      )
      // the one-shot path reports HTTP failures as ok:false with the raw body —
      // replace capacity/rate-limit dumps with the localized "busy" message
      if (!result.ok && isAiOverloadedError(result.error)) {
        return { ok: false, error: tm('errAiBusy') }
      }
      return result
    } catch (err) {
      return { ok: false, error: isAiOverloadedError(err) ? tm('errAiBusy') : String(err) }
    }
  })
}
