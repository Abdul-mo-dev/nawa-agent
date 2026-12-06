/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TabBar } from '../src/renderer/src/TabBar'
import { LocaleProvider } from '../src/renderer/src/locale'
import type { TabsApi, TabSummary } from '../src/shared/tabs-api'

let host: HTMLDivElement, root: ReturnType<typeof createRoot>
let tabs: TabSummary[], changed: ((tabs: TabSummary[]) => void) | undefined
const activate = vi.fn(async (id: string) => {
  tabs = tabs.map((tab) => ({ ...tab, active: tab.id === id }))
  changed?.(tabs)
})
const showMenu = vi.fn(async () => {})
const renameFile = vi.fn(async () => ({ ok: true }))
const key = (element: Element, value: string) =>
  act(() => element.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true })))

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.clearAllMocks()
  tabs = [
    { id: 'home', kind: 'home', title: 'Nawa', active: true, closable: false },
    {
      id: 'first',
      kind: 'markdown',
      title: 'First.md',
      filePath: 'C:\\Files\\First.md',
      active: false,
      closable: true,
    },
    {
      id: 'second',
      kind: 'markdown',
      title: 'Second.md',
      filePath: 'C:\\Files\\Second.md',
      active: false,
      closable: true,
    },
  ]
  vi.stubGlobal('aiOfficeTabs', {
    list: async () => tabs,
    onChanged: (listener: (tabs: TabSummary[]) => void) => {
      changed = listener
      return () => {
        changed = undefined
      }
    },
    activate,
    showMenu,
  } as unknown as TabsApi)
  vi.stubGlobal('aiOffice', { renameFile })
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
})

it.each(['en', 'ar'] as const)(
  'keeps icon tabs identifiable and keyboard switchable in %s',
  async (lang) => {
    await act(async () =>
      root.render(
        createElement(LocaleProvider, { initial: lang, children: createElement(TabBar) }),
      ),
    )
    const documentTabs = host.querySelectorAll<HTMLElement>('.tab-document')
    const brand = host.querySelector<HTMLElement>('.tab-bar [data-testid="shell-window-brand"]')!
    expect(brand.getAttribute('aria-label')).toBe('Nawa')
    expect(brand.querySelector('.nawa-icon')).not.toBeNull()
    expect(documentTabs).toHaveLength(2)
    expect(documentTabs[0].getAttribute('aria-label')).toBe('First.md')
    expect(documentTabs[0].title).toBe('C:\\Files\\First.md')
    expect(documentTabs[0].querySelector('.tab-title')).toBeNull()
    const home = host.querySelector<HTMLElement>('.tab-home')!
    home.focus()
    key(home, lang === 'ar' ? 'ArrowLeft' : 'ArrowRight')
    expect(activate).toHaveBeenLastCalledWith('first')
    expect(document.activeElement).toBe(documentTabs[0])
    expect(documentTabs[0].getAttribute('aria-selected')).toBe('true')
    key(documentTabs[0], 'End')
    expect(activate).toHaveBeenLastCalledWith('second')
    expect(document.activeElement).toBe(documentTabs[1])
    act(() => host.querySelector<HTMLButtonElement>('.tab-overflow-btn')!.click())
    expect(showMenu).toHaveBeenCalledOnce()
  },
)

it('keeps inline rename available from the compact file tab with F2', async () => {
  await act(async () => root.render(createElement(TabBar)))
  const file = host.querySelector<HTMLElement>('.tab-document')!
  key(file, 'F2')
  const input = file.querySelector<HTMLInputElement>('.tab-rename-input')!
  expect(input.value).toBe('First.md')
  expect(file.classList.contains('tab-renaming')).toBe(true)
  expect(document.activeElement).toBe(input)
  key(input, 'Escape')
  expect(file.querySelector('.tab-rename-input')).toBeNull()
  expect(renameFile).not.toHaveBeenCalled()
})
