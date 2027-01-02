/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChatComposerMenu } from '../src/ChatComposerMenu'
import { ChatOptionsMenu } from '../src/ChatOptionsMenu'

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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each(['select', 'textarea'] as const)(
  'focuses the first enabled %s and restores the trigger on Escape',
  (kind) => {
    act(() =>
      root.render(
        createElement(ChatComposerMenu, {
          lang: 'en',
          label: 'Options',
          summary: 'Options',
          children: createElement(
            'div',
            {},
            createElement('input', { type: 'hidden' }),
            createElement('input', { disabled: true }),
            createElement(kind, { 'aria-label': 'First setting' }),
            createElement('button', {}, 'Later action'),
          ),
        }),
      ),
    )
    const trigger = host.querySelector<HTMLButtonElement>('.chat-composer-menu-button')!
    act(() => trigger.click())
    const field = host.querySelector(kind)!
    expect(document.activeElement).toBe(field)
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
  },
)

it.each([
  ['ar', 400],
  ['en', 240],
] as const)('uses logical alignment for %s with the same anchor geometry', (lang, left) => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
    const trigger = this.classList.contains('chat-composer-menu-button')
    return {
      x: trigger ? 400 : 0,
      y: trigger ? 400 : 0,
      left: trigger ? 400 : 0,
      top: trigger ? 400 : 0,
      right: trigger ? 440 : 200,
      bottom: trigger ? 430 : 100,
      width: trigger ? 40 : 200,
      height: trigger ? 30 : 100,
      toJSON() {},
    } as DOMRect
  })
  vi.spyOn(window, 'getComputedStyle').mockImplementation(
    (element) =>
      ({
        direction: element.closest('[dir]')?.getAttribute('dir') || 'ltr',
      }) as CSSStyleDeclaration,
  )
  act(() =>
    root.render(
      createElement(ChatComposerMenu, {
        lang,
        label: 'Options',
        summary: 'Options',
        children: createElement('button', {}, 'Action'),
      }),
    ),
  )
  act(() => host.querySelector<HTMLButtonElement>('.chat-composer-menu-button')!.click())
  expect(host.querySelector<HTMLElement>('[popover]')!.style.left).toBe(`${left}px`)
})

it('closes when keyboard focus leaves the form without stealing the next field', () => {
  act(() =>
    root.render(
      createElement(
        'div',
        {},
        createElement(ChatComposerMenu, {
          lang: 'en',
          label: 'Options',
          icon: null,
          children: createElement('input', { 'aria-label': 'Setting' }),
        }),
        createElement('input', { 'aria-label': 'Draft' }),
      ),
    ),
  )
  const trigger = host.querySelector<HTMLButtonElement>('.chat-composer-menu-button')!
  act(() => trigger.click())
  const next = host.querySelector<HTMLInputElement>('[aria-label="Draft"]')!
  act(() => next.focus())
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(next)
})

it('lets an action menu hand focus to its destination and closes on Tab', () => {
  const destination = document.createElement('input')
  document.body.append(destination)
  act(() =>
    root.render(
      createElement(ChatOptionsMenu, {
        lang: 'en',
        children: createElement(
          'button',
          {
            type: 'button',
            role: 'menuitem',
            onClick: () => destination.focus(),
          },
          'Open settings',
        ),
      }),
    ),
  )
  const trigger = host.querySelector<HTMLButtonElement>('.nawa-chat-options-button')!
  act(() => trigger.click())
  const action = host.querySelector<HTMLButtonElement>('[role="menuitem"]')!
  expect(action.tabIndex).toBe(-1)
  act(() => action.click())
  expect(document.activeElement).toBe(destination)
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  act(() => trigger.click())
  act(() =>
    host
      .querySelector<HTMLButtonElement>('[role="menuitem"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })),
  )
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  destination.remove()
})
