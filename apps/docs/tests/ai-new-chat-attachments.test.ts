import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { editorExtensions } from '../src/renderer/editor/extensions'
import { AiPanel } from '../src/renderer/ai/AiPanel'
import { t } from '../src/renderer/i18n/locale'
import { AI_PROVIDERS, type AiSettings } from '../src/shared/ipc'

// A fresh chat must not inherit staged files, while the previous chat keeps
// those references with its draft so they can be restored together.

const settings: AiSettings = {
  provider: 'anthropic',
  providers: Object.fromEntries(
    AI_PROVIDERS.map((p) => [p.id, { apiKey: '', model: p.defaultModel }]),
  ) as AiSettings['providers'],
}

function createEditor(): Editor {
  return new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: {
      type: 'doc',
      content: [
        {
          type: 'docParagraph',
          attrs: { docxIndex: 0 },
          content: [{ type: 'text', text: 'EVs market research' }],
        },
      ],
    },
  })
}

function mount(element: React.ReactElement): { container: HTMLElement; cleanup: () => void } {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root: Root = createRoot(container)
  act(() => root.render(element))
  return {
    container,
    cleanup: () => {
      act(() => root.unmount())
      container.remove()
    },
  }
}

function panelProps(editor: Editor) {
  return { editor, blocks: [], settings, open: true }
}

const HISTORY = [{ role: 'user', text: 'earlier question' }]

function mockApis() {
  const win = window as unknown as {
    projectApi?: unknown
    desktop?: unknown
  }
  const previousApi = win.projectApi
  const previousDesktop = win.desktop
  win.projectApi = {
    resolveChat: vi.fn(async () => ({ projectId: 'p', chatId: 'c' })),
    loadChat: vi.fn(async () => HISTORY),
  }
  win.desktop = {
    pickAttachments: vi.fn(async () => ({
      accepted: [{ path: '/tmp/plan.png', name: 'plan.png', ext: 'png', sizeBytes: 128 }],
      rejected: [],
    })),
    readAttachmentImage: vi.fn(async () => ({ ok: false })),
  }
  return () => {
    win.projectApi = previousApi
    win.desktop = previousDesktop
  }
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

beforeAll(() => {
  Element.prototype.scrollTo ??= () => {}
})

describe('AiPanel new chat attachments', () => {
  it('starts with a fresh draft and restores staged files with the previous conversation', async () => {
    localStorage.clear()
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1000)
    const viewportHeight = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockReturnValue(200)
    const restoreApis = mockApis()
    try {
      const editor = createEditor()
      const { container, cleanup } = mount(createElement(AiPanel, panelProps(editor)))
      try {
        await flush()
        await flush()
        // Stage a file through the attach button.
        act(() =>
          container
            .querySelector<HTMLButtonElement>('.nawa-chat-header-controls .nawa-composer-add')!
            .click(),
        )
        const attach = container.querySelector<HTMLButtonElement>('.nawa-context-actions > button')
        expect(attach).not.toBeNull()
        await act(async () => {
          attach!.click()
          await new Promise((resolve) => setTimeout(resolve, 0))
        })
        await flush()
        expect(container.querySelector('.ai-attachments')).not.toBeNull()
        const input = container.querySelector<HTMLTextAreaElement>('.ai-input-box textarea')!
        act(() => {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
            input,
            'Summarize the attached plan',
          )
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })

        // New chat clears the composer strip (transcript goes with it).
        const button = container.querySelector<HTMLButtonElement>(
          `button[aria-label="${t('aiNewChatTitle')}"]`,
        )
        expect(button).not.toBeNull()
        const log = container.querySelector<HTMLDivElement>('.nawa-editor-chat-scroll')!
        act(() => {
          log.scrollTop = 120
          log.dispatchEvent(new Event('scroll', { bubbles: true }))
        })
        expect(container.querySelector('.nawa-jump-to-latest')).not.toBeNull()
        act(() => button!.click())
        expect(container.querySelector('.ai-attachments')).toBeNull()
        expect(container.querySelectorAll('.ai-msg-historic').length).toBe(0)
        expect(input.value).toBe('')
        expect(log.scrollTop).toBe(800)
        expect(container.querySelector('.nawa-jump-to-latest')).toBeNull()
        act(() => {
          log.scrollTop = 160
          log.dispatchEvent(new Event('scroll', { bubbles: true }))
        })
        act(() =>
          container
            .querySelector<HTMLButtonElement>('.editor-chat-history-menu-anchor > button')!
            .click(),
        )
        const previous = [
          ...container.querySelectorAll<HTMLButtonElement>('.chat-history-select'),
        ].find((row) => row.textContent === 'earlier question')!
        expect(previous).toBeDefined()
        act(() => previous.click())
        expect(log.scrollTop).toBe(800)
        expect(container.querySelector('.nawa-jump-to-latest')).toBeNull()
        expect(input.value).toBe('Summarize the attached plan')
        expect(container.querySelector('.ai-attachments')).not.toBeNull()
        expect(container.querySelector('.ai-attachments [data-tip="/tmp/plan.png"]')).not.toBeNull()
      } finally {
        cleanup()
        editor.destroy()
      }
    } finally {
      restoreApis()
      height.mockRestore()
      viewportHeight.mockRestore()
    }
  })
})
