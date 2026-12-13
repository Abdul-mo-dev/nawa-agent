/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyAiPanelPrefs, useEditorChatOpen } from '../src/ai-panel-prefs-store'
import { clampAiPanelWidth, useAiPanelWidth } from '../src/use-ai-panel-width'
import { AiPanelResizer } from '../src/AiPanelResizer'

function Panel({
  storageKey,
  grid = false,
  open = true,
}: {
  storageKey?: string
  grid?: boolean
  open?: boolean
}) {
  const panel = useAiPanelWidth(storageKey, open, grid ? 'sheet-grid' : 'dock')
  const { asideRef, resizing } = panel
  return createElement(
    'aside',
    { ref: asideRef, id: panel.panelId, 'data-resizing': String(resizing) },
    createElement(AiPanelResizer, { panel, lang: 'ar' }),
  )
}

let dock: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  document.documentElement.dir = 'ltr'
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('innerWidth', 1200)
  vi.spyOn(document.body, 'clientWidth', 'get').mockImplementation(() => window.innerWidth)
  vi.spyOn(document.body, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        left: 0,
        right: document.body.clientWidth,
        width: document.body.clientWidth,
      }) as DOMRect,
  )
  localStorage.clear()
  applyAiPanelPrefs({ side: 'left' })
  dock = document.createElement('div')
  dock.className = 'ai-dock'
  document.body.append(dock)
  root = createRoot(dock)
})

afterEach(() => {
  document.documentElement.dir = 'ltr'
  act(() => root.unmount())
  dock.remove()
  localStorage.clear()
  vi.restoreAllMocks()
  applyAiPanelPrefs({})
  vi.unstubAllGlobals()
})

it('restores the preferred width after a narrow viewport', () => {
  localStorage.setItem('test-panel-width', '600')
  act(() => root.render(createElement(Panel, { storageKey: 'test-panel-width' })))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('600px')

  vi.stubGlobal('innerWidth', 500)
  act(() => window.dispatchEvent(new Event('resize')))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('260px')

  vi.stubGlobal('innerWidth', 1200)
  act(() => window.dispatchEvent(new Event('resize')))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('600px')
  expect(localStorage.getItem('test-panel-width')).toBe('600')
})

it('resizes from the selected side and saves the width after drag', () => {
  applyAiPanelPrefs({ side: 'right' })
  act(() => root.render(createElement(Panel, { storageKey: 'test-panel-width' })))
  const handle = dock.querySelector('aside div') as HTMLDivElement
  handle.setPointerCapture = vi.fn()

  const down = new MouseEvent('pointerdown', { bubbles: true, clientX: 850 })
  Object.defineProperty(down, 'pointerId', { value: 1 })
  act(() => handle.dispatchEvent(down))
  act(() => window.dispatchEvent(new MouseEvent('pointermove', { clientX: 750 })))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('540px')
  expect(dock.querySelector('aside')?.getAttribute('data-resizing')).toBe('true')

  act(() => window.dispatchEvent(new Event('pointerup')))
  expect(localStorage.getItem('test-panel-width')).toBe('540')
  expect(dock.querySelector('aside')?.getAttribute('data-resizing')).toBe('false')
  expect(document.body.style.cursor).toBe('')
})

it('keeps every effective width within its available space, including a hidden viewport', () => {
  expect(clampAiPanelWidth(700, 440)).toBe(200)
  expect(clampAiPanelWidth(700, 320)).toBe(80)
  expect(clampAiPanelWidth(700, 240)).toBe(0)
  expect(clampAiPanelWidth(360, 0)).toBe(0)
  expect(clampAiPanelWidth(360, -100)).toBe(0)
  expect(clampAiPanelWidth(NaN, 0)).toBe(0)
})

