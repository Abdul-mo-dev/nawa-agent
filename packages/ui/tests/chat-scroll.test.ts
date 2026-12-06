/** @vitest-environment jsdom */
import { act, createElement, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Lang } from '@nawa/i18n'
import { ChatScrollArea } from '../src/ChatScrollArea'
import { useChatScroll } from '../src/use-chat-scroll'

let host: HTMLDivElement, root: ReturnType<typeof createRoot>
let height = 1000
const callbacks = new Set<ResizeObserverCallback>()

function Editor({
  active = true,
  remove = false,
  id = 'a',
  lang = 'en' as Lang,
  revision = 0,
} = {}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const scroll = useChatScroll({
    viewportRef,
    contentRef,
    active,
    resetKey: id,
    updateKey: revision,
  })
  if (!active && remove) return null
  return createElement(
    'section',
    { hidden: !active },
    createElement(ChatScrollArea, {
      scroll,
      lang,
      children: createElement(
        'details',
        null,
        createElement('summary', null, 'Activity'),
        'Result',
      ),
    }),
  )
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('requestAnimationFrame', undefined)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(readonly callback: ResizeObserverCallback) {
        callbacks.add(callback)
      }
      observe() {}
      disconnect() {
        callbacks.delete(this.callback)
      }
    },
  )
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function () {
    return this.closest('[hidden]') ? 0 : height
  })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function () {
    return this.closest('[hidden]') ? 0 : 200
  })
  height = 1000
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  callbacks.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const render = async (props = {}) => {
  await act(async () => root.render(createElement(Editor, props)))
}
const viewport = () => host.querySelector<HTMLDivElement>('.nawa-editor-chat-scroll')!
const readAt = async (top: number) => {
  await act(async () => {
    viewport().scrollTop = top
    viewport().dispatchEvent(new Event('scroll', { bubbles: true }))
  })
}
const resize = async () => {
  await act(async () => {
    for (const callback of callbacks) callback([], {} as ResizeObserver)
    await new Promise((resolve) => setTimeout(resolve, 2))
  })
}

it.each([false, true])(
  'keeps the reading position when a collapsed editor removes its log: %s',
  async (remove) => {
    await render({ remove })
    expect(viewport().scrollTop).toBe(800)
    await readAt(140)
    const original = viewport()
    await render({ active: false, remove })
    // A CSS-hidden scroll box can lose its scroll offset without a user action.
    if (!remove) original.scrollTop = 0
    height = 1500
    await render({ active: true, remove, revision: 1 })
    expect(viewport().scrollTop).toBe(140)
    expect(viewport() === original).toBe(!remove)
    expect(host.querySelector('.nawa-jump-to-latest')).not.toBeNull()
    await act(async () => host.querySelector<HTMLButtonElement>('.nawa-jump-to-latest')!.click())
    expect(viewport().scrollTop).toBe(1300)
    expect(host.querySelector('.nawa-jump-to-latest')).toBeNull()
  },
)

it('follows hidden growth and resets for a different managed conversation while collapsed', async () => {
  await render()
  await render({ active: false, remove: true })
  height = 1400
  await render({ active: true })
  expect(viewport().scrollTop).toBe(1200)
  await readAt(120)
  await render({ active: false, remove: true, id: 'b' })
  height = 1800
  await render({ active: true, id: 'b' })
  expect(viewport().scrollTop).toBe(1600)
  expect(host.querySelector('.nawa-jump-to-latest')).toBeNull()
})

it('observes native result growth and pauses when the reader expands activity with a pointer', async () => {
  await render()
  height = 1300
  await resize()
  expect(viewport().scrollTop).toBe(1100)
  await act(async () =>
    host.querySelector('summary')!.dispatchEvent(new Event('pointerdown', { bubbles: true })),
  )
  height = 1700
  await resize()
  expect(viewport().scrollTop).toBe(1100)
  expect(host.querySelector('.nawa-jump-to-latest')).not.toBeNull()
  await render({ revision: 1 })
  expect(viewport().scrollTop).toBe(1100)
})

it.each([
  ['en', 'Jump to latest'],
  ['ar', 'الانتقال إلى أحدث رسالة'],
  ['ja', '最新のメッセージへ'],
])('exposes the shared jump action in %s', async (lang, label) => {
  await render({ lang })
  await readAt(100)
  const jump = host.querySelector<HTMLButtonElement>('.nawa-jump-to-latest')!
  expect(jump.textContent).toBe(label)
  expect(jump.type).toBe('button')
  expect(jump.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
})
