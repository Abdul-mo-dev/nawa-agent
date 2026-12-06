/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  type AppearancePreferences,
} from '../src/shared/appearance-preferences'
import { AppearanceSettings } from '../src/renderer/src/appearance/AppearanceSettings'
import { LocaleProvider } from '../src/renderer/src/locale'
import type { Lang } from '@nawa/i18n'

let preferences: AppearancePreferences
const listeners = new Set<() => void>()
const persist = vi.fn<(patch: Partial<AppearancePreferences>) => Promise<void>>()
const update = vi.fn(async (patch: Partial<AppearancePreferences>) => {
  const previous = preferences
  preferences = { ...preferences, ...patch }
  listeners.forEach((listener) => listener())
  try {
    await persist(patch)
    return preferences
  } catch (error) {
    preferences = previous
    listeners.forEach((listener) => listener())
    throw error
  }
})

vi.mock('../src/renderer/src/appearance/appearance-store', async () => {
  const { useSyncExternalStore } = await import('react')
  return {
    useAppearancePreferences: () =>
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        () => preferences,
      ),
    updateAppearancePreferences: (patch: Partial<AppearancePreferences>) => update(patch),
  }
})

;(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  preferences = { ...DEFAULT_APPEARANCE_PREFERENCES }
  persist.mockReset().mockResolvedValue(undefined)
  update.mockClear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  listeners.clear()
})

async function open(lang: Lang = 'en') {
  await act(async () => {
    root.render(createElement(LocaleProvider, { initial: lang }, createElement(AppearanceSettings)))
  })
}

async function click(selector: string) {
  await act(async () => {
    host.querySelector<HTMLElement>(selector)!.click()
  })
}

async function chooseSelect(index: number, value: string) {
  await act(async () => {
    const select = host.querySelectorAll('select')[index]
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

const preview = (placement: string) => host.querySelector(`[data-placement="${placement}"] svg`)

describe('appearance settings', () => {
  it('previews the default shared chat and directory treatment, with an optional sidebar', async () => {
    await open()
    expect(host.querySelector<HTMLInputElement>('input[value="arabesque"]')!.checked).toBe(true)
    expect(preview('chat')).not.toBeNull()
    expect(preview('directory')).not.toBeNull()
    expect(preview('sidebar')).toBeNull()

    await click('input[value="floral"]')
    expect(update).toHaveBeenLastCalledWith({ pattern: 'floral' })
    expect(host.querySelector<HTMLInputElement>('input[value="floral"]')!.checked).toBe(true)
    expect(host.querySelector('[role="status"]')!.textContent).toBe('Appearance saved.')
  })

  it('turns all decorations off without losing the previous placement choices', async () => {
    await open()
    await click('input[value="none"]')
    expect(host.querySelectorAll('.nawa-appearance-preview-panels svg')).toHaveLength(0)
    expect(host.querySelector('select')!.matches(':disabled')).toBe(true)
    expect(host.querySelector('input[value="floral"]')!.matches(':disabled')).toBe(false)
    expect(host.querySelector<HTMLButtonElement>('.nawa-appearance-actions button')!.disabled).toBe(
      false,
    )
    expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true)
    expect(host.textContent).toContain('Patterns are off.')

    await click('input[value="lattice"]')
    expect(host.querySelector('select')!.matches(':disabled')).toBe(false)
    expect(preview('chat')).not.toBeNull()
    expect(preview('directory')).not.toBeNull()
    expect(preview('sidebar')).toBeNull()
  })

  it('updates preview intensity, color and placement independently', async () => {
    await open()
    await chooseSelect(0, 'strong')
    expect(update).toHaveBeenLastCalledWith({ intensity: 'strong' })
    expect(host.querySelector('.nawa-appearance-preview')!.getAttribute('data-intensity')).toBe(
      'strong',
    )
    await chooseSelect(1, 'neutral')
    expect(update).toHaveBeenLastCalledWith({ color: 'neutral' })
    expect(host.querySelector('.nawa-appearance-preview')!.getAttribute('data-color')).toBe(
      'neutral',
    )

    await act(async () => {
      host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[2].click()
    })
    expect(update).toHaveBeenLastCalledWith({ sidebar: true })
    expect(preview('sidebar')).not.toBeNull()
    await act(async () => {
      host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0].click()
    })
    expect(update).toHaveBeenLastCalledWith({ chat: false })
    expect(preview('chat')).toBeNull()
    expect(preview('directory')).not.toBeNull()
  })

  it('keeps a failed save visible and retries the same change', async () => {
    persist.mockRejectedValueOnce(new Error('disk full'))
    await open()
    await click('input[value="floral"]')
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('Could not save')
    expect(host.querySelector<HTMLInputElement>('input[value="arabesque"]')!.checked).toBe(true)
    await click('[role="alert"] button')
    expect(update).toHaveBeenNthCalledWith(1, { pattern: 'floral' })
    expect(update).toHaveBeenNthCalledWith(2, { pattern: 'floral' })
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.querySelector<HTMLInputElement>('input[value="floral"]')!.checked).toBe(true)
  })

  it('shows pending persistence while the live preview already reflects the choice', async () => {
    let resolveSave!: () => void
    persist.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve
        }),
    )
    await open()
    const radio = host.querySelector<HTMLInputElement>('input[value="lattice"]')!
    radio.focus()
    await click('input[value="lattice"]')
    expect(host.querySelector<HTMLInputElement>('input[value="lattice"]')!.checked).toBe(true)
    expect(host.querySelector('[role="status"]')!.textContent).toBe('Saving appearance…')
    expect(radio.matches(':disabled')).toBe(false)
    expect(document.activeElement).toBe(radio)
    await act(async () => {
      resolveSave()
    })
    expect(host.querySelector('input')!.matches(':disabled')).toBe(false)
  })

  it('restores all recommended settings together', async () => {
    preferences = {
      pattern: 'none',
      intensity: 'strong',
      color: 'neutral',
      chat: false,
      directory: false,
      sidebar: true,
    }
    await open()
    await click('.nawa-appearance-actions button')
    expect(update).toHaveBeenLastCalledWith(DEFAULT_APPEARANCE_PREFERENCES)
    expect(preferences).toEqual(DEFAULT_APPEARANCE_PREFERENCES)
  })

  it.each([
    ['ar', 'rtl', 'المظهر', 'أرابيسك هندسي'],
    ['ja', 'ltr', '外観', '幾何学アラベスク'],
  ] as const)(
    'localizes controls for %s and preserves native form accessibility',
    async (lang, direction, heading, pattern) => {
      await open(lang)
      expect(host.querySelector('section')!.getAttribute('dir')).toBe(direction)
      expect(host.querySelector('h4')!.textContent).toBe(heading)
      expect(
        host.querySelector('input[value="arabesque"]')!.closest('label')!.textContent,
      ).toContain(pattern)
      expect(host.querySelectorAll('input[type="radio"]')).toHaveLength(4)
      expect(host.querySelectorAll('select')).toHaveLength(2)
      expect([...host.querySelectorAll('select')].every((select) => select.closest('label'))).toBe(
        true,
      )
      expect(
        [...host.querySelectorAll('svg')].every(
          (svg) => svg.getAttribute('aria-hidden') === 'true',
        ),
      ).toBe(true)
    },
  )
})
