import {
  mergeAppearancePreferences,
  normalizeAppearancePreferences,
  sameAppearancePreferences,
  type AppearancePreferences,
} from '../shared/appearance-preferences'
import { readAppSettings, writeAppSetting } from './app-settings'

const SETTINGS_KEY = 'appearancePreferences'

/** The main process owns the durable preference shared by every shell view. */
export class AppearancePreferencesService {
  private cached: AppearancePreferences | null = null

  constructor(private readonly settingsPath: () => string) {}

  get(): AppearancePreferences {
    this.cached ??= normalizeAppearancePreferences(
      readAppSettings(this.settingsPath())[SETTINGS_KEY],
    )
    return { ...this.cached }
  }

  set(patch: unknown): AppearancePreferences {
    const current = this.get()
    const next = mergeAppearancePreferences(current, patch)
    if (sameAppearancePreferences(current, next)) return current
    // Never announce a preference that cannot survive the next launch.
    writeAppSetting(this.settingsPath(), SETTINGS_KEY, next)
    this.cached = next
    return { ...next }
  }
}
