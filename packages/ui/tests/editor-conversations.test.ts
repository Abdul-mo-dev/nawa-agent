/** @vitest-environment jsdom */
import { ChatOptionsMenu } from '../src/ChatOptionsMenu'
import { act, createElement, useState, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChatMessageActions } from '../src/ChatMessageActions'
import { ChatModelPicker } from '../src/ChatModelPicker'
import { useEditorConversations } from '../src/use-editor-conversations'
import type { EditorDraftContext } from '../src/editor-draft-context'
import type { ConversationMemory } from '@nawa/agent-core'

interface Message {
  mindmap?: { label: string }
  instruction?: string
  role: 'user' | 'assistant'
  text: string
  attachments?: { path: string }[]
  scope?: { label: string }
  tools?: { summary: string; mutated?: boolean }[]
}
const initial: Message[] = [
  {
    role: 'user',
    text: 'first question',
    attachments: [{ path: 'source.xlsx' }],
    scope: { label: 'A1:B4' },
  },
  { role: 'assistant', text: 'first answer' },
  { role: 'user', text: 'second question' },
  { role: 'assistant', text: 'second answer' },
]
let host: HTMLDivElement, root: ReturnType<typeof createRoot>
let manager: ReturnType<typeof useEditorConversations<Message>>,
  visible: Message[],
  currentDraft: string,
  changeProbeDraft: (text: string) => void,
  currentDraftContext: EditorDraftContext | undefined
const initialDraftContext: EditorDraftContext = {
  version: 1,
  modelId: 'saved-model',
  skills: ['research'],
  attachments: [{ path: '/tmp/notes.txt', name: 'notes.txt', ext: 'txt', sizeBytes: 64 }],
}
const loop = {
  reset: vi.fn(),
  restore: vi.fn(),
  prepareAnswerRegeneration: vi.fn(),
  setConversationMemory: vi.fn<(source: () => ConversationMemory) => void>(),
}
const sent = vi.fn()
function Probe({
  seed = initial,
  keyName = 'p:c',
  busy = false,
  model,
}: {
  seed?: Message[]
  keyName?: string
  busy?: boolean
  model?: { get(): string; set(id: string): void }
}) {
  const [messages, setMessages] = useState(seed),
    [draft, setDraft] = useState('draft'),
    [draftContext, setDraftContext] = useState<EditorDraftContext | undefined>(initialDraftContext)
  visible = messages
  currentDraft = draft
  changeProbeDraft = setDraft
  currentDraftContext = draftContext
  manager = useEditorConversations({
    messages,
    draft,
    busy,
    lang: 'en',
    getKey: () => keyName,
    replace: setMessages,
    setDraft,
    getDraftContext: () => {
      const context: EditorDraftContext = draftContext ?? {
        version: 1,
        skills: [],
        attachments: [],
      }
      return model ? { ...context, modelId: model.get() } : context
    },
    restoreDraftContext: (context) => {
      if (context?.modelId !== undefined) model?.set(context.modelId)
      setDraftContext(context)
    },
    loop: () => loop,
    beforeSwitch: () => {},
    send: (message, text, displayText) => {
      sent(message, text, displayText)
      setMessages((previous) => [
        ...previous,
        { ...message, text: displayText },
        { role: 'assistant', text: 'new answer' },
      ])
      setDraft('')
    },
  })
  return createElement(
    'div',
    null,
    manager.headerActions,
    createElement(ChatOptionsMenu, { lang: 'en', children: manager.options }),
    manager.toolbar,
    ...messages.map((message, index) =>
      message.role === 'user'
        ? manager.actions(index, (editor) =>
            createElement('div', { className: 'ai-msg ai-msg-user' }, editor ?? message.text),
          )
        : createElement(
            'div',
            { key: index, 'data-message-index': index },
            message.text,
            manager.actions(index),
          ),
    ),
    manager.sources,
    model &&
      createElement(ChatModelPicker, {
        initialId: model.get(),
        loadSettings: async () => ({
          chatModels: ['saved-model', 'alternate-model'].map((id) => ({
            id,
            name: id,
            provider: 'custom',
            config: { model: id },
          })),
        }),
        onChange: (id) => {
          model.set(id)
          manager.draftContextChanged()
        },
      }),
  )
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  vi.clearAllMocks()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root.render(createElement(Probe)))
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.useRealTimers()
  delete (window as unknown as { projectApi?: unknown }).projectApi
})
const actions = (index: number) =>
  (manager.actions(index) as ReactElement<Parameters<typeof ChatMessageActions>[0]>).props

