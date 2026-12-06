import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppearancePreferencesService } from '../src/main/appearance-preferences'
import { readAppSettings, writeAppSetting } from '../src/main/app-settings'
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  mergeAppearancePreferences,
  normalizeAppearancePreferences,
} from '../src/shared/appearance-preferences'

let directory: string
let settingsPath: string
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'nawa-appearance-'))
  settingsPath = join(directory, 'app-settings.json')
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

describe('appearance preference validation', () => {
  it('defaults corrupt, absent and non-object settings without sharing mutable defaults', () => {
    for (const raw of [undefined, null, false, 0, 'floral', ['floral']]) {
      expect(normalizeAppearancePreferences(raw)).toEqual(DEFAULT_APPEARANCE_PREFERENCES)
    }
    const result = normalizeAppearancePreferences(undefined)
    result.pattern = 'none'
    expect(DEFAULT_APPEARANCE_PREFERENCES.pattern).toBe('arabesque')
  })

  it('preserves previous valid values when a partial patch contains malformed fields', () => {
    const current = normalizeAppearancePreferences({
      pattern: 'floral',
      intensity: 'strong',
      color: 'neutral',
      chat: false,
      directory: false,
      sidebar: true,
    })
    expect(
      mergeAppearancePreferences(current, {
        pattern: 'unknown',
        intensity: 10,
        color: 'blue',
        chat: 'true',
        directory: 0,
        sidebar: null,
      }),
    ).toEqual(current)
    expect(mergeAppearancePreferences(current, { pattern: 'none', sidebar: false })).toEqual({
      ...current,
      pattern: 'none',
      sidebar: false,
    })
  })
})

describe('durable appearance preferences', () => {
  it('persists every choice across service recreation and preserves unrelated app settings', () => {
    writeAppSetting(settingsPath, 'language', 'ar')
    const service = new AppearancePreferencesService(() => settingsPath)
    expect(service.get()).toEqual(DEFAULT_APPEARANCE_PREFERENCES)
    // Another setting can change while this service has a cached appearance value.
    writeAppSetting(settingsPath, 'theme', 'dark')
    const chosen = service.set({
      pattern: 'floral',
      intensity: 'balanced',
      color: 'neutral',
      chat: false,
      directory: true,
      sidebar: true,
    })
    expect(new AppearancePreferencesService(() => settingsPath).get()).toEqual(chosen)
    expect(readAppSettings(settingsPath)).toEqual({
      language: 'ar',
      theme: 'dark',
      appearancePreferences: chosen,
    })
    expect(service.set({ pattern: 'lattice' })).toEqual({ ...chosen, pattern: 'lattice' })
    expect(service.set({ pattern: 'none' })).toEqual({ ...chosen, pattern: 'none' })
    expect(service.set(DEFAULT_APPEARANCE_PREFERENCES)).toEqual(DEFAULT_APPEARANCE_PREFERENCES)
    expect(new AppearancePreferencesService(() => settingsPath).get()).toEqual(
      DEFAULT_APPEARANCE_PREFERENCES,
    )
  })

  it('keeps cached and stored values unchanged on failed replacement, then permits retry', () => {
    const service = new AppearancePreferencesService(() => settingsPath)
    const saved = service.set({ pattern: 'lattice', sidebar: true })
    const bytes = readFileSync(settingsPath, 'utf8')
    const backupPath = join(directory, 'saved.json')
    renameSync(settingsPath, backupPath)
    // A directory at the target forces a real rename failure on every platform.
    mkdirSync(settingsPath)
    expect(() => service.set({ pattern: 'none' })).toThrow()
    expect(service.get()).toEqual(saved)
    expect(readFileSync(backupPath, 'utf8')).toBe(bytes)
    expect(readdirSync(directory).some((name) => name.endsWith('.tmp'))).toBe(false)
    rmSync(settingsPath, { recursive: true })
    renameSync(backupPath, settingsPath)
    expect(service.set({ pattern: 'none' })).toEqual({ ...saved, pattern: 'none' })
    expect(new AppearancePreferencesService(() => settingsPath).get().pattern).toBe('none')
  })

  it('recovers invalid saved fields and does not expose mutable cached values', () => {
    writeFileSync(
      settingsPath,
      JSON.stringify({
        appearancePreferences: { pattern: 'floral', intensity: 'bad', chat: false },
      }),
    )
    const service = new AppearancePreferencesService(() => settingsPath)
    const expected = { ...DEFAULT_APPEARANCE_PREFERENCES, pattern: 'floral', chat: false }
    const read = service.get()
    expect(read).toEqual(expected)
    read.pattern = 'none'
    expect(service.get()).toEqual(expected)
    const saved = service.set({ color: 'neutral' })
    saved.pattern = 'none'
    expect(service.get()).toEqual({ ...expected, color: 'neutral' })
  })
})
