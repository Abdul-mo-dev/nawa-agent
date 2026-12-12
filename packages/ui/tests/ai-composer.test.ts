/** @vitest-environment jsdom */
import { act, createElement, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AiComposer } from '../src/AiComposer'

let host: HTMLDivElement, root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})
const props = (): ComponentProps<typeof AiComposer> => ({
  value: 'Draft',
  busy: false,
  placeholder: 'Message Nawa',
  hintIdle: 'Enter to send',
  hintBusy: 'Escape to stop',
  sendLabel: 'Send',
  stopLabel: 'Stop',
  onChange: vi.fn(),
  onSend: vi.fn(),
  onStop: vi.fn(),
})

it('preserves IME composition and uses Enter to queue and Escape to stop afterward', () => {
  const handlers = { ...props(), busy: true, onQueue: vi.fn() }
  act(() => root.render(createElement(AiComposer, handlers)))
  const textarea = host.querySelector('textarea')!
  for (const key of ['Enter', 'Escape']) {
    const composing = new KeyboardEvent('keydown', {
      key,
      isComposing: true,
      bubbles: true,
      cancelable: true,
    })
    act(() => textarea.dispatchEvent(composing))
    expect(composing.defaultPrevented).toBe(false)
  }
  expect(handlers.onQueue).not.toHaveBeenCalled()
  expect(handlers.onStop).not.toHaveBeenCalled()
  act(() => textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  act(() => textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  expect(handlers.onQueue).toHaveBeenCalledTimes(1)
  expect(handlers.onStop).toHaveBeenCalledTimes(1)
  expect(handlers.onSend).not.toHaveBeenCalled()
})

it('retains host integration markers and remeasures a wrapped draft when the panel width changes', () => {
  let resize: (() => void) | undefined
  const disconnect = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe() {}
      disconnect = disconnect
    },
  )
  act(() =>
    root.render(
      createElement(AiComposer, {
        ...props(),
        textareaData: { 'data-slides-ai-input': 'true', 'data-deck-undo-ready': 'false' },
      }),
    ),
  )
  const textarea = host.querySelector('textarea')!
  expect(textarea.dataset.slidesAiInput).toBe('true')
  expect(textarea.dataset.deckUndoReady).toBe('false')
  Object.defineProperty(textarea, 'clientWidth', { configurable: true, value: 160 })
  Object.defineProperty(textarea, 'scrollHeight', { configurable: true, value: 96 })
  act(() => resize!())
  expect(textarea.style.height).toBe('96px')
  Object.defineProperty(textarea, 'clientWidth', { configurable: true, value: 320 })
  Object.defineProperty(textarea, 'scrollHeight', { configurable: true, value: 48 })
  act(() => resize!())
  expect(textarea.style.height).toBe('48px')
})

it('does not send a draft while it is restoring or queue an empty or blocked draft', () => {
  const handlers = { ...props(), onQueue: vi.fn() }
  const pressEnter = () =>
    act(() =>
      host
        .querySelector('textarea')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
    )
  act(() => root.render(createElement(AiComposer, { ...handlers, readOnly: true })))
  pressEnter()
  expect(handlers.onSend).not.toHaveBeenCalled()
  expect(host.querySelector<HTMLButtonElement>('.ai-send-btn')!.disabled).toBe(true)
  for (const state of [{ value: '   ' }, { readOnly: true }, { sendDisabled: true }]) {
    act(() => root.render(createElement(AiComposer, { ...handlers, busy: true, ...state })))
    pressEnter()
  }
  expect(handlers.onQueue).not.toHaveBeenCalled()
})
