/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TabBar } from '../src/renderer/src/TabBar'
import { LocaleProvider, useI18n } from '../src/renderer/src/locale'
import type { TabsApi, TabSummary } from '../src/shared/tabs-api'

let host: HTMLDivElement, root: ReturnType<typeof createRoot>
let tabs: TabSummary[], changed: ((tabs: TabSummary[]) => void) | undefined
let dockPreview: ((preview: { x: number } | null) => void) | undefined
const reportDockIndex = vi.fn()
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
    onDockPreview: (listener: (preview: { x: number } | null) => void) => {
      dockPreview = listener
      return () => {
        dockPreview = undefined
      }
    },
    reportDockIndex,
  } as unknown as TabsApi)
  vi.stubGlobal('aiOffice', { renameFile, setLanguage: vi.fn(async () => {}) })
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

it.each(['en', 'ja', 'ar'] as const)(
  'keeps document names visible and keyboard switchable without duplicating Chat in %s',
  async (lang) => {
    await act(async () =>
      root.render(
        createElement(LocaleProvider, { initial: lang, children: createElement(TabBar) }),
      ),
    )
    const documentTabs = host.querySelectorAll<HTMLElement>('.tab-document')
    expect(host.querySelector('.tab-bar [data-testid="shell-window-brand"]')).toBeNull()
    expect(documentTabs).toHaveLength(2)
    expect(documentTabs[0].getAttribute('aria-label')).toBe('First.md')
    expect(documentTabs[0].title).toBe('C:\\Files\\First.md')
    expect(documentTabs[0].querySelector('.tab-title')?.textContent).toBe('First.md')
    expect(documentTabs[1].querySelector('.tab-title')?.textContent).toBe('Second.md')
    expect(host.querySelector('.tab-home')).toBeNull()
    expect(documentTabs[0].tabIndex).toBe(0)
    documentTabs[0].focus()
    key(documentTabs[0], 'Enter')
    expect(activate).toHaveBeenLastCalledWith('first')
    expect(document.activeElement).toBe(documentTabs[0])
    expect(documentTabs[0].getAttribute('aria-selected')).toBe('true')
    key(documentTabs[0], lang === 'ar' ? 'ArrowLeft' : 'ArrowRight')
    expect(activate).toHaveBeenLastCalledWith('second')
    expect(document.activeElement).toBe(documentTabs[1])
    act(() => host.querySelector<HTMLButtonElement>('.tab-overflow-btn')!.click())
    expect(showMenu).toHaveBeenCalledOnce()
  },
)

it('navigates between the scheduler and settings and closes only the selected tab', async () => {
  const onActivate = vi.fn(),
    onClose = vi.fn(),
    settings = vi.fn()
  await act(async () =>
    root.render(
      createElement(TabBar, {
        schedulerTab: { active: true, label: 'Task Scheduler', onActivate, onClose },
        settingsTab: { active: false, onActivate: settings, onClose: vi.fn() },
      }),
    ),
  )
  const tab = host.querySelector<HTMLElement>('[data-testid="shell-scheduler-tab"]')!
  expect(tab.getAttribute('aria-selected')).toBe('true')
  key(tab, 'ArrowRight')
  expect(settings).toHaveBeenCalledOnce()
  key(host.querySelector<HTMLElement>('[data-testid="shell-settings-tab"]')!, 'ArrowLeft')
  expect(onActivate).toHaveBeenCalledOnce()
  act(() => tab.querySelector('button')!.click())
  expect(onClose).toHaveBeenCalledOnce()
})

it('includes the Settings tab in keyboard navigation and routes its close action locally', async () => {
  const onActivate = vi.fn()
  const onClose = vi.fn()
  await act(async () =>
    root.render(createElement(TabBar, { settingsTab: { active: true, onActivate, onClose } })),
  )
  const settings = host.querySelector<HTMLElement>('[data-testid="shell-settings-tab"]')!
  const documentTabs = host.querySelectorAll<HTMLElement>('.tab-document')
  expect(settings.getAttribute('aria-selected')).toBe('true')
  expect(documentTabs[1].getAttribute('aria-selected')).toBe('false')
  key(settings, 'ArrowLeft')
  expect(activate).toHaveBeenLastCalledWith('second')
  expect(document.activeElement).toBe(documentTabs[1])
  key(documentTabs[1], 'ArrowRight')
  expect(onActivate).toHaveBeenCalledOnce()
  expect(document.activeElement).toBe(settings)
  act(() => settings.querySelector<HTMLButtonElement>('.tab-close')!.click())
  expect(onClose).toHaveBeenCalledOnce()
})

it('includes the General Agent tab in keyboard navigation and routes its close action', async () => {
  const onActivate = vi.fn(),
    onClose = vi.fn(),
    settings = vi.fn()
  await act(async () =>
    root.render(
      createElement(TabBar, {
        agentTab: { active: true, label: 'General agent', onActivate, onClose },
        settingsTab: { active: false, onActivate: settings, onClose: vi.fn() },
      }),
    ),
  )
  const agent = host.querySelector<HTMLElement>('[data-testid="shell-agent-tab"]')!
  expect(agent.getAttribute('aria-selected')).toBe('true')
  expect(agent.getAttribute('aria-label')).toBe('General agent')
  expect(agent.getAttribute('aria-controls')).toBe('shell-agent-page')
  expect(agent.querySelector('.tab-title')?.textContent).toBe('General agent')
  key(agent, 'ArrowRight')
  expect(settings).toHaveBeenCalledOnce()
  key(agent, 'Enter')
  expect(onActivate).toHaveBeenCalledOnce()
  act(() => agent.querySelector<HTMLButtonElement>('.tab-close')!.click())
  expect(onClose).toHaveBeenCalledOnce()
})

it('keeps inline rename available from the file tab with F2', async () => {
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

it('uses the current language when docking beside a single visible document', async () => {
  tabs = tabs.slice(0, 2)
  let changeLanguage!: (lang: 'en' | 'ar') => void
  function Driver() {
    changeLanguage = useI18n().setLang
    return createElement(TabBar)
  }
  await act(async () =>
    root.render(createElement(LocaleProvider, { initial: 'en', children: createElement(Driver) })),
  )
  const strip = host.querySelector<HTMLElement>('.tab-strip')!
  const document = host.querySelector<HTMLElement>('.tab-document')!
  strip.getBoundingClientRect = () => new DOMRect(10, 0, 440, 40)
  document.getBoundingClientRect = () => new DOMRect(230, 6, 120, 34)
  await act(async () => changeLanguage('ar'))
  act(() => dockPreview?.({ x: 330 }))
  expect(reportDockIndex).toHaveBeenLastCalledWith(1)
  act(() => dockPreview?.({ x: 250 }))
  expect(reportDockIndex).toHaveBeenLastCalledWith(2)
})

it('places the docking marker at the leading edge of an empty Arabic strip', async () => {
  tabs = tabs.slice(0, 1)
  await act(async () =>
    root.render(createElement(LocaleProvider, { initial: 'ar', children: createElement(TabBar) })),
  )
  host.querySelector<HTMLElement>('.tab-strip')!.getBoundingClientRect = () =>
    new DOMRect(10, 0, 440, 40)
  act(() => dockPreview?.({ x: 300 }))
  expect(reportDockIndex).toHaveBeenLastCalledWith(1)
  expect(host.querySelector<HTMLElement>('.tab-dock-indicator')!.style.left).toBe('440px')
  expect(host.querySelector<HTMLButtonElement>('.tab-overflow-btn')!.hidden).toBe(true)
  expect(host.querySelector('.tab-strip .tab-new-btn')).toBeNull()
})
