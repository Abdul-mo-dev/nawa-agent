import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultAiSettings } from '@nawa/ai-provider'
import {
  rememberChatModels,
  setRendererChatModel,
  resolveRendererChatSettings,
} from '@nawa/ai-provider/browser'
import { shouldUseWorkbookAgent } from '../src/renderer/ai/transport'

const workflowActive = vi.hoisted(() => vi.fn(() => false))
vi.mock('@nawa/agent-core', () => ({ directoryWorkflowActive: workflowActive }))
beforeEach(() => {
  workflowActive.mockReturnValue(false)
  setRendererChatModel('')
  rememberChatModels(defaultAiSettings())
})

describe('spreadsheet agent selection', () => {
  it('retains the offline parser when no model connection or profile is configured', () => {
    expect(shouldUseWorkbookAgent(defaultAiSettings())).toBe(false)
    expect(shouldUseWorkbookAgent(null)).toBe(false)
  })
  it.each(['selected', 'default'])(
    'uses the %s profile even when the global provider is unconfigured',
    (choice) => {
      const settings = defaultAiSettings()
      settings.chatModels = [
        {
          id: 'local',
          name: 'Local model',
          provider: 'custom',
          config: { model: 'filter-model', apiKey: '', baseUrl: 'http://127.0.0.1:1234/v1' },
        },
      ]
      if (choice === 'default') settings.defaultChatModelId = 'local'
      rememberChatModels(settings)
      if (choice === 'selected') setRendererChatModel('local')
      expect(settings.providers.custom.baseUrl).toBe('')
      expect(shouldUseWorkbookAgent(settings)).toBe(true)
      expect(resolveRendererChatSettings(settings).providers.custom.baseUrl).toBe(
        'http://127.0.0.1:1234/v1',
      )
    },
  )
  it('lets an explicitly removed profile report its error instead of changing to the offline parser', () => {
    setRendererChatModel('removed')
    expect(shouldUseWorkbookAgent(defaultAiSettings())).toBe(true)
    expect(() => resolveRendererChatSettings(defaultAiSettings())).toThrow(/removed/)
  })
  it('uses the directory workflow agent instead of consulting unrelated editor credentials', () => {
    workflowActive.mockReturnValue(true)
    expect(shouldUseWorkbookAgent(defaultAiSettings())).toBe(true)
  })
  it('keeps configured global connections and Codex on the agent path', () => {
    const settings = defaultAiSettings()
    settings.providers.custom.baseUrl = 'http://127.0.0.1:1234/v1'
    settings.providers.custom.model = 'configured-local-model'
    expect(shouldUseWorkbookAgent(settings)).toBe(true)
    settings.provider = 'codex'
    settings.providers.codex.model = 'configured-codex-model'
    expect(shouldUseWorkbookAgent(settings)).toBe(true)
  })
})
