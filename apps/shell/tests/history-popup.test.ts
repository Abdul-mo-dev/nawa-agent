/** @vitest-environment jsdom */
import { act, createElement, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { historyPopupPosition } from '../src/renderer/src/history/history-popup'
import { AgentHistoryPanel } from '../src/renderer/src/general-agent/AgentHistoryPanel'

it('opens directly beside navigation in both directions', () => {
  const anchor = { top: 150, bottom: 184, left: 20, right: 260 }
  const left = historyPopupPosition({
    anchor,
    sidebar: { top: 50, bottom: 800, left: 0, right: 280 },
    placement: 'sidebar',
    rtl: false,
    viewportWidth: 1280,
    viewportHeight: 900,
  })
  expect(left.left).toBe(288)
  expect(left.top).toBe(150)
  const right = historyPopupPosition({
    anchor: { ...anchor, left: 1020, right: 1260 },
    sidebar: { top: 50, bottom: 800, left: 1000, right: 1280 },
    placement: 'sidebar',
    rtl: true,
    viewportWidth: 1280,
    viewportHeight: 900,
  })
  expect(right.left + right.width).toBe(992)
  expect(right.top).toBe(left.top)
})

it('fits beside a wide sidebar when possible and keeps the popup inside a narrow viewport', () => {
  const wide = historyPopupPosition({
    anchor: { top: 700, bottom: 734, left: 16, right: 380 },
    sidebar: { top: 50, bottom: 900, left: 0, right: 400 },
    placement: 'sidebar',
    rtl: false,
    viewportWidth: 800,
    viewportHeight: 900,
  })
  expect(wide.left).toBe(408)
  expect(wide.left + wide.width).toBe(788)
  expect(wide.top + wide.maxHeight).toBeLessThanOrEqual(888)
  const narrow = historyPopupPosition({
    anchor: { top: 700, bottom: 734, left: 16, right: 260 },
    sidebar: { top: 50, bottom: 800, left: 0, right: 280 },
    placement: 'sidebar',
    rtl: false,
    viewportWidth: 360,
    viewportHeight: 500,
  })
  expect(narrow.left).toBe(12)
  expect(narrow.left + narrow.width).toBe(348)
  expect(narrow.top + narrow.maxHeight).toBeLessThanOrEqual(488)
})

it('retains below-trigger placement for non-sidebar callers', () => {
  const position = historyPopupPosition({
    anchor: { top: 80, bottom: 112, left: 800, right: 1000 },
    placement: 'below',
    rtl: false,
    viewportWidth: 1280,
    viewportHeight: 1000,
  })
  expect(position.top).toBe(120)
  expect(position.left + position.width).toBe(1000)
})

let host: HTMLDivElement, root: ReturnType<typeof createRoot>
let nextFrame: FrameRequestCallback
const open = vi.fn()
const closed = vi.fn()
const sessions = [
  { id: 'one', title: 'Plan launch', cwd: '/projects/client', modelId: '', updatedAt: 1 },
  {
    id: 'two',
    title: 'Review notes',
    cwd: '/personal',
    modelId: '',
    updatedAt: 2,
    runState: 'waiting' as const,
  },
]
function Harness() {
  const [visible, setVisible] = useState(true)
  const anchorRef = useRef<HTMLButtonElement>(null)
  return createElement(
    'aside',
    { className: 'ex-navigation' },
    createElement(
      'button',
      { ref: anchorRef, onClick: () => setVisible(!visible), 'data-testid': 'history-trigger' },
      'History',
    ),
    visible &&
      createElement(AgentHistoryPanel, {
        sessions,
        currentId: 'two',
        anchorRef,
        onOpen: open,
        onClose: () => {
          closed()
          setVisible(false)
        },
      }),
  )
}
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.clearAllMocks()
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    nextFrame = callback
    return 1
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  localStorage.clear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(Harness)))
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('filters agent conversations by working folder and opens the selected record', async () => {
  const search = document.querySelector<HTMLInputElement>('.nawa-agent-history-panel input')!
  expect(document.activeElement).toBe(search)
  expect(document.querySelector('.nawa-agent-history-panel')?.getAttribute('role')).toBe('dialog')
  expect(document.querySelector('.nawa-agent-history-panel')?.getAttribute('aria-modal')).not.toBe(
    'true',
  )
  expect(document.querySelector('[data-conversation-id="two"]')?.getAttribute('aria-current')).toBe(
    'true',
  )
  expect(document.querySelector('.nawa-agent-history-panel')?.textContent).toContain(
    'waiting for your approval',
  )
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      search,
      'CLIENT',
    )
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(document.querySelectorAll('.nawa-agent-history-panel .nawa-history-row')).toHaveLength(1)
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[data-conversation-id="one"]')!.click(),
  )
  expect(open).toHaveBeenCalledWith('one')
  expect(document.querySelector('.nawa-agent-history-panel')).toBeNull()
  expect(document.activeElement).toBe(host.querySelector('[data-testid="history-trigger"]'))
})

it('finishes the drawer focus handoff after its cleanup restores the previous control', async () => {
  const trigger = host.querySelector<HTMLButtonElement>('[data-testid="history-trigger"]')!
  trigger.focus()
  await act(async () => nextFrame(0))
  expect(document.activeElement).toBe(document.querySelector('.nawa-agent-history-panel input'))
})

it('does not reclaim focus after the user has already moved it', async () => {
  const trigger = host.querySelector<HTMLButtonElement>('[data-testid="history-trigger"]')!
  trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
  trigger.focus()
  await act(async () => nextFrame(0))
  expect(document.activeElement).toBe(trigger)
})

it('dismisses with Escape or an outside press and returns keyboard focus to the trigger', async () => {
  await act(async () =>
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  )
  expect(closed).toHaveBeenCalledOnce()
  expect(document.activeElement).toBe(host.querySelector('[data-testid="history-trigger"]'))
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-testid="history-trigger"]')!.click(),
  )
  await act(async () =>
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })),
  )
  expect(closed).toHaveBeenCalledTimes(2)
  expect(document.querySelector('.nawa-agent-history-panel')).toBeNull()
})
