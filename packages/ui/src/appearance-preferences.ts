export type PatternStyle = 'arabesque' | 'floral' | 'lattice' | 'none'
export type PatternIntensity = 'subtle' | 'balanced' | 'strong'
export type PatternColor = 'theme' | 'neutral'

/** App chrome only; these preferences never affect document content or exports. */
export interface AppearancePreferences {
  pattern: PatternStyle
  intensity: PatternIntensity
  color: PatternColor
  chat: boolean
  directory: boolean
  sidebar: boolean
}

export const DEFAULT_APPEARANCE_PREFERENCES: Readonly<AppearancePreferences> = Object.freeze({
  pattern: 'arabesque',
  intensity: 'subtle',
  color: 'theme',
  chat: true,
  directory: true,
  sidebar: false,
})

export const GET_EDITOR_APPEARANCE_PREFERENCES = 'app:get-appearance-preferences'

export const APPEARANCE_PREFERENCES_CHANGED = 'app:appearance-preferences-changed'

/** Malformed fields preserve the current choice, including explicit false values. */
export function mergeAppearancePreferences(
  current: AppearancePreferences,
  patch: unknown,
): AppearancePreferences {
  const raw =
    patch !== null && typeof patch === 'object' && !Array.isArray(patch)
      ? (patch as Record<string, unknown>)
      : {}
  return {
    pattern:
      raw.pattern === 'arabesque' ||
      raw.pattern === 'floral' ||
      raw.pattern === 'lattice' ||
      raw.pattern === 'none'
        ? raw.pattern
        : current.pattern,
    intensity:
      raw.intensity === 'subtle' || raw.intensity === 'balanced' || raw.intensity === 'strong'
        ? raw.intensity
        : current.intensity,
    color: raw.color === 'theme' || raw.color === 'neutral' ? raw.color : current.color,
    chat: typeof raw.chat === 'boolean' ? raw.chat : current.chat,
    directory: typeof raw.directory === 'boolean' ? raw.directory : current.directory,
    sidebar: typeof raw.sidebar === 'boolean' ? raw.sidebar : current.sidebar,
  }
}

export function normalizeAppearancePreferences(input: unknown): AppearancePreferences {
  return mergeAppearancePreferences(DEFAULT_APPEARANCE_PREFERENCES, input)
}

export function sameAppearancePreferences(
  a: AppearancePreferences,
  b: AppearancePreferences,
): boolean {
  return (
    a.pattern === b.pattern &&
    a.intensity === b.intensity &&
    a.color === b.color &&
    a.chat === b.chat &&
    a.directory === b.directory &&
    a.sidebar === b.sidebar
  )
}
