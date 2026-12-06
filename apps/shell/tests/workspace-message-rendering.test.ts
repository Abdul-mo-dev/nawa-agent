/** @vitest-environment jsdom */
import { act, createElement, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HistoryMessage } from '../src/shared/conversation-api'
import { reuseUnchangedEntries } from '../src/shared/reuse-snapshot'
import { WorkspaceMessage } from '../src/renderer/src/chat/WorkspaceMessage'
import { workspaceMessageStates } from '../src/renderer/src/chat/workspace-message-state'

const renders = vi.hoisted(() => new Map<string, number>())
vi.mock('../src/renderer/src/chat/rich/RichResponse', () => ({
  RichResponse: (props: {
    text: string
    scope: { messageId: string }
    filesReady: boolean
    nav: { isAllowed: (href: string) => boolean; onNavigate: (href: string) => void }
  }) => {
    renders.set(props.scope.messageId, (renders.get(props.scope.messageId) ?? 0) + 1)
    return createElement(
      'div',
      { 'data-answer': props.scope.messageId, 'data-ready': props.filesReady },
      props.text,
      props.nav.isAllowed('RAG:1') &&
        createElement(
          'button',
          {
            onClick: () => props.nav.onNavigate('RAG:1'),
            'aria-label': 'Evidence',
          },
          'Evidence',
        ),
    )
  },
}))

let host: HTMLDivElement, root: Root
const revise = vi.fn(),
  branch = vi.fn(),
  citation = vi.fn()
const callbacks = { onRevise: revise, onBranch: branch, onCitation: citation }
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  renders.clear()
  vi.clearAllMocks()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})
const render = async (messages: HistoryMessage[], busy: boolean) => {
  const states = workspaceMessageStates(messages, busy)
  await act(async () =>
    root.render(
      createElement(
        'section',
        null,
        messages.map((message, index) =>
          createElement(WorkspaceMessage, {
            ...callbacks,
            ...states[index]!,
            key: message.id,
            chatId: 'chat',
            message,
            disabled: busy,
            filesReady: !message.streaming,
          }),
        ),
      ),
    ),
  )
}
const click = async (label: string) => {
  const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
  expect(button).not.toBeNull()
  await act(async () => button.click())
}

it('renders only the changed answer during IPC streaming and no settled answers while typing', async () => {
  let messages: HistoryMessage[] = Array.from({ length: 80 }, (_, index) => ({
    id: String(index),
    role: index % 2 ? 'assistant' : 'user',
    text: `Message ${index}`,
    createdAt: index,
  }))
  await render(messages, true)
  for (let token = 0; token < 20; token++) {
    const incoming = structuredClone(messages)
    incoming.at(-1)!.text += ` ${token}`
    messages = reuseUnchangedEntries(messages, incoming)
    await render(messages, true)
  }
  expect(renders.get('79')).toBe(21)
  for (let index = 1; index < 79; index += 2) expect(renders.get(String(index))).toBe(1)
  await render(messages, false)
  const settledCounts = new Map(renders)
  for (let key = 0; key < 10; key++) await render(messages, false)
  expect(renders).toEqual(settledCounts)
})

it('refreshes current handlers, citations, save readiness and disabled controls', async () => {
  let message: HistoryMessage = {
    id: 'a',
    role: 'assistant',
    text: 'Answer',
    createdAt: 1,
    citations: [{ id: 'RAG:1', path: '/old', sourceHash: 'a', locator: 'line 1' }],
  }
  let props: ComponentProps<typeof WorkspaceMessage> = {
    ...callbacks,
    message,
    chatId: 'chat',
    filesReady: false,
    disabled: true,
    showActions: true,
    exchangeActions: true,
    deleteCount: 1,
  }
  await act(async () => root.render(createElement(WorkspaceMessage, props)))
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Regenerate answer"]')!.disabled).toBe(
    true,
  )
  await click('Regenerate answer')
  expect(revise).not.toHaveBeenCalled()
  const nextRevise = vi.fn(),
    nextCitation = vi.fn()
  message = {
    ...message,
    text: 'Updated answer',
    citations: [{ ...message.citations![0]!, path: '/new' }],
  }
  props = {
    ...props,
    message,
    filesReady: true,
    disabled: false,
    onRevise: nextRevise,
    onCitation: nextCitation,
  }
  await act(async () => root.render(createElement(WorkspaceMessage, props)))
  expect(host.querySelector('[data-ready]')!.getAttribute('data-ready')).toBe('true')
  expect(host.textContent).toContain('Updated answer')
  await click('Regenerate answer')
  expect(nextRevise).toHaveBeenCalledWith('a', 'regenerate')
  expect(revise).not.toHaveBeenCalled()
  await click('Evidence')
  expect(nextCitation).toHaveBeenCalledWith(message.citations![0])
  expect(citation).not.toHaveBeenCalled()
  await click('Branch into new chat')
  expect(branch).toHaveBeenCalledWith('a')
})

it('keeps a user edit mounted through a cloned unchanged snapshot and uses the current action', async () => {
  let message: HistoryMessage = { id: 'q', role: 'user', text: 'Original question', createdAt: 1 }
  const props = {
    ...callbacks,
    message,
    chatId: 'chat',
    filesReady: true,
    disabled: false,
    showActions: true,
    exchangeActions: true,
    deleteCount: 1,
  }
  await act(async () => root.render(createElement(WorkspaceMessage, props)))
  await click('Edit')
  const input = host.querySelector('textarea')!
  expect(document.activeElement).toBe(input)
  message = reuseUnchangedEntries([message], [structuredClone(message)])[0]!
  const current = vi.fn()
  await act(async () =>
    root.render(createElement(WorkspaceMessage, { ...props, message, onRevise: current })),
  )
  expect(host.querySelector('textarea')).toBe(input)
  expect(document.activeElement).toBe(input)
  await act(async () =>
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
  )
  expect(current).toHaveBeenCalledWith('q', 'edit', 'Original question')
  expect(revise).not.toHaveBeenCalled()
})