it('resizes a preview dock offset from the window edge without jumping to the pointer position', () => {
  act(() => root.render(createElement(Panel, { storageKey: 'preview-panel-width' })))
  vi.spyOn(dock, 'getBoundingClientRect').mockReturnValue({
    width: 360,
    left: 240,
    right: 600,
  } as DOMRect)
  const handle = dock.querySelector('aside div') as HTMLDivElement
  handle.setPointerCapture = vi.fn()
  const down = new MouseEvent('pointerdown', { bubbles: true, clientX: 597 })
  Object.defineProperty(down, 'pointerId', { value: 1 })
  act(() => handle.dispatchEvent(down))
  act(() => window.dispatchEvent(new MouseEvent('pointermove', { clientX: 717 })))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('480px')
  act(() => window.dispatchEvent(new Event('pointerup')))
  expect(localStorage.getItem('preview-panel-width')).toBe('480')
})

it('limits preview width to its content area and restores the preference after that area widens', () => {
  let available = 800
  vi.spyOn(document.body, 'clientWidth', 'get').mockImplementation(() => available)
  localStorage.setItem('preview-panel-width', '600')
  act(() => root.render(createElement(Panel, { storageKey: 'preview-panel-width' })))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('560px')
  available = 500
  act(() => window.dispatchEvent(new Event('resize')))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('260px')
  available = 1200
  act(() => window.dispatchEvent(new Event('resize')))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('600px')
  expect(localStorage.getItem('preview-panel-width')).toBe('600')
})

it.each(['left', 'right'] as const)(
  'supports accessible keyboard resizing on the %s side',
  (side) => {
    applyAiPanelPrefs({ side })
    act(() => root.render(createElement(Panel, { storageKey: 'keyboard-width' })))
    const handle = dock.querySelector('[role="separator"]') as HTMLDivElement
    expect(handle.tabIndex).toBe(0)
    expect(handle.getAttribute('aria-label')).toContain('عرض')
    expect(handle.getAttribute('aria-controls')).toBe(dock.querySelector('aside')!.id)
    const press = (key: string) =>
      act(() => handle.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })))
    press('ArrowRight')
    expect(handle.getAttribute('aria-valuenow')).toBe(side === 'right' ? '430' : '450')
    press('End')
    expect(handle.getAttribute('aria-valuenow')).toBe('960')
    expect(handle.getAttribute('aria-valuemax')).toBe('960')
    press('Home')
    expect(handle.getAttribute('aria-valuenow')).toBe('280')
    expect(localStorage.getItem('keyboard-width')).toBe('280')
  },
)

it('uses the same keyboard behavior and available-width bound in the spreadsheet grid', () => {
  dock.className = 'sheet-body'
  vi.spyOn(dock, 'clientWidth', 'get').mockReturnValue(800)
  act(() => root.render(createElement(Panel, { storageKey: 'grid-width', grid: true })))
  const handle = dock.querySelector('[role="separator"]') as HTMLDivElement
  act(() => handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })))
  expect(dock.style.getPropertyValue('--copilot-width')).toBe('560px')
  expect(handle.getAttribute('aria-valuemax')).toBe('560')
})

it.each([false, true])(
  'resizes the mirrored panel after a live direction change (sheet grid: %s)',
  (grid) => {
    if (grid) {
      dock.className = 'sheet-body'
      vi.spyOn(dock, 'clientWidth', 'get').mockImplementation(() => window.innerWidth)
    }
    act(() => root.render(createElement(Panel, { storageKey: 'mirrored-width', grid })))
    const handle = dock.querySelector('[role="separator"]') as HTMLDivElement
    document.documentElement.dir = 'rtl'
    act(() =>
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })),
    )
    expect(handle.getAttribute('aria-valuenow')).toBe('450')
    document.documentElement.dir = 'ltr'
    act(() =>
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })),
    )
    expect(handle.getAttribute('aria-valuenow')).toBe('440')
    document.documentElement.dir = 'rtl'
    handle.setPointerCapture = vi.fn()
    const down = new MouseEvent('pointerdown', { bubbles: true, clientX: 850 })
    Object.defineProperty(down, 'pointerId', { value: 1 })
    act(() => handle.dispatchEvent(down))
    act(() => window.dispatchEvent(new MouseEvent('pointermove', { clientX: 790 })))
    expect(handle.getAttribute('aria-valuenow')).toBe('500')
    act(() => window.dispatchEvent(new Event('pointerup')))
    expect(localStorage.getItem('mirrored-width')).toBe('500')
  },
)