it('checkpoints a model-only change and keeps native saves ordered without typing or switching chats', async () => {
  act(() => root.unmount())
  localStorage.clear()
  vi.useFakeTimers()
  let modelId = 'saved-model'
  const model = {
    get: () => modelId,
    set: (id: string) => {
      modelId = id
    },
  }
  let finishFirst!: (result: { revision: number }) => void
  const save = vi
    .fn(async (args: { revision: number; state: unknown }) => ({ revision: args.revision + 1 }))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirst = resolve
        }),
    )
  ;(window as unknown as { projectApi: unknown }).projectApi = {
    loadManagedConversation: vi.fn(async () => null),
    saveManagedConversation: save,
  }
  root = createRoot(host)
  await act(async () => root.render(createElement(Probe, { model })))
  await act(async () => vi.advanceTimersByTimeAsync(500))
  expect(save).toHaveBeenCalledTimes(1)
  const before = localStorage.getItem('nawa.editor-conversations:v1:p:c')!

  const picker = host.querySelector<HTMLSelectElement>('select[aria-label="Chat model"]')!
  await act(async () => {
    picker.value = 'alternate-model'
    picker.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const saved = JSON.parse(localStorage.getItem('nawa.editor-conversations:v1:p:c')!)
  expect(saved.revision).toBe(JSON.parse(before).revision + 1)
  expect(saved.chats).toHaveLength(1)
  expect(saved.chats[0].versions[0].draftContext).toEqual({
    ...initialDraftContext,
    modelId: 'alternate-model',
  })
  expect(saved.chats[0].versions[0].draft).toBe('draft')
  expect(visible).toEqual(initial)
  expect(currentDraft).toBe('draft')
  expect(sent).not.toHaveBeenCalled()
  await act(async () => vi.advanceTimersByTimeAsync(500))
  expect(save).toHaveBeenCalledTimes(1)

  await act(async () => finishFirst({ revision: 1 }))
  expect(save).toHaveBeenCalledTimes(2)
  expect(save.mock.calls.map(([args]) => args.revision)).toEqual([0, 1])
  expect(save.mock.calls[0][0].state).toEqual(JSON.parse(before))
  expect(save.mock.calls[1][0].state).toEqual(saved)
})

it('keeps derived mind-map cards out of durable conversation paths', async () => {
  act(() => root.unmount())
  localStorage.clear()
  root = createRoot(host)
  await act(async () =>
    root.render(
      createElement(Probe, {
        seed: [
          { role: 'user', text: 'Map this document' },
          { role: 'assistant', text: 'Map ready', mindmap: { label: 'Derived card' } },
        ],
      }),
    ),
  )
  await act(async () => {
    await actions(0).onEdit!('Map this document again')
  })
  const saved = localStorage.getItem('nawa.editor-conversations:v1:p:c')!
  expect(saved).toContain('Map ready')
  expect(saved).not.toContain('mindmap')
  expect(saved).not.toContain('Derived card')
  const journal = JSON.parse(saved)
  for (const version of journal.chats[0].versions) {
    for (const message of version.messages) message.mindmap = { label: 'Untrusted stored card' }
  }
  act(() => root.unmount())
  localStorage.setItem('nawa.editor-conversations:v1:p:c', JSON.stringify(journal))
  root = createRoot(host)
  await act(async () => root.render(createElement(Probe)))
  expect(visible.every((message) => message.mindmap === undefined)).toBe(true)
})

