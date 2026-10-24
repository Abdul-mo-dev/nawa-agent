import { expect, it } from 'vitest'
import { AI_PROVIDERS, defaultAiSettings, resolveAiSettings } from '../src/providers'
import { AI_MEDIA_PROVIDERS, imageGenerationAvailable, mediaAnalysisAvailable } from '../src/media'
import { AI_SEARCH_PROVIDERS } from '../src/search-settings'

it('discards removed hosted-provider credentials and profiles while preserving other providers', () => {
  const resolved = resolveAiSettings(
    {
      provider: 'genspark',
      providers: {
        genspark: { apiKey: 'old-hosted-key', model: 'old-model' },
        openai: { apiKey: 'user-key', model: 'user-model' },
      },
      chatModels: [
        {
          id: 'old',
          name: 'Old hosted model',
          provider: 'genspark',
          config: { apiKey: 'old-hosted-key', model: 'old-model' },
        },
        {
          id: 'keep',
          name: 'My model',
          provider: 'openai',
          config: { apiKey: 'profile-key', model: 'user-model' },
        },
      ],
      defaultChatModelId: 'old',
      gskToolsEnabled: true,
      media: {
        imageProvider: 'genspark',
        analysisProvider: 'genspark',
        providers: { genspark: { apiKey: 'old-hosted-key' } },
      },
      search: { provider: 'genspark', providers: { serper: { apiKey: 'search-key' } } },
    },
    defaultAiSettings(),
  )
  expect(resolved.provider).toBe('custom')
  expect(resolved.providers.openai).toEqual({ apiKey: 'user-key', model: 'user-model' })
  expect(resolved.providers.custom.apiKey).toBe('')
  expect(resolved.chatModels?.map((model) => model.id)).toEqual(['keep'])
  expect(resolved.defaultChatModelId).toBeUndefined()
  expect(resolved.search?.provider).toBe('auto')
  expect(resolved.search?.providers.serper.apiKey).toBe('search-key')
  expect(resolved.media?.imageProvider).toBe('disabled')
  expect(imageGenerationAvailable(resolved)).toBe(false)
  expect(mediaAnalysisAvailable(resolved)).toBe(false)
  expect(JSON.stringify(resolved)).not.toContain('old-hosted-key')
  expect(JSON.stringify(resolved)).not.toContain('genspark')
  expect(JSON.stringify(resolved)).not.toContain('gskToolsEnabled')
})

it('offers no removed hosted provider in chat, media or search catalogs', () => {
  for (const catalog of [AI_PROVIDERS, AI_MEDIA_PROVIDERS, AI_SEARCH_PROVIDERS])
    expect(catalog.some((provider) => String(provider.id) === 'genspark')).toBe(false)
})