it('restores a width above the former cap after reopening and temporarily narrowing the window', () => {
  vi.stubGlobal('innerWidth', 1920)
  localStorage.setItem('wide-panel', '1200')
  act(() => root.render(createElement(Panel, { storageKey: 'wide-panel' })))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('1200px')
  vi.stubGlobal('innerWidth', 800)
  act(() => window.dispatchEvent(new Event('resize')))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('560px')
  vi.stubGlobal('innerWidth', 1920)
  act(() => window.dispatchEvent(new Event('resize')))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('1200px')
  expect(localStorage.getItem('wide-panel')).toBe('1200')
})

it('drags beyond the former fixed and percentage caps while retaining space for the file', () => {
  vi.stubGlobal('innerWidth', 1600)
  act(() => root.render(createElement(Panel, { storageKey: 'wide-panel' })))
  const handle = dock.querySelector('[role="separator"]') as HTMLDivElement
  handle.setPointerCapture = vi.fn()
  const down = new MouseEvent('pointerdown', { bubbles: true, clientX: 360 })
  Object.defineProperty(down, 'pointerId', { value: 1 })
  act(() => handle.dispatchEvent(down))
  act(() => window.dispatchEvent(new MouseEvent('pointermove', { clientX: 1300 })))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('1360px')
  act(() => window.dispatchEvent(new MouseEvent('pointermove', { clientX: 1800 })))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('1360px')
  act(() => window.dispatchEvent(new Event('pointerup')))
  expect(localStorage.getItem('wide-panel')).toBe('1360')
})

it('subtracts requested sibling pane widths and restores the preferred chat width when they close', async () => {
  const outline = document.createElement('aside')
  outline.style.flex = '0 1 232px'
  const backlinks = document.createElement('aside')
  backlinks.style.flex = '0 1 260px'
  localStorage.setItem('sibling-width', '700')
  vi.stubGlobal('innerWidth', 1100)
  act(() => root.render(createElement(Panel, { storageKey: 'sibling-width' })))
  try {
    await act(async () => document.body.append(outline, backlinks))
    expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('368px')
    vi.stubGlobal('innerWidth', 650)
    act(() => window.dispatchEvent(new Event('resize')))
    expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('280px')
    expect(dock.querySelector('[role="separator"]')?.getAttribute('aria-valuemin')).toBe('280')
    vi.stubGlobal('innerWidth', 440)
    act(() => window.dispatchEvent(new Event('resize')))
    expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('200px')
    expect(dock.querySelector('[role="separator"]')?.getAttribute('aria-valuemin')).toBe('200')
    expect(document.body.hasAttribute('data-ai-auxiliary-collapsed')).toBe(true)
    vi.stubGlobal('innerWidth', 1100)
    await act(async () => {
      outline.remove()
      backlinks.remove()
    })
    expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('700px')
    expect(localStorage.getItem('sibling-width')).toBe('700')
  } finally {
    outline.remove()
    backlinks.remove()
  }
})

it('observes embedded container changes without a window resize and retains the saved preference', () => {
  let available = 1100
  let resize!: ResizeObserverCallback
  vi.spyOn(document.body, 'clientWidth', 'get').mockImplementation(() => available)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resize = callback
      }
      observe() {}
      disconnect() {}
    },
  )
  localStorage.setItem('embedded-width', '700')
  act(() => root.render(createElement(Panel, { storageKey: 'embedded-width' })))
  const changed = () => act(() => resize([], {} as ResizeObserver))
  available = 440
  changed()
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('200px')
  available = 0
  changed()
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('0px')
  available = 1100
  changed()
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('700px')
  expect(localStorage.getItem('embedded-width')).toBe('700')
})