it('edits an earlier question on a saved alternative path and excludes its abandoned continuation', async () => {
  await act(async () => {
    await actions(0).onEdit!('revised question')
  })
  expect(visible.map((message) => message.text)).toEqual(['revised question', 'new answer'])
  expect(sent.mock.calls[0][0].attachments).toEqual(initial[0].attachments)
  expect(sent.mock.calls[0][0].scope).toEqual(initial[0].scope)
  expect(loop.restore).toHaveBeenLastCalledWith([])
  const saved = JSON.parse(localStorage.getItem('nawa.editor-conversations:v1:p:c')!)
  expect(saved.chats[0].versions[0].messages.map((message: Message) => message.text)).toEqual(
    initial.map((message) => message.text),
  )
  expect(saved.chats[0].versions).toHaveLength(2)
  expect(host.querySelector('.chat-session-toolbar select')).toBeNull()
  act(() => host.querySelector<HTMLButtonElement>('.nawa-chat-options-button')!.click())
  const branches = host.querySelector('.nawa-chat-options-menu')!
  const trigger = [...branches.querySelectorAll('button')].find(
    (item) => item.textContent === 'Conversation versions',
  )!
  act(() => trigger.click())
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  const choices = branches.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')
  expect(choices).toHaveLength(2)
  expect(choices[1].getAttribute('aria-checked')).toBe('true')
  act(() => choices[0].click())
  expect(visible.map((message) => message.text)).toEqual(initial.map((message) => message.text))
  expect(host.querySelector('.nawa-chat-options-button')!.getAttribute('aria-expanded')).toBe(
    'false',
  )
})

it('regenerates from the question context, retains the original answer, and blocks file changes', async () => {
  await act(async () => {
    await actions(3).onRegenerate!()
  })
  expect(loop.restore).toHaveBeenLastCalledWith(
    initial.slice(0, 2).map(({ role, text }) => ({ role, text })),
  )
  expect(loop.prepareAnswerRegeneration).toHaveBeenLastCalledWith('second answer')
  expect(visible.map((message) => message.text)).toEqual([
    'first question',
    'first answer',
    'second question',
    'new answer',
  ])
  expect(visible.filter((message) => message.text === 'second question')).toHaveLength(1)
})

it('deletes a dependent continuation and restores it with Undo', async () => {
  await act(async () => {
    await actions(3).onDelete!()
  })
  expect(visible.map((message) => message.text)).toEqual(['first question', 'first answer'])
  const undo = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === 'Undo chat change',
  )!
  act(() => undo.click())
  expect(visible.map((message) => message.text)).toEqual(initial.map((message) => message.text))
  expect(currentDraft).toBe('draft')
})

it('preserves the old chat when starting a new one and restores managed state before legacy logs', () => {
  act(() => {
    expect(manager.newChat()).toBe(true)
  })
  expect(visible).toEqual([])
  expect(currentDraft).toBe('')
  expect(currentDraftContext).toEqual({
    version: 1,
    modelId: 'saved-model',
    skills: [],
    attachments: [],
  })
  act(() => root.unmount())
  root = createRoot(host)
  act(() => root.render(createElement(Probe)))
  act(() => {
    expect(manager.restoreStored()).toBe(true)
  })
  expect(visible).toEqual([])
  const saved = JSON.parse(localStorage.getItem('nawa.editor-conversations:v1:p:c')!)
  expect(saved.chats).toHaveLength(2)
  expect(saved.chats[0].versions[0].messages).toHaveLength(4)
  expect(saved.chats[0].versions[0].draft).toBe('draft')
  expect(saved.chats[0].versions[0].draftContext).toEqual(initialDraftContext)
  const history = host.querySelector<HTMLButtonElement>(
    '.editor-chat-history-menu-anchor > button',
  )!
  act(() => history.click())
  const previous = host.querySelector<HTMLButtonElement>('.chat-history-select')!
  act(() => previous.click())
  expect(currentDraft).toBe('draft')
  expect(currentDraftContext).toEqual(initialDraftContext)
})

