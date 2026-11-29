import { ipcMain } from 'electron'
import {
  AI_MEDIA_PROVIDERS,
  AI_SEARCH_PROVIDERS,
  REDACTED_AI_KEY,
  testMediaProvider,
  type AiMediaProviderConfig,
  type AiMediaProviderId,
  type AiSearchProviderId,
} from '@nawa/ai-provider'
import { readDesktopAiSettings } from '@nawa/electron-utils/desktop-ai-ipc'
import {
  assertDirectoryStageCapability,
  assertDirectoryStagePicker,
} from '../../electron-utils/src/directory-stage'
import { fetchRemoteImage, MAX_REMOTE_IMAGE_BYTES, readBodyCapped } from '@nawa/electron-utils'
import { imageSearchTool, testSearchProvider, webSearchTool } from './search-tools'

export function registerDesktopAiSearchIpc(): void {
  // shared search tools (content + images): Serper with DuckDuckGo fallback (same source as slides/sheets)
  ipcMain.handle('ai:web-search', async (_event, query: string, maxResults?: number) => {
    assertDirectoryStageCapability(_event.sender, 'network')

    try {
      return await webSearchTool(
        readDesktopAiSettings(),
        String(query),
        typeof maxResults === 'number' ? maxResults : 6,
      )
    } catch (err) {
      return { results: [], method: 'error', error: String(err) }
    }
  })
  ipcMain.handle('ai:image-search', async (_event, query: string, maxResults?: number) => {
    assertDirectoryStageCapability(_event.sender, 'network')

    try {
      return await imageSearchTool(
        readDesktopAiSettings(),
        String(query),
        typeof maxResults === 'number' ? maxResults : 8,
      )
    } catch (err) {
      return { images: [], method: 'error', error: String(err) }
    }
  })

  // download image from URL → base64+mime (download in the main process avoids CORS; the renderer builds the image node and measures size itself)
  ipcMain.handle(
    'ai:fetch-image',
    async (_event, url: string): Promise<{ base64: string; mime: string } | null> => {
      assertDirectoryStageCapability(_event.sender, 'network')

      try {
        // the URL originates from AI tool calls (prompt-injectable via web search
        // results), so refuse non-http schemes and private/link-local targets;
        // redirects are followed manually so every hop is validated too.
        // fetchRemoteImage adds CDN-friendly headers and transient-error retries.
        const resp = await fetchRemoteImage(String(url))
        if (!resp || !resp.ok) return null
        const buf = Buffer.from(await readBodyCapped(resp, MAX_REMOTE_IMAGE_BYTES))
        const ct = resp.headers.get('content-type') ?? ''
        const mime = ct.includes('png')
          ? 'image/png'
          : ct.includes('gif')
            ? 'image/gif'
            : 'image/jpeg'
        return { base64: buf.toString('base64'), mime }
      } catch {
        return null
      }
    },
  )

  ipcMain.handle('ai:search-test', (_event, input: unknown) => {
    assertDirectoryStagePicker(_event.sender)

    const { provider, apiKey } = (input ?? {}) as { provider?: AiSearchProviderId; apiKey?: string }
    if (!provider || !AI_SEARCH_PROVIDERS.some((meta) => meta.id === provider))
      return { ok: false, error: 'Choose a supported search provider' }
    const key =
      apiKey === REDACTED_AI_KEY && provider !== 'auto'
        ? readDesktopAiSettings().search?.providers[provider]?.apiKey
        : apiKey
    return testSearchProvider(provider, String(key ?? ''))
  })

  ipcMain.handle('ai:media-test', (_event, input: unknown) => {
    assertDirectoryStagePicker(_event.sender)

    const { provider, config } = (input ?? {}) as {
      provider?: AiMediaProviderId
      config?: AiMediaProviderConfig
    }
    if (
      !provider ||
      provider === 'disabled' ||
      !AI_MEDIA_PROVIDERS.some((meta) => meta.id === provider)
    )
      return { ok: false, error: 'Choose and configure a media provider' }
    if (!config) return { ok: false, error: 'No media provider configuration' }
    const key =
      config.apiKey === REDACTED_AI_KEY
        ? (readDesktopAiSettings().media?.providers[provider]?.apiKey ?? '')
        : config.apiKey
    return testMediaProvider(provider, { ...config, apiKey: key })
  })
}
