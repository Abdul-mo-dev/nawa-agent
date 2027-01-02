/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChatToolActivity, type ChatToolActivityItem } from '../src/ChatToolActivity'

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

it('keeps the user expansion choice through streamed activity and completion', () => {
  const render = (tools: ChatToolActivityItem[]) =>
    act(() =>
      root.render(
        createElement(ChatToolActivity, {
          tools,
          workingLabel: 'Working',
          completedLabel: `Worked · ${tools.length} steps`,
        }),
      ),
    )
  const tool = { name: 'read', summary: 'Read the document', running: true }
  render([tool])
  const toggle = host.querySelector<HTMLButtonElement>('.ai-work-group-summary')!
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(host.querySelector('.ai-step-row')).toBeNull()
  act(() => toggle.click())
  render([{ ...tool, running: false, output: 'Document text' }])
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(toggle.textContent).toContain('Worked · 1 steps')
  act(() => toggle.click())
  render([
    { ...tool, running: false },
    { ...tool, name: 'write' },
  ])
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(host.querySelector('.ai-step-row')).toBeNull()
})

it('reveals native output without requiring text and preserves its result action', () => {
  const openResult = vi.fn()
  act(() =>
    root.render(
      createElement(ChatToolActivity, {
        tools: [{ name: 'image_search', summary: 'Found images' }],
        workingLabel: 'Working',
        completedLabel: 'Worked · 1 step',
        hasOutput: () => true,
        renderOutput: () => createElement('button', { onClick: openResult }, 'Open result'),
      }),
    ),
  )
  expect(host.querySelector('.ai-step-detail')).toBeNull()
  act(() => host.querySelector<HTMLButtonElement>('.ai-work-group-summary')!.click())
  act(() => host.querySelector<HTMLButtonElement>('.ai-step-title')!.click())
  const result = host.querySelector<HTMLButtonElement>('.ai-step-detail button')!
  act(() => result.click())
  expect(openResult).toHaveBeenCalledTimes(1)
})

it('announces failed steps even when collapsed and hides raw failure payloads', () => {
  act(() =>
    root.render(
      createElement(ChatToolActivity, {
        tools: [{ summary: 'PRIVATE', output: 'PRIVATE', isError: true }],
        workingLabel: 'Working',
        completedLabel: 'Worked',
      }),
    ),
  )
  expect(host.querySelector('[role=status]')?.textContent).toContain('Failed steps · 1')
  act(() => host.querySelector('button')!.click())
  expect(host.textContent).not.toContain('PRIVATE')
})
