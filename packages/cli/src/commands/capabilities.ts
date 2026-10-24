// Modified for Nawa: product branding and upgrade compatibility.
import {
  activeMediaProvider,
  activeSearchProvider,
  imageGenerationAvailable,
  mediaAnalysisAvailable,
} from '@nawa/ai-provider'
import { aiSettingsPath, loadCloudSettings, prepareCloud } from '../cloud'
import type { CommandDef } from '../registry'
import { appLaunch } from '../resources'

export const capabilitiesCommand: CommandDef = {
  name: 'capabilities',
  summary:
    'Report available search routes, configured image and media providers, and whether the Nawa app is installed.',
  usage: 'capabilities',
  async run(_args, ctx) {
    await prepareCloud(ctx.env)
    const settings = await loadCloudSettings(ctx.env)
    const searchProvider = activeSearchProvider(settings)
    const imageGeneration = imageGenerationAvailable(settings)
    const mediaAnalysis = mediaAnalysisAvailable(settings)
    const detail = {
      search: {
        available: true,
        via: searchProvider,
      },
      image_search: {
        available: true,
        via: searchProvider === 'serper' || searchProvider === 'serply' ? searchProvider : 'auto',
      },
      image_generation: {
        available: imageGeneration,
        via: imageGeneration ? activeMediaProvider(settings, 'image') : null,
      },
      media_analysis: {
        available: mediaAnalysis,
        via: mediaAnalysis
          ? activeMediaProvider(settings, 'analysis') !== 'disabled'
            ? activeMediaProvider(settings, 'analysis')
            : activeMediaProvider(settings, 'video')
          : null,
      },
      app: { available: appLaunch(ctx.env) !== null },
      settings_path: aiSettingsPath(ctx.env),
    }
    const on = Object.entries(detail)
      .filter(([k, v]) => k !== 'settings_path' && (v as { available: boolean }).available)
      .map(([k]) => k)
    return {
      summary: on.length
        ? `configured: ${on.join(', ')}`
        : 'no cloud feature configured; the app is not installed',
      detail,
    }
  },
}