it('creates an independent branch with a source link', async () => {
  const memory = () => loop.setConversationMemory.mock.calls.at(-1)![0]()
  const attachment = memory().entries.find((e) => e.kind === 'attachment')
  expect(attachment?.name).toBe('source.xlsx')
  expect(memory().entries.some((e) => e.text === 'second answer')).toBe(true)
  await act(async () => {
    await actions(1).onBranch!()
  })
  expect(visible.map((message) => message.text)).toEqual(['first question', 'first answer'])
  const saved = JSON.parse(localStorage.getItem('nawa.editor-conversations:v1:p:c')!)
  expect(saved.chats).toHaveLength(2)
  expect(saved.chats[1].source).toBe(saved.chats[0].id)
  expect(saved.active).toBe(saved.chats[1].id)
  expect(memory().entries.find((e) => e.kind === 'attachment')).toEqual(attachment)
  expect(memory().entries.some((e) => e.text === 'second answer')).toBe(false)
})

it('keeps internal instructions out of the bubble when regenerating a targeted request', async () => {
  act(() =>
    root.render(
      createElement(Probe, {
        key: 'targeted',
        keyName: 'p:targeted',
        seed: [
          {
            role: 'user',
            text: 'Polish selection',
            instruction: 'Internal instruction with frozen element identities',
          },
          { role: 'assistant', text: 'Polished the selected elements' },
        ],
      }),
    ),
  )
  await act(async () => {
    await actions(1).onRegenerate!()
  })
  expect(sent).toHaveBeenLastCalledWith(
    expect.anything(),
    'Internal instruction with frozen element identities',
    'Polish selection',
  )
  expect(visible[0].text).toBe('Polish selection')
})

it('retains actual file-change receipts after deleting a continuation without restoring abandoned answers', async () => {
  act(() =>
    root.render(
      createElement(Probe, {
        key: 'mutated',
        keyName: 'p:mutated',
        seed: [
          { role: 'user', text: 'Update the total' },
          {
            role: 'assistant',
            text: 'Old answer to remove',
            tools: [{ summary: 'Updated total to 42', mutated: true }],
          },
        ],
      }),
    ),
  )
  await act(async () => {
    await actions(1).onDelete!()
  })
  expect(visible).toEqual([])
  const context = loop.restore.mock.calls.at(-1)![0] as Message[]
  expect(JSON.stringify(context)).toContain('Updated total to 42')
  expect(JSON.stringify(context)).not.toContain('Old answer to remove')
  expect(host.querySelector('details.chat-session-source')).toBeNull()
  act(() => host.querySelector<HTMLButtonElement>('.nawa-chat-options-button')!.click())
  const changes = host.querySelector('.nawa-chat-options-menu')!
  const trigger = [...changes.querySelectorAll('button')].find(
    (item) => item.textContent === 'File changes',
  )!
  act(() => trigger.click())
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  const panel = changes.querySelector('.chat-option-section')!
  expect(panel.getAttribute('role')).toBe('group')
  expect(panel.textContent).toContain('Updated total to 42')
  expect(panel.textContent).not.toContain('Old answer to remove')
  act(() => panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  expect(host.querySelector('.nawa-chat-options-button')!.getAttribute('aria-expanded')).toBe(
    'false',
  )
})

it('keeps the visible conversation intact when saving a mutation fails', async () => {
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('Storage full')
  })
  act(() => {
    expect(() => actions(0).onEdit!('revised')).toThrow('Storage full')
  })
  expect(visible).toEqual(initial)
  expect(sent).not.toHaveBeenCalled()
  act(() => {
    expect(manager.newChat()).toBe(false)
  })
  expect(host.textContent).toContain('Storage full')
  write.mockRestore()
})

