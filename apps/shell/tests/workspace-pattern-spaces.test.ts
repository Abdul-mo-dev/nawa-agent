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
  updateAppearancePreferences,
} from '../src/renderer/src/appearance/appearance-store'
import { FileList } from '../src/renderer/src/explorer/FileList'
import {
  DEFAULT_PREFERENCES,
  type Item,
  type Preferences,
} from '../src/renderer/src/explorer/model'
import { HomeScreen } from '../src/renderer/src/navigation/HomeScreen'
import { LocaleProvider } from '../src/renderer/src/locale'

vi.mock('../src/renderer/src/rag/RagStatus', () => ({
  useRagStatuses: () => ({ statuses: {} }),
  RagBadge: () => null,
}))
vi.mock('../src/renderer/src/analytics/AnalyticsStatus', () => ({
  useAnalyticsStatuses: () => ({ statuses: {} }),
  AnalyticsBadge: () => null,
}))

let host: HTMLDivElement
let root: Root
let width: number
let height: number
let preferences: AppearancePreferences
let changed: ((preferences: AppearancePreferences) => void) | undefined
const measurements = new Set<() => void>()

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  width = 650
  height = 600
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => height)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly measure: () => void) {}
      observe() {
        measurements.add(this.measure)
      }
      disconnect() {
        measurements.delete(this.measure)
      }
    },
  )
  preferences = { ...DEFAULT_APPEARANCE_PREFERENCES }
  window.aiOffice = {
    recents: async () => ({ entries: [], total: 0, totalAll: 0 }),
    starred: async () => ({ entries: [], total: 0, totalAll: 0 }),
    getAppearancePreferences: async () => ({ ...preferences }),
    setAppearancePreferences: async (patch: Partial<AppearancePreferences>) => {
      preferences = mergeAppearancePreferences(preferences, patch)
      changed?.(preferences)
      return { ...preferences }
    },
    onAppearancePreferencesChanged: (handler: (next: AppearancePreferences) => void) => {
      changed = handler
      return () => {
        changed = undefined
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
  measurements.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const files = (count: number): Item[] =>
  Array.from({ length: count }, (_, index) => ({
    path: `/work/file-${index}.txt`,
    name: `file-${index}.txt`,
    kind: 'file',
    ext: 'txt',
    mtimeMs: 1,
    sizeBytes: 24,
  }))

async function list(
  items: Item[],
  options: { decorate?: boolean; view?: Preferences['view'] } = {},
) {
  await act(async () =>
    root.render(
      createElement(FileList, {
        items,
        decorate: options.decorate ?? true,
        roots: [],
        selected: new Set<string>(),
        cutPaths: new Set<string>(),
        preferences: { ...DEFAULT_PREFERENCES, view: options.view ?? 'details' },
        locale: 'en-US',
        text: (key) => key,
        onSelect: vi.fn(),
        onSelectAll: vi.fn(),
        onOpen: vi.fn(),
        onContext: vi.fn(),
        onRename: vi.fn(),
        onDelete: vi.fn(),
        onSort: vi.fn(),
      }),
    ),
  )
}

const ornament = () => host.querySelector('[data-pattern-placement="directory"]')
const remainingSpace = () => host.querySelector<HTMLElement>('.ex-file-pattern-space')

describe('unused workspace decoration', () => {
  it('puts the pattern after a short details list and accounts for the scroll area padding', async () => {
    await list(files(2))
    const scroll = host.querySelector<HTMLElement>('.ex-file-scroll')!
    scroll.style.paddingTop = '8px'
    scroll.style.paddingBottom = '6px'
    act(() => measurements.forEach((measure) => measure()))

    expect(host.querySelectorAll('.ex-file-row')).toHaveLength(2)
    expect(ornament()).not.toBeNull()
    expect(remainingSpace()!.style.blockSize).toBe('502px')
    expect(scroll.lastElementChild).toBe(remainingSpace())
    expect(remainingSpace()!.querySelector('[role="row"]')).toBeNull()
    expect(host.querySelector('[role="grid"]')!.getAttribute('aria-rowcount')).toBe('3')
  })

  it('recalculates spare tile space after resizing and removes it when the rows fill the viewport', async () => {
    width = 340
    await list(files(3), { view: 'tiles' })
    expect(host.querySelectorAll('.ex-tile')).toHaveLength(3)
    expect(remainingSpace()!.style.blockSize).toBe('220px')

    height = 300
    act(() => measurements.forEach((measure) => measure()))
    expect(remainingSpace()).toBeNull()
    expect(ornament()).toBeNull()
    expect(host.querySelectorAll('.ex-tile')).toHaveLength(3)

    width = 650
    act(() => measurements.forEach((measure) => measure()))
    expect(remainingSpace()!.style.blockSize).toBe('110px')
    expect(ornament()).not.toBeNull()
  })

  it('preserves list virtualization and keeps search or recent-result lists undecorated', async () => {
    await list(files(10000))
    expect(remainingSpace()).toBeNull()
    expect(host.querySelectorAll('.ex-file-row').length).toBeLessThan(30)
    expect(host.querySelector('[role="grid"]')!.getAttribute('aria-rowcount')).toBe('10001')

    await list(files(1), { decorate: false })
    expect(remainingSpace()).toBeNull()
    expect(host.querySelectorAll('.ex-file-row')).toHaveLength(1)
    await list(files(1))
    expect(ornament()).not.toBeNull()
  })

  it('shows Home decoration outside its actions and honors the shared workspace preference', async () => {
    const onFolder = vi.fn()
    await act(async () =>
      root.render(
        createElement(
          LocaleProvider,
          { initial: 'en' },
          createElement(HomeScreen, {
            sessions: [],
            revision: 1,
            busy: false,
            onFolder,
            onNewDocument: vi.fn(),
            onBrowse: vi.fn(),
            onFile: vi.fn(),
            onAgent: vi.fn(),
            onFiles: vi.fn(),
          }),
        ),
      ),
    )
    expect(ornament()).not.toBeNull()
    expect(ornament()!.closest('.ex-home-content')).toBeNull()
    expect(host.querySelector('.ex-home-screen')!.lastElementChild!.contains(ornament())).toBe(true)
    await act(async () => host.querySelector<HTMLButtonElement>('.ex-home-actions button')!.click())
    expect(onFolder).toHaveBeenCalledOnce()

    await act(async () => {
      await updateAppearancePreferences({ directory: false })
    })
    expect(ornament()).toBeNull()
    expect(host.querySelector('.ex-home-actions')).not.toBeNull()
    await act(async () => {
      await updateAppearancePreferences({ directory: true, pattern: 'floral' })
    })
    expect(ornament()!.getAttribute('data-pattern-style')).toBe('floral')
  })
})
