// Modified for Nawa: media tools require an explicitly configured provider.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  defaultAiSettings,
  generateImageWithProvider,
  analyzeMediaWithProvider,
} from '@nawa/ai-provider'
import { generateImageTool, analyzeMediaTool } from '../src/media-tools'
vi.mock('@nawa/ai-provider', async (original) => ({
  ...(await original<typeof import('@nawa/ai-provider')>()),
  generateImageWithProvider: vi.fn(),
  analyzeMediaWithProvider: vi.fn(),
}))
vi.mock('@nawa/electron-utils/generated-images', () => ({
  storeGeneratedImage: vi.fn(() => 'file:///nawa-generated.png'),
  readGeneratedImage: vi.fn(),
}))
const configured = () => {
  const settings = defaultAiSettings()
  settings.media!.imageProvider = 'openai'
  settings.media!.analysisProvider = 'openai'
  settings.media!.providers.openai.apiKey = 'user-key'
  return settings
}
beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())
it('requires a configured image or analysis provider without making a network request', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  expect(await generateImageTool(defaultAiSettings(), { prompt: 'An icon' })).toEqual({
    error: expect.stringContaining('Configure an image provider'),
  })
  expect(
    await analyzeMediaTool(defaultAiSettings(), {
      mediaUrls: ['https://example.com/picture.png'],
      requirements: 'Describe it',
    }),
  ).toEqual({ error: expect.stringContaining('Configure a media analysis provider') })
  expect(fetch).not.toHaveBeenCalled()
  expect(generateImageWithProvider).not.toHaveBeenCalled()
  expect(analyzeMediaWithProvider).not.toHaveBeenCalled()
})
it('forwards transparency to the selected image provider in a single generation request', async () => {
  vi.mocked(generateImageWithProvider).mockResolvedValue({
    bytes: new Uint8Array([1]),
    mime: 'image/png',
  })
  const result = await generateImageTool(configured(), {
    prompt: 'An icon',
    transparentBackground: true,
  })
  expect(result).toEqual({ url: 'file:///nawa-generated.png' })
  expect(generateImageWithProvider).toHaveBeenCalledExactlyOnceWith(
    'openai',
    expect.objectContaining({ apiKey: 'user-key' }),
    expect.objectContaining({ prompt: 'An icon', transparent: true }),
  )
})
it('sends loaded image bytes only to the configured analysis provider', async () => {
  vi.mocked(analyzeMediaWithProvider).mockResolvedValue('A picture')
  const result = await analyzeMediaTool(configured(), {
    mediaUrls: ['data:image/png;base64,AQ=='],
    requirements: 'Describe it',
  })
  expect(result).toEqual({ text: 'A picture' })
  expect(analyzeMediaWithProvider).toHaveBeenCalledExactlyOnceWith(
    'openai',
    expect.objectContaining({ apiKey: 'user-key' }),
    { requirements: 'Describe it', media: [expect.objectContaining({ mime: 'image/png' })] },
  )
})
it('reports missing video configuration without sending it to the image provider', async () => {
  const result = await analyzeMediaTool(configured(), {
    mediaUrls: ['data:video/mp4;base64,AQ=='],
    requirements: 'Describe it',
  })
  expect(result.error).toContain('Configure a provider for this media type')
  expect(analyzeMediaWithProvider).not.toHaveBeenCalled()
})
