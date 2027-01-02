/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../src/renderer/src/locale'
import { WindowControls } from '../src/renderer/src/WindowControls'
import { TabBar } from '../src/renderer/src/TabBar'
import type { TabsApi } from '../src/shared/tabs-api'
import type { WindowControlsApi } from '../src/shared/window-controls-api'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>

function stubApi() {
  let publish: ((state: { maximized: boolean; fullscreen: boolean }) => void) | undefined
  const api: WindowControlsApi = {
    minimize: vi.fn(async () => {}),
    toggleMaximize: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    getState: vi.fn(async () => ({ maximized: false, fullscreen: false })),
    onStateChanged: vi.fn((handler) => {
      publish = handler
      return () => {
        publish = undefined
      }
    }),
  }
  vi.stubGlobal('nawaWindowControls', api)
  return { api, publish: (state: { maximized: boolean; fullscreen: boolean }) => publish?.(state) }
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  vi.stubGlobal('aiOffice', { setLanguage: vi.fn(async () => {}) })
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

describe('renderer window controls', () => {
  it.each([
    ['en', 'Minimize', 'Maximize', 'Close'],
    ['ja', '最小化', '最大化', '閉じる'],
    ['ar', 'تصغير', 'تكبير', 'إغلاق'],
  ] as const)(
    'renders localized controls and wires actions in %s',
    async (lang, min, max, close) => {
      const { api } = stubApi()
      await act(async () =>
        root.render(
          createElement(LocaleProvider, { initial: lang, children: createElement(WindowControls) }),
        ),
      )
      const buttons = host.querySelectorAll<HTMLButtonElement>('.window-control-btn')
      expect([...buttons].map((button) => button.getAttribute('aria-label'))).toEqual([
        min,
        max,
        close,
      ])
      await act(async () => buttons[0].click())
      expect(api.minimize).toHaveBeenCalledOnce()
      await act(async () => buttons[1].click())
      expect(api.toggleMaximize).toHaveBeenCalledOnce()
      await act(async () => buttons[2].click())
      expect(api.close).toHaveBeenCalledOnce()
    },
  )

  it('swaps the maximize icon for restore when the window is maximized', async () => {
    const { publish } = stubApi()
    await act(async () =>
      root.render(
        createElement(LocaleProvider, { initial: 'en', children: createElement(WindowControls) }),
      ),
    )
    const maximize = () => host.querySelector<HTMLButtonElement>('[data-testid="window-maximize"]')!
    expect(maximize().getAttribute('aria-label')).toBe('Maximize')
    await act(async () => publish({ maximized: true, fullscreen: false }))
    expect(maximize().getAttribute('aria-label')).toBe('Restore')
  })

  it('renders inside the tab strip after the tab actions so it mirrors at the inline end', async () => {
    stubApi()
    vi.stubGlobal('aiOfficeTabs', {
      list: async () => [
        { id: 'home', kind: 'home', title: 'Nawa', active: true, closable: false },
      ],
      onChanged: () => () => {},
      showNewMenu: async () => {},
      showMenu: async () => {},
      showAppMenu: async () => {},
    } as unknown as TabsApi)
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(),
    })
    await act(async () => root.render(createElement(TabBar)))
    const bar = host.querySelector('.tab-bar')!
    const controls = bar.querySelector('.window-controls')
    expect(controls).not.toBeNull()
    expect(bar.lastElementChild).toBe(controls)
    expect(bar.querySelector('.tab-bar-caption-spacer')).toBeNull()
  })

  it('renders nothing in a plain browser without the preload bridge', async () => {
    await act(async () =>
      root.render(
        createElement(LocaleProvider, { initial: 'ar', children: createElement(WindowControls) }),
      ),
    )
    expect(host.querySelector('.window-controls')).toBeNull()
  })
})
