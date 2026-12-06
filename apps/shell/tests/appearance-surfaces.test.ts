/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HomeApi } from '../src/shared/home-api'
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  mergeAppearancePreferences,
  type AppearancePreferences,
} from '../src/shared/appearance-preferences'
import {
  appearanceStore,
  initializeAppearancePreferences,
  updateAppearancePreferences,
} from '../src/renderer/src/appearance/appearance-store'
import { EmptySpacePattern } from '../src/renderer/src/appearance/EmptySpacePattern'
import { ChatEmpty, UniversalChatPanel } from '../src/renderer/src/chat/UniversalChatPanel'

let host: HTMLDivElement
let root: Root
let preferences: AppearancePreferences
let receiveChange: ((next: AppearancePreferences) => void) | undefined

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  preferences = { ...DEFAULT_APPEARANCE_PREFERENCES }
  window.aiOffice = {
    getAppearancePreferences: async () => ({ ...preferences }),
    setAppearancePreferences: async (patch: Partial<AppearancePreferences>) => {
      preferences = mergeAppearancePreferences(preferences, patch)
      receiveChange?.(preferences)
      return { ...preferences }
    },
    onAppearancePreferencesChanged: (handler: (next: AppearancePreferences) => void) => {
      receiveChange = handler
      return () => {
        receiveChange = undefined
      }
    },
  } as unknown as HomeApi
  await initializeAppearancePreferences()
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

function panel(runtime: 'agent' | 'workspace', empty: boolean, patterns = true) {
  return createElement(
    UniversalChatPanel,
    {
      key: runtime,
      label: runtime,
      runtime,
      empty,
      patterns,
      footer: createElement('textarea', { 'aria-label': `${runtime} message` }),
    },
    empty ? createElement(ChatEmpty) : createElement('p', null, 'A conversation is underway.'),
  )
}

async function change(patch: Partial<AppearancePreferences>) {
  await act(async () => {
    await updateAppearancePreferences(patch)
  })
}

