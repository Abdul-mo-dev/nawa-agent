/** @vitest-environment jsdom */
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_AI_PANEL_PREFS } from '@nawa/ui'
import type { HomeApi } from '../src/shared/home-api'
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  mergeAppearancePreferences,
  type AppearancePreferences,
} from '../src/shared/appearance-preferences'
import { SettingsModal } from '../src/renderer/src/SettingsModal'
import { LocaleProvider } from '../src/renderer/src/locale'
import { appearanceStore } from '../src/renderer/src/appearance/appearance-store'

let host: HTMLDivElement
let root: Root
let saved: AppearancePreferences
let onPreferenceChanged: ((preferences: AppearancePreferences) => void) | undefined
const read = vi.fn<() => Promise<AppearancePreferences>>()
const write = vi.fn<(patch: Partial<AppearancePreferences>) => Promise<AppearancePreferences>>()

function SettingsHarness() {
  const [open, setOpen] = useState(true)
  return createElement(
    LocaleProvider,
    { initial: 'en' },
    createElement(
      'button',
      { onClick: () => setOpen(true), 'data-open-settings': true },
      'Open settings',
    ),
    open
      ? createElement(SettingsModal, {
          status: null,
          loggingOut: false,
          loginWaiting: false,
          loginUrl: null,
          urlCopied: false,
          onOpenLoginUrl: vi.fn(),
          onCopyLoginUrl: vi.fn(),
          onClose: () => setOpen(false),
          onLogin: vi.fn(),
          onLogout: vi.fn(),
          initialSection: 'about',
        })
      : null,
  )
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  saved = { ...DEFAULT_APPEARANCE_PREFERENCES }
  read.mockReset().mockImplementation(async () => ({ ...saved }))
  write.mockReset().mockImplementation(async (patch) => {
    saved = mergeAppearancePreferences(saved, patch)
    onPreferenceChanged?.(saved)
    return { ...saved }
  })
  window.aiOffice = {
    getTheme: async () => 'system',
    getDocumentTheme: async () => 'follow',
    getDefaultSaveDir: async () => '',
    getAnalyticsEnabled: async () => true,
    getAiPanelPrefs: async () => DEFAULT_AI_PANEL_PREFS,
    getUpdateChannel: async () => 'stable',
    getAppVersion: async () => '1.0.0',
    githubStars: async () => null,
    getAppearancePreferences: read,
    setAppearancePreferences: write,
    onAppearancePreferencesChanged: (handler: (preferences: AppearancePreferences) => void) => {
      onPreferenceChanged = handler
      return () => {
        onPreferenceChanged = undefined
      }
    },
  } as unknown as HomeApi
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  appearanceStore.dispose()
  vi.unstubAllGlobals()
})

async function click(element: HTMLElement) {
  await act(async () => {
    element.click()
  })
}

async function openAppearance() {
  const button = [...host.querySelectorAll<HTMLButtonElement>('.set-nav-item')].find(
    (button) => button.textContent === 'Appearance',
  )!
  await click(button)
}

async function open() {
  await act(async () => {
    root.render(createElement(SettingsHarness))
  })
  await openAppearance()
}

describe('Settings appearance integration', () => {
  it('shows Appearance and restores a saved choice after closing and reopening', async () => {
    await open()
    expect(host.querySelector('.set-nav-item.active')!.textContent).toBe('Appearance')
    expect(host.querySelector('.nawa-appearance-settings h4')!.textContent).toBe('Appearance')
    expect(host.querySelector<HTMLInputElement>('input[value="arabesque"]')!.checked).toBe(true)

    await click(host.querySelector('input[value="floral"]')!)
    expect(write).toHaveBeenLastCalledWith({ pattern: 'floral' })
    expect(saved.pattern).toBe('floral')
    await click(host.querySelector('.set-close')!)
    expect(host.querySelector('.nawa-appearance-settings')).toBeNull()

    // Drop the renderer cache, as a fresh shell window would, to prove this uses
    // the stored preference instead of merely retaining the old settings tree.
    appearanceStore.dispose()
    await click(host.querySelector('[data-open-settings]')!)
    await openAppearance()
    expect(read).toHaveBeenCalledTimes(2)
    expect(host.querySelector<HTMLInputElement>('input[value="floral"]')!.checked).toBe(true)
    expect(host.querySelector<HTMLInputElement>('input[value="arabesque"]')!.checked).toBe(false)
  })

  it('retains focus and the latest selection while rapid radio changes are saved', async () => {
    let rejectFirst!: (error: Error) => void
    write.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectFirst = reject
        }),
    )
    await open()
    const floral = host.querySelector<HTMLInputElement>('input[value="floral"]')!
    floral.focus()
    await click(floral)
    expect(document.activeElement).toBe(floral)
    expect(floral.matches(':disabled')).toBe(false)
    const lattice = host.querySelector<HTMLInputElement>('input[value="lattice"]')!
    lattice.focus()
    await click(lattice)
    expect(lattice.checked).toBe(true)
    expect(document.activeElement).toBe(lattice)

    await act(async () => {
      rejectFirst(new Error('transient write error'))
    })
    expect(write).toHaveBeenNthCalledWith(2, { pattern: 'lattice' })
    expect(saved.pattern).toBe('lattice')
    expect(lattice.checked).toBe(true)
    expect(host.querySelector('.nawa-appearance-error')).toBeNull()
    expect(document.activeElement).toBe(lattice)
  })

  it('keeps an unrelated failed change visible until it is retried', async () => {
    write.mockRejectedValueOnce(new Error('disk unavailable'))
    await open()
    await click(host.querySelector('input[value="floral"]')!)
    expect(host.querySelector('.nawa-appearance-error')).not.toBeNull()

    await act(async () => {
      const intensity = host.querySelector<HTMLSelectElement>('.nawa-appearance-select select')!
      intensity.value = 'strong'
      intensity.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(saved.intensity).toBe('strong')
    expect(host.querySelector('.nawa-appearance-error')).not.toBeNull()
    expect(host.querySelector('.nawa-appearance-status')!.textContent).not.toContain('saved')
    await click(host.querySelector('.nawa-appearance-error button')!)
    expect(write).toHaveBeenLastCalledWith({ pattern: 'floral' })
    expect(saved).toEqual({
      ...DEFAULT_APPEARANCE_PREFERENCES,
      intensity: 'strong',
      pattern: 'floral',
    })
    expect(host.querySelector('.nawa-appearance-error')).toBeNull()
  })
})
