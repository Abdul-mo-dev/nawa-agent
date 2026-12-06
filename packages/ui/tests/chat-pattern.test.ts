/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChatPattern } from '../src/ChatPattern'

let host: HTMLDivElement, root: ReturnType<typeof createRoot>
let changed: ((preferences: unknown) => void) | undefined
const get = vi.fn()
const unsubscribe = vi.fn()

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  get.mockReset().mockResolvedValue({ pattern: 'floral', intensity: 'strong', color: 'neutral' })
  unsubscribe.mockReset()
  Object.assign(window, {
    nawaAppearance: {
      get,
      onChanged: (listener: (preferences: unknown) => void) => {
        changed = listener
        return unsubscribe
      },
    },
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  Reflect.deleteProperty(window, 'nawaAppearance')
  vi.unstubAllGlobals()
})

it('uses saved appearance for empty file chats and unused transcript space, and updates live', async () => {
  await act(async () => root.render(createElement(ChatPattern, { empty: true })))
  const pattern = () => host.querySelector<HTMLElement>('.nawa-editor-chat-pattern')
  expect(pattern()?.dataset).toMatchObject({
    pattern: 'floral',
    intensity: 'strong',
    color: 'neutral',
    empty: 'true',
  })
  expect(pattern()?.getAttribute('aria-hidden')).toBe('true')
  expect(host.querySelector('.nawa-editor-pattern-space')).toBeNull()
  await act(async () => root.render(createElement(ChatPattern, { empty: false })))
  expect(
    host.querySelector('.nawa-editor-pattern-space > .nawa-editor-chat-pattern'),
  ).not.toBeNull()
  await act(async () => changed?.({ pattern: 'none' }))
  expect(pattern()).toBeNull()
  await act(async () => changed?.({ pattern: 'lattice', chat: false }))
  expect(pattern()).toBeNull()
  await act(async () => changed?.({ pattern: 'lattice', chat: true }))
  expect(pattern()?.dataset.pattern).toBe('lattice')
})

it('does not let an older initial read overwrite a live change and cleans up the listener', async () => {
  let resolve!: (preferences: unknown) => void
  get.mockReturnValue(
    new Promise((done) => {
      resolve = done
    }),
  )
  await act(async () => root.render(createElement(ChatPattern, { empty: true })))
  await act(async () => changed?.({ pattern: 'none' }))
  await act(async () => resolve({ pattern: 'floral' }))
  expect(host.querySelector('.nawa-editor-chat-pattern')).toBeNull()
  await act(async () => root.unmount())
  expect(unsubscribe).toHaveBeenCalledTimes(1)
  const calls = get.mock.calls.length
  window.dispatchEvent(new Event('focus'))
  expect(get).toHaveBeenCalledTimes(calls)
})

it('refreshes on focus after a prewarmed editor becomes active', async () => {
  get.mockRejectedValueOnce(new Error('Editor is not yet registered'))
  await act(async () => root.render(createElement(ChatPattern, { empty: true })))
  get.mockResolvedValue({ pattern: 'none' })
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect(host.querySelector('.nawa-editor-chat-pattern')).toBeNull()
})