it('does not replace a wide preference when the temporarily clamped handle cannot grow', () => {
  vi.stubGlobal('innerWidth', 440)
  localStorage.setItem('clamped-width', '700')
  act(() => root.render(createElement(Panel, { storageKey: 'clamped-width' })))
  const handle = dock.querySelector('[role="separator"]') as HTMLDivElement
  handle.setPointerCapture = vi.fn()
  const down = new MouseEvent('pointerdown', { bubbles: true, clientX: 200 })
  Object.defineProperty(down, 'pointerId', { value: 1 })
  act(() => handle.dispatchEvent(down))
  act(() => window.dispatchEvent(new MouseEvent('pointermove', { clientX: 300 })))
  act(() => window.dispatchEvent(new Event('pointerup')))
  act(() => handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('200px')
  expect(localStorage.getItem('clamped-width')).toBe('700')
  vi.stubGlobal('innerWidth', 1200)
  act(() => window.dispatchEvent(new Event('resize')))
  expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('700px')
})

it.each(['blur', 'close'] as const)(
  'ends a captured drag on %s and restores existing body styles',
  (ending) => {
    act(() => root.render(createElement(Panel, { storageKey: 'ending-width' })))
    const handle = dock.querySelector('[role="separator"]') as HTMLDivElement
    handle.setPointerCapture = vi.fn()
    document.body.style.cursor = 'wait'
    document.body.style.userSelect = 'text'
    const down = new MouseEvent('pointerdown', { bubbles: true, clientX: 440 })
    Object.defineProperty(down, 'pointerId', { value: 1 })
    act(() => handle.dispatchEvent(down))
    act(() => window.dispatchEvent(new MouseEvent('pointermove', { clientX: 480 })))
    if (ending === 'blur') act(() => window.dispatchEvent(new Event('blur')))
    else act(() => root.render(createElement(Panel, { storageKey: 'ending-width', open: false })))
    expect(dock.querySelector('aside')?.getAttribute('data-resizing')).toBe('false')
    expect(document.body.style.cursor).toBe('wait')
    expect(document.body.style.userSelect).toBe('text')
    expect(localStorage.getItem('ending-width')).toBe('480')
    act(() => window.dispatchEvent(new MouseEvent('pointermove', { clientX: 700 })))
    expect(dock.style.getPropertyValue('--ai-panel-width')).toBe('480px')
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
  },
)

it('keeps narrow-window folding separate from the user open preference', () => {
  function Dock() {
    const [open, setOpen] = useEditorChatOpen('example')
    return createElement(
      'button',
      { onClick: () => setOpen((value) => !value) },
      open ? 'open' : 'folded',
    )
  }
  const resize = (width: number) =>
    act(() => {
      vi.stubGlobal('innerWidth', width)
      window.dispatchEvent(new Event('resize'))
    })
  act(() => root.render(createElement(Dock)))
  expect(dock.textContent).toBe('open')
  resize(536)
  expect(dock.textContent).toBe('folded')
  expect(localStorage.getItem('example')).toBe('1')
  resize(900)
  expect(dock.textContent).toBe('open')
  resize(536)
  act(() => dock.querySelector('button')!.click())
  resize(569)
  expect(dock.textContent).toBe('open')
  act(() => dock.querySelector('button')!.click())
  resize(920)
  expect(dock.textContent).toBe('folded')
  expect(localStorage.getItem('example')).toBe('0')
})

it('measures a preview inside the shell when only the Files sidebar changes width', () => {
  let width = 536
  let changed!: ResizeObserverCallback
  const disconnect = vi.fn()
  vi.spyOn(dock, 'clientWidth', 'get').mockImplementation(() => width)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        changed = callback
      }
      observe = vi.fn()
      disconnect = disconnect
    },
  )
  const host = { current: dock }
  function Preview() {
    const [open] = useEditorChatOpen('preview-chat', host)
    return open ? 'open' : 'folded'
  }
  act(() => root.render(createElement(Preview)))
  expect(dock.textContent).toBe('folded')
  expect(localStorage.getItem('preview-chat')).toBe('1')
  width = 850
  act(() => changed([], {} as ResizeObserver))
  expect(dock.textContent).toBe('open')
  act(() => root.render(null))
  expect(disconnect).toHaveBeenCalledOnce()
})
