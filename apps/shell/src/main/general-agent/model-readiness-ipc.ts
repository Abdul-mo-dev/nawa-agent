import { ipcMain, type WebContents } from 'electron'
import { applyChatModel, restoreRedactedAiKeys, sanitizeAiSettings } from '@nawa/ai-provider'
import { abortOnDestroyed } from '@nawa/electron-utils'
import { readDesktopAiSettings } from '@nawa/electron-utils/desktop-ai-ipc'
import type { LocalModelsService } from '../local-models/service'
import { inspectGeneralAgentReadiness, testGeneralAgentModel } from './model-readiness'

/** Settings owns probes. Conversation and tool APIs cannot start them. */
export function registerModelReadinessIpc(
  isHomeSender: (sender: WebContents) => boolean,
  localModels: LocalModelsService,
): void {
  const active = new Map<number, AbortController>()
  const resolve = (input: unknown) => {
    const candidate = sanitizeAiSettings(input)
    if (!candidate) throw new Error('Invalid AI settings payload.')
    return applyChatModel(
      restoreRedactedAiKeys(candidate, readDesktopAiSettings()),
      candidate.selectedChatModelId,
    )
  }
  const runtime = (baseUrl: string, model: string) =>
    localModels.readinessFingerprint(baseUrl, model)
  for (const action of ['test', 'readiness', 'cancel'] as const) {
    ipcMain.handle(`ai:general-agent-${action}`, async (event, input: unknown) => {
      if (event.senderFrame !== event.sender.mainFrame || !isHomeSender(event.sender))
        throw new Error('Model readiness is available only in Nawa settings.')
      if (action === 'cancel') {
        active.get(event.sender.id)?.abort()
        return
      }
      const settings = resolve(input)
      if (action === 'readiness') return inspectGeneralAgentReadiness(settings, { runtime })
      if (active.has(event.sender.id))
        throw new Error('A General Agent model test is already running.')
      const controller = new AbortController()
      active.set(event.sender.id, controller)
      const unwatch = abortOnDestroyed(event.sender, controller)
      try {
        return await testGeneralAgentModel(settings, { runtime, signal: controller.signal })
      } finally {
        unwatch()
        active.delete(event.sender.id)
      }
    })
  }
}