describe('shared decorative surfaces', () => {
  it('updates the same pattern in both chat modes and honors the shared chat switch', async () => {
    act(() => root.render([panel('agent', true), panel('workspace', true)]))
    const ornaments = () => [
      ...host.querySelectorAll<HTMLElement>('[data-pattern-placement="chat"]'),
    ]
    expect(ornaments()).toHaveLength(2)
    expect(ornaments().map((node) => node.dataset.patternStyle)).toEqual(['arabesque', 'arabesque'])

    await change({ pattern: 'floral' })
    expect(ornaments().map((node) => node.dataset.patternStyle)).toEqual(['floral', 'floral'])

    await change({ chat: false })
    expect(ornaments()).toHaveLength(0)
    expect(host.querySelectorAll('textarea')).toHaveLength(2)
    expect(host.textContent).toContain('Ask Nawa')
  })

  it('moves decoration to the remainder after content without changing the empty other mode', () => {
    act(() => root.render([panel('agent', true), panel('workspace', true)]))
    act(() => root.render([panel('agent', false), panel('workspace', true)]))
    const agentPattern = host.querySelector<HTMLElement>('.pi-chat [data-pattern-placement="chat"]')
    const workspacePattern = host.querySelector<HTMLElement>(
      '[aria-label="workspace"] [data-pattern-placement="chat"]',
    )
    expect(agentPattern?.dataset.active).toBe('false')
    expect(workspacePattern?.dataset.active).toBe('true')
    expect(agentPattern?.getAttribute('aria-hidden')).toBe('true')
    const remainder = host.querySelector<HTMLElement>(
      '.pi-chat .nawa-pattern-blank-space [data-pattern-placement="chat"]',
    )
    expect(remainder?.dataset.active).toBe('true')
    expect(remainder?.closest('[role="log"]')?.lastElementChild).toBe(remainder?.parentElement)
    expect(remainder?.parentElement?.previousElementSibling?.textContent).toBe(
      'A conversation is underway.',
    )
    expect(host.querySelector('[aria-label="workspace"] .nawa-pattern-blank-space')).toBeNull()
    expect(host.textContent).toContain('A conversation is underway.')
    expect(host.querySelector('.ws-chat-footer [data-pattern-placement]')).toBeNull()
  })

  it('uses one live preference for short-conversation remainder in both modes and never decorates the composer', async () => {
    act(() => root.render([panel('agent', false), panel('workspace', false)]))
    const remainders = () => [
      ...host.querySelectorAll<HTMLElement>(
        '.nawa-pattern-blank-space [data-pattern-placement="chat"]',
      ),
    ]
    const textareas = [...host.querySelectorAll('textarea')]
    expect(remainders()).toHaveLength(2)
    for (const ornament of remainders()) {
      expect(ornament.dataset.active).toBe('true')
      expect(ornament.closest('[role="log"]')?.lastElementChild).toBe(ornament.parentElement)
      expect(ornament.parentElement?.previousElementSibling?.textContent).toBe(
        'A conversation is underway.',
      )
      expect(ornament.parentElement?.getAttribute('aria-hidden')).toBe('true')
    }
    await change({ pattern: 'floral', intensity: 'strong' })
    expect(
      remainders().every(
        (node) => node.dataset.patternStyle === 'floral' && node.dataset.intensity === 'strong',
      ),
    ).toBe(true)
    await change({ chat: false })
    expect(remainders()).toHaveLength(0)
    expect(host.querySelectorAll('[data-pattern-placement]')).toHaveLength(0)
    await change({ chat: true, pattern: 'none' })
    expect(remainders()).toHaveLength(0)
    await change({ pattern: 'lattice' })
    expect(remainders()).toHaveLength(2)
    expect(remainders().every((node) => node.dataset.patternStyle === 'lattice')).toBe(true)
    expect([...host.querySelectorAll('textarea')]).toEqual(textareas)
    expect(host.querySelector('.ws-chat-footer [data-pattern-placement]')).toBeNull()
  })

  it.each([true, false])(
    'suppresses corner and remainder decoration when patterns are disabled (empty=%s)',
    (empty) => {
      act(() => root.render([panel('agent', empty, false), panel('workspace', empty, false)]))
      expect(host.querySelector('[data-pattern-placement]')).toBeNull()
      expect(host.querySelector('.nawa-pattern-blank-space')).toBeNull()
      expect(host.querySelectorAll('textarea')).toHaveLength(2)
      expect(host.textContent).toContain(empty ? 'Ask Nawa' : 'A conversation is underway.')
    },
  )

  it('applies None to every placement and restores only the enabled placements', async () => {
    act(() =>
      root.render(
        createElement(
          'div',
          null,
          createElement(EmptySpacePattern, { placement: 'chat' }),
          createElement(EmptySpacePattern, { placement: 'directory' }),
          createElement(EmptySpacePattern, { placement: 'sidebar' }),
        ),
      ),
    )
    const placements = () =>
      [...host.querySelectorAll<HTMLElement>('[data-pattern-placement]')].map(
        (node) => node.dataset.patternPlacement,
      )
    expect(placements()).toEqual(['chat', 'directory'])
    await change({ sidebar: true })
    expect(placements()).toEqual(['chat', 'directory', 'sidebar'])
    await change({ pattern: 'none' })
    expect(placements()).toEqual([])
    await change({ pattern: 'lattice', directory: false })
    expect(placements()).toEqual(['chat', 'sidebar'])
  })

  it('reflects a preference broadcast from another view in all mounted chat surfaces', () => {
    act(() => root.render([panel('agent', true), panel('workspace', true)]))
    act(() =>
      receiveChange?.({
        ...DEFAULT_APPEARANCE_PREFERENCES,
        pattern: 'lattice',
        intensity: 'strong',
      }),
    )
    const ornaments = [...host.querySelectorAll<HTMLElement>('[data-pattern-placement="chat"]')]
    expect(ornaments).toHaveLength(2)
    expect(ornaments.every((node) => node.dataset.patternStyle === 'lattice')).toBe(true)
    expect(ornaments.every((node) => node.getAttribute('aria-hidden') === 'true')).toBe(true)
  })
})
