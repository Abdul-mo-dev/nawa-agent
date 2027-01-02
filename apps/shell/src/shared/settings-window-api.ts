export const SETTINGS_SECTIONS = [
  'general',
  'appearance',
  'aiModel',
  'aiMedia',
  'chat',
  'knowledge',
  'connections',
  'integrations',
  'privacy',
  'about',
] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]
export const SETTINGS_BLOCKS = ['image', 'analysis', 'video', 'search', 'rerank'] as const
export type SettingsBlock = (typeof SETTINGS_BLOCKS)[number]
export interface SettingsTarget {
  section: SettingsSection
  block?: SettingsBlock
}
export interface SettingsWindowState {
  busy: boolean
  dirty: boolean
  section: SettingsSection
}
export interface SettingsCloseRequest {
  id: number
  reason: 'close' | 'quit'
}
export interface SettingsWindowApi {
  /** Omit target to focus the existing window without changing its selected tab. */
  open(target?: SettingsTarget): Promise<void>
  getState(): Promise<{ target: SettingsTarget }>
  updateState(state: SettingsWindowState): Promise<void>
  /** Called only after the renderer's unsaved-change guard accepts closing. */
  close(requestId?: number): Promise<void>
  cancelClose(requestId: number): Promise<void>
  onTarget(handler: (target: SettingsTarget) => void): () => void
  onCloseRequested(handler: (request: SettingsCloseRequest) => void): () => void
}
export const SETTINGS_WINDOW_CHANNEL = 'nawa:settings-window'
export const SETTINGS_WINDOW_TARGET = 'nawa:settings-window:target'
export const SETTINGS_WINDOW_CLOSE = 'nawa:settings-window:close-requested'

export function parseSettingsTarget(value: unknown): SettingsTarget | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const input = value as Record<string, unknown>
  if (
    Object.keys(input).some((key) => key !== 'section' && key !== 'block') ||
    !SETTINGS_SECTIONS.includes(input.section as SettingsSection)
  )
    return null
  if (
    input.block !== undefined &&
    (input.section !== 'aiMedia' || !SETTINGS_BLOCKS.includes(input.block as SettingsBlock))
  )
    return null
  return {
    section: input.section as SettingsSection,
    ...(input.block === undefined ? {} : { block: input.block as SettingsBlock }),
  }
}

export function isSettingsWindowLocation(hash: string): boolean {
  return hash === '#settings' || hash.startsWith('#settings?')
}

export function settingsTargetFromHash(hash: string): SettingsTarget {
  const query = new URLSearchParams(hash.split('?')[1] ?? '')
  return (
    parseSettingsTarget({
      section: query.get('section') ?? 'general',
      ...(query.has('block') ? { block: query.get('block') } : {}),
    }) ?? { section: 'general' }
  )
}

declare global {
  interface Window {
    nawaSettingsWindow?: SettingsWindowApi
  }
}
