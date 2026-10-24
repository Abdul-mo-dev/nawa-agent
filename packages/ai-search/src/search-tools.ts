// Modified for Nawa: product branding and upgrade compatibility.

import { activeSearchProvider, type AiSearchProviderId, type AiSettings } from '@nawa/ai-provider'
import { imageSearch, webSearch, type SearchOptions } from './index'
import { readAiSettingsFile } from './media-tools'

export function searchOptionsFromSettings(settings: AiSettings): SearchOptions {
  const provider = activeSearchProvider(settings)
  if (provider === 'auto') return {}
  const key = settings.search!.providers?.[provider]?.apiKey?.trim() ?? ''
  if (provider === 'parallel') return { parallelKey: key, prefer: 'parallel' }
  if (provider === 'serply') return { serplyKey: key, prefer: 'serply' }
  if (provider === 'exa') return { exaKey: key, prefer: 'exa' }
  if (provider === 'firecrawl') return { firecrawlKey: key, prefer: 'firecrawl' }
  return provider === 'tavily' ? { tavilyKey: key, prefer: 'tavily' } : { serperKey: key }
}

export function webSearchTool(settingsSource: string | AiSettings, query: string, maxResults = 6) {
  return webSearch(
    query,
    maxResults,
    searchOptionsFromSettings(
      typeof settingsSource === 'string' ? readAiSettingsFile(settingsSource) : settingsSource,
    ),
  )
}

export function imageSearchTool(
  settingsSource: string | AiSettings,
  query: string,
  maxResults = 8,
) {
  return imageSearch(
    query,
    maxResults,
    searchOptionsFromSettings(
      typeof settingsSource === 'string' ? readAiSettingsFile(settingsSource) : settingsSource,
    ),
  )
}

/** settings-UI test: the selected backend (keyed or free) must answer one minimal query. */
export async function testSearchProvider(
  provider: AiSearchProviderId,
  apiKey: string,
): Promise<{ ok: boolean; error?: string }> {
  if (provider === 'auto') {
    const result = await webSearch('Nawa', 1, {
      serperKey: '',
      serplyKey: '',
      tavilyKey: '',
      parallelKey: '',
      exaKey: '',
      firecrawlKey: '',
    })
    return result.method === 'error'
      ? { ok: false, error: result.error ?? 'Search failed' }
      : { ok: true }
  }
  apiKey = apiKey.trim()
  if (!apiKey && provider !== 'parallel') return { ok: false, error: 'API key is empty' }
  const options: SearchOptions = {
    serperKey: provider === 'serper' ? apiKey : '',
    serplyKey: provider === 'serply' ? apiKey : '',
    tavilyKey: provider === 'tavily' ? apiKey : '',
    parallelKey: provider === 'parallel' ? apiKey : '',
    exaKey: provider === 'exa' ? apiKey : '',
    firecrawlKey: provider === 'firecrawl' ? apiKey : '',
    prefer: provider,
  }
  const r = await webSearch('Nawa', 1, options)
  if (r.method === provider) return { ok: true }
  return {
    ok: false,
    error:
      r.method === 'error'
        ? (r.error ?? 'search failed')
        : `${provider} did not answer (service unavailable, key rejected or quota exhausted); fell back to ${r.method}`,
  }
}