it('restores a durable managed library when the browser journal is missing and serializes native saves', async () => {
  const durable = {
    schema: 1,
    revision: 7,
    active: 'saved',
    chats: [
      {
        id: 'saved',
        title: 'Recovered',
        active: 'version',
        versions: [
          {
            id: 'version',
            label: 'Original',
            draft: 'recovered draft',
            messages: initial.slice(0, 2),
          },
        ],
      },
    ],
  }
  const save = vi.fn(async (args: { revision: number }) => ({ revision: args.revision + 1 }))
  ;(window as unknown as { projectApi: unknown }).projectApi = {
    loadManagedConversation: vi.fn(async () => ({ revision: 4, state: durable })),
    saveManagedConversation: save,
  }
  await act(async () => {
    expect(await manager.restorePersistent()).toBe(true)
  })
  expect(visible.map((message) => message.text)).toEqual(['first question', 'first answer'])
  expect(currentDraft).toBe('recovered draft')
  await act(async () => {
    manager.newChat()
    await Promise.resolve()
    await Promise.resolve()
  })
  expect(visible).toEqual([])
  expect(save.mock.calls[0][0].revision).toBe(4)
  for (let index = 1; index < save.mock.calls.length; index++)
    expect(save.mock.calls[index][0].revision).toBe(save.mock.calls[index - 1][0].revision + 1)
})

it('edits in the question bubble with actions below it and confirms dependent deletion', () => {
  const first = host.querySelector('.chat-question-row')!
  const bubble = first.querySelector('.ai-msg-user')!
  expect(bubble.textContent).toBe('first question')
  expect(bubble.querySelector('.chat-message-actions')).toBeNull()
  expect(bubble.nextElementSibling?.className).toBe('chat-message-actions')
  const edit = first.querySelector<HTMLButtonElement>('button[aria-label="Edit"]')!
  act(() => edit.click())
  const input = bubble.querySelector('textarea')!
  expect(input.value).toBe('first question')
  expect(bubble.textContent).toBe(input.textContent)
  expect(first.querySelector('.chat-message-edit')).toBeNull()
  expect(first.querySelector('button[type="submit"]')!.getAttribute('form')).toBe(input.form!.id)
  expect(document.activeElement).toBe(input)
  act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  expect(first.querySelector('textarea')).toBeNull()
  expect(bubble.textContent).toBe('first question')
  expect(first.querySelector('.chat-destructive')).toBeNull()
  expect(first.querySelector('button[aria-label="Branch into new chat"]')).toBeNull()
  const answer = host.querySelector('[data-message-index="1"]')!
  const remove = answer.querySelector<HTMLButtonElement>('.chat-message-tools .chat-destructive')!
  act(() => remove.click())
  expect(answer.textContent).toContain('Remove 2 exchanges')
  expect(visible).toHaveLength(4)
})

it('shows a single answer toolbar after a multi-segment reply, ignoring empty trailing segments', () => {
  act(() =>
    root.render(
      createElement(Probe, {
        key: 'segmented',
        seed: [
          initial[0],
          { role: 'assistant', text: 'Checking the file', tools: [{ summary: 'Read selection' }] },
          { role: 'assistant', text: 'Final answer' },
          { role: 'assistant', text: '' },
          ...initial.slice(2),
        ],
      }),
    ),
  )
  expect(host.querySelectorAll('.chat-message-tools')).toHaveLength(4)
  expect(host.querySelector('[data-message-index="1"] .chat-message-tools')).toBeNull()
  expect(host.querySelector('[data-message-index="3"] .chat-message-tools')).toBeNull()
  const final = host.querySelector('[data-message-index="2"]')!
  expect(final.querySelectorAll('.chat-message-tools')).toHaveLength(1)
  expect(final.querySelector('button[aria-label="Regenerate answer"]')).not.toBeNull()
  expect(final.querySelector('button[aria-label="Branch into new chat"]')).not.toBeNull()
  expect(final.querySelector('button[aria-label="Delete from here"]')).not.toBeNull()
  expect(host.querySelectorAll('.chat-question-row')).toHaveLength(2)
})

it('waits for the current reply to finish before showing its actions and keeps previous reply actions', () => {
  act(() => root.render(createElement(Probe, { busy: true })))
  expect(host.querySelector('[data-message-index="1"] .chat-message-tools')).not.toBeNull()
  expect(host.querySelector('[data-message-index="3"] .chat-message-tools')).toBeNull()
  act(() => root.render(createElement(Probe, { busy: false })))
  expect(host.querySelector('[data-message-index="3"] .chat-message-tools')).not.toBeNull()
})

