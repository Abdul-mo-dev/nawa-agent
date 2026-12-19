/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { aiPanelPhysicalSide } from '../src/ai-panel-prefs'
import {
  aiPanelInitiallyOpen,
  rememberAiPanelOpen,
  applyAiPanelPrefs,
  aiPanelWidthAtPointer,
} from '../src/ai-panel-prefs-store'

afterEach(() => {
  document.documentElement.dir = 'ltr'
  applyAiPanelPrefs({})
  vi.unstubAllGlobals()
})

describe('AI panel side in the renderer', () => {
  it.each([
    ['left', 'ltr', 'left'],
    ['right', 'ltr', 'right'],
    ['left', 'rtl', 'right'],
    ['right', 'rtl', 'left'],
  ] as const)('mirrors saved %s placement in %s to the physical %s', (side, dir, physical) => {
    expect(aiPanelPhysicalSide(side, dir)).toBe(physical)
  })
  it('applies the default side on first paint even when preferences have not changed', () => {
    applyAiPanelPrefs({})
    delete document.documentElement.dataset.aiPanelSide
    applyAiPanelPrefs({})
    expect(document.documentElement.dataset.aiPanelSide).toBe('right')
  })

  it('moves the layout on a side-only update and restores the default', () => {
    applyAiPanelPrefs({ side: 'right' })
    expect(document.documentElement.dataset.aiPanelSide).toBe('right')
    applyAiPanelPrefs({ side: 'left' })
    expect(document.documentElement.dataset.aiPanelSide).not.toBe('right')
  })

  it('measures width inward from the selected window edge', () => {
    vi.stubGlobal('innerWidth', 1200)
    applyAiPanelPrefs({ side: 'left' })
    expect(aiPanelWidthAtPointer(350)).toBe(350)
    applyAiPanelPrefs({ side: 'right' })
    expect(aiPanelWidthAtPointer(850)).toBe(350)
    expect(aiPanelWidthAtPointer(750)).toBe(450)
  })

  it('uses the mirrored edge immediately after a language switch without changing saved placement', () => {
    vi.stubGlobal('innerWidth', 1200)
    applyAiPanelPrefs({ side: 'right' })
    document.documentElement.dir = 'rtl'
    expect(aiPanelWidthAtPointer(350)).toBe(350)
    expect(document.documentElement.dataset.aiPanelSide).toBe('right')
    document.documentElement.dir = 'ltr'
    expect(aiPanelWidthAtPointer(850)).toBe(350)
  })
})

describe('AI panel initial open state', () => {
  afterEach(() => localStorage.clear())

  it('follows the remembered per-app state while the setting is on', () => {
    applyAiPanelPrefs({ openInNewDocs: true })
    expect(aiPanelInitiallyOpen('k')).toBe(true)
    localStorage.setItem('k', '0')
    expect(aiPanelInitiallyOpen('k')).toBe(false)
  })

  it('starts collapsed regardless of the remembered state when off', () => {
    applyAiPanelPrefs({ openInNewDocs: false })
    localStorage.setItem('k', '1')
    expect(aiPanelInitiallyOpen('k')).toBe(false)
  })

  it('leaves the remembered state alone while off so turning it back on restores it', () => {
    applyAiPanelPrefs({ openInNewDocs: true })
    rememberAiPanelOpen('k', true)
    applyAiPanelPrefs({ openInNewDocs: false })
    rememberAiPanelOpen('k', false)
    applyAiPanelPrefs({ openInNewDocs: true })
    expect(aiPanelInitiallyOpen('k')).toBe(true)
    rememberAiPanelOpen('k', false)
    expect(aiPanelInitiallyOpen('k')).toBe(false)
  })
})
