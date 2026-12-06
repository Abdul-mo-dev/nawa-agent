/** @vitest-environment jsdom */
import { act, createElement, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useChatScroll } from '../src/renderer/src/chat/useChatScroll'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
let controls: ReturnType<typeof useChatScroll>
let contentHeight = 1000
let viewportHeight = 200
const observers = new Set<ResizeObserverCallback>()

function Chat({ revision = 0, active = true, id = 'a', expandable = '' } = {}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  controls = useChatScroll({ viewportRef, contentRef, resetKey: id, updateKey: revision, active })
  return createElement(
    'div',
    { ref: viewportRef, onScroll: controls.onScroll, 'data-viewport': true },
    createElement(
      'div',
      { ref: contentRef },
      'Answer',
      expandable === 'button' && createElement('button', { 'aria-expanded': false }, 'Details'),
      expandable === 'summary' &&
        createElement('details', null, createElement('summary', null, 'Details')),
    ),
    controls.showJumpToLatest &&
      createElement('button', { onClick: controls.jumpToLatest }, 'Latest'),
  )
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('requestAnimationFrame', undefined)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(readonly callback: ResizeObserverCallback) {
        observers.add(callback)
      }
      observe() {}
      disconnect() {
        observers.delete(this.callback)
      }
    },
  )
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => contentHeight)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => viewportHeight)
  contentHeight = 1000
  viewportHeight = 200
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  observers.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const render = async (props = {}) => {
  await act(async () => root.render(createElement(Chat, props)))
}
const viewport = () => host.querySelector<HTMLDivElement>('[data-viewport]')!
const resize = async () => {
  await act(async () => {
    for (const callback of observers) callback([], {} as ResizeObserver)
    await new Promise((resolve) => setTimeout(resolve, 2))
  })
}
const scrollTo = async (top: number) => {
  await act(async () => {
    viewport().scrollTop = top
    viewport().dispatchEvent(new Event('scroll', { bubbles: true }))
  })
}

it('follows delayed preview growth, then preserves a deliberate reading position', async () => {
  await render()
  expect(viewport().scrollTop).toBe(800)
  contentHeight = 1400
  await resize()
  expect(viewport().scrollTop).toBe(1200)
  await scrollTo(120)
  contentHeight = 1600
  await resize()
  expect(viewport().scrollTop).toBe(120)
  expect(host.querySelector('button')?.textContent).toBe('Latest')
  await act(async () => controls.jumpToLatest())
  expect(viewport().scrollTop).toBe(1400)
  expect(host.querySelector('button')).toBeNull()
})

it('preserves the visible location when earlier messages are prepended', async () => {
  await render()
  await scrollTo(140)
  controls.capturePrependAnchor()
  contentHeight = 1500
  await render({ revision: 1 })
  expect(viewport().scrollTop).toBe(640)
  contentHeight = 1600
  await resize()
  expect(viewport().scrollTop).toBe(640)
})

it('keeps a reading position while hidden and follows a newly selected conversation', async () => {
  await render()
  await scrollTo(100)
  await render({ active: false })
  contentHeight = 1500
  await render({ active: true, revision: 1 })
  expect(viewport().scrollTop).toBe(100)
  await render({ id: 'b', revision: 2 })
  expect(viewport().scrollTop).toBe(1300)
})

it('does not override a user scroll occurring in the same frame as content growth', async () => {
  await render()
  contentHeight = 1500
  await act(async () => viewport().dispatchEvent(new Event('wheel', { bubbles: true })))
  await scrollTo(300)
  await resize()
  expect(viewport().scrollTop).toBe(300)
})

it.each([
  ['button', 'Enter'],
  ['button', ' '],
  ['summary', 'Enter'],
  ['summary', ' '],
])('keeps the reading position when %s is expanded with %j', async (expandable, key) => {
  await render({ expandable })
  expect(viewport().scrollTop).toBe(800)
  const control = host.querySelector<HTMLElement>(expandable)!
  await act(async () => {
    control.focus()
    control.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })
  contentHeight = 1400
  await resize()
  expect(viewport().scrollTop).toBe(800)
  expect(controls.showJumpToLatest).toBe(true)
  await act(async () => controls.jumpToLatest())
  expect(viewport().scrollTop).toBe(1200)
})