it('switches file conversations from the history menu and restores each transcript and draft', async () => {
  await act(async () => {
    await actions(1).onBranch!()
  })
  const saved = JSON.parse(localStorage.getItem('nawa.editor-conversations:v1:p:c')!)
  const trigger = host.querySelector<HTMLButtonElement>(
    '.editor-chat-history-menu-anchor > button',
  )!
  expect(visible).toHaveLength(2)
  act(() => {
    trigger.click()
  })
  const rows = host.querySelectorAll<HTMLButtonElement>('.chat-history-select')
  expect(rows).toHaveLength(2)
  expect(rows[0].textContent).toBe(saved.chats[0].title)
  act(() => rows[0].click())
  expect(visible.map((message) => message.text)).toEqual(initial.map((message) => message.text))
  expect(currentDraft).toBe('draft')
  act(() => trigger.click())
  const nextRows = host.querySelectorAll<HTMLButtonElement>('.chat-history-select')
  expect(nextRows).toHaveLength(2)
  act(() => nextRows[1].click())
  expect(visible).toHaveLength(2)
  expect(currentDraft).toBe('')
})

it('keeps an archived editor conversation readable and restores its draft before edits', () => {
  const history = host.querySelector<HTMLButtonElement>(
    '.editor-chat-history-menu-anchor > button',
  )!
  act(() => history.click())
  const more = host.querySelector<HTMLButtonElement>('.chat-history-actions-anchor > button')!
  act(() => more.click())
  const archive = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
    (button) => button.textContent?.trim() === 'Archive',
  )!
  act(() => archive.click())
  expect(manager.archived).toBe(true)
  expect(actions(0).disabled).toBe(true)
  expect(visible.map((message) => message.text)).toEqual(initial.map((message) => message.text))
  expect(() => manager.retryAt(0)).toThrow('Restore')
  const restore = host.querySelector<HTMLButtonElement>(
    '.chat-session-toolbar[role="status"] button',
  )!
  act(() => restore.click())
  expect(manager.archived).toBe(false)
  expect(actions(0).disabled).toBe(false)
  expect(currentDraft).toBe('draft')
  expect(sent).not.toHaveBeenCalled()
})

it('journals draft text before the next timed native checkpoint', () => {
  act(() => root.unmount())
  localStorage.clear()
  vi.useFakeTimers()
  root = createRoot(host)
  act(() => root.render(createElement(Probe)))
  act(() => vi.advanceTimersByTime(500))
  act(() => changeProbeDraft('Recent edit'))
  const journal = JSON.parse(localStorage.getItem('nawa.editor-conversations:v1:p:c')!)
  expect(journal.chats[0].versions[0].draft).toBe('Recent edit')
})

it('closes conversation actions with Escape while keeping history open and restoring focus', () => {
  const history = host.querySelector<HTMLButtonElement>(
    '.editor-chat-history-menu-anchor > button',
  )!
  act(() => history.click())
  const more = host.querySelector<HTMLButtonElement>('.chat-history-actions-anchor > button')!
  act(() => more.click())
  const menu = host.querySelector<HTMLElement>('[role="menu"]')!
  expect(menu).not.toBeNull()
  expect(menu.getAttribute('popover')).toBe('manual')
  expect(document.activeElement).toBe(menu.querySelector('[role="menuitem"]'))
  act(() =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
    ),
  )
  expect(document.activeElement?.textContent).toContain('Full archive (JSON)')
  act(() =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    ),
  )
  expect(host.querySelector('[role="menu"]')).toBeNull()
  expect(host.querySelector('.chat-history-panel')).not.toBeNull()
  expect(document.activeElement).toBe(more)
})

it('keeps branch and delete available for a question without an answer', () => {
  act(() => root.render(createElement(Probe, { key: 'unanswered', seed: initial.slice(0, 1) })))
  const question = host.querySelector('.chat-question-row')!
  expect(question.querySelector('button[aria-label="Branch into new chat"]')).not.toBeNull()
  expect(question.querySelector('button[aria-label="Delete from here"]')).not.toBeNull()
})
