/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultAiSettings } from '@nawa/ai-provider/browser'
import type {
  ConversationRecord,
  HistoryMessage,
  HistorySave,
} from '../src/shared/conversation-api'
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  mergeAppearancePreferences,
  type AppearancePreferences,
} from '../src/shared/appearance-preferences'
import { flushDetachedBuffers } from '../src/application/history/conversation-buffer'
import { PreviewAssistant } from '../src/renderer/src/PreviewAssistant'
import {
  appearanceStore,
  initializeAppearancePreferences,
  updateAppearancePreferences,
} from '../src/renderer/src/appearance/appearance-store'

let host: HTMLDivElement
let root: Root
let record: ConversationRecord
let preferences: AppearancePreferences
let receiveChange: ((next: AppearancePreferences) => void) | undefined
const preview = { path: '/work/notes.txt', name: 'notes.txt', sourceHash: 'snapshot' }

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() })
  localStorage.clear()
  preferences = { ...DEFAULT_APPEARANCE_PREFERENCES }
  record = {
    id: 'preview-conversation',
    folder: preview.path,
    folderName: preview.name,
    title: 'File conversation',
    createdAt: 1,
    updatedAt: 1,
    messageCount: 0,
    modelId: '',
    revision: 0,
    draft: '',
    messages: [],
    baselineId: null,
    lastChatAt: null,
  }
  Object.assign(window, {
    aiOffice: {
      getAiSettings: async () => defaultAiSettings(),
      getAppearancePreferences: async () => ({ ...preferences }),
      setAppearancePreferences: async (patch: Partial<AppearancePreferences>) => {
        preferences = mergeAppearancePreferences(preferences, patch)
        receiveChange?.(preferences)
        return { ...preferences }
      },
      onAppearancePreferencesChanged: (handler: (next: AppearancePreferences) => void) => {
        receiveChange = handler
        return () => {
          receiveChange = undefined
        }
      },
    },
    nawaHistory: {
      initialize: async () => ({ databasePath: 'test.sqlite', imported: 0 }),
      list: vi.fn(async () => ({ conversations: [structuredClone(record)], total: 1 })),
      get: async () => structuredClone(record),
      archive: vi.fn(async (_id: string, archived: boolean) => {
        record = { ...record, archivedAt: archived ? 123 : null, revision: record.revision + 1 }
      }),
      save: async (input: HistorySave) => {
        record = {
          ...record,
          revision: record.revision + 1,
          updatedAt: record.updatedAt + 1,
          modelId: input.modelId,
        }
        return { revision: record.revision, updatedAt: record.updatedAt, title: record.title }
      },
    },
  })
  await initializeAppearancePreferences()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
    await flushDetachedBuffers()
  })
  host.remove()
  appearanceStore.dispose()
  vi.unstubAllGlobals()
})

async function mount(messages: HistoryMessage[] = []) {
  record = { ...record, messages, messageCount: messages.length }
  await act(async () => root.render(createElement(PreviewAssistant, { preview })))
}

describe('file preview assistant decoration', () => {
  it('refreshes the active file conversation after archive and restore', async () => {
    record.draft = 'File draft'
    await mount([{ id: 'question', role: 'user', text: 'Summarize this file.', createdAt: 1 }])
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.nawa-chat-history')!.click()
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    const row = document
      .querySelector(`[data-conversation-id="${record.id}"]`)!
      .closest('.nawa-history-row')!
    act(() => row.querySelector<HTMLButtonElement>('[aria-label="Conversation actions"]')!.click())
    const archive = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      (button) => button.textContent?.trim() === 'Archive',
    )!
    await act(async () => archive.click())
    expect(record.archivedAt).toBeTruthy()
    expect(host.querySelector('textarea')!.readOnly).toBe(true)
    expect(host.querySelector('textarea')!.value).toBe('File draft')
    const restore = [...host.querySelectorAll<HTMLButtonElement>('.ws-chat-notice button')].find(
      (button) => button.textContent?.trim() === 'Restore',
    )!
    await act(async () => restore.click())
    expect(record.archivedAt).toBeNull()
    expect(host.querySelector('textarea')!.readOnly).toBe(false)
  })

  it('mounts the shared chat corner for an empty restored file conversation', async () => {
    await mount()
    const corner = host.querySelector<HTMLElement>(
      '.preview-assistant .ws-chat-scroll > [data-pattern-placement="chat"]',
    )
    expect(corner?.dataset.active).toBe('true')
    expect(corner?.dataset.patternStyle).toBe('arabesque')
    expect(host.querySelector('.ws-chat-empty')).not.toBeNull()
    expect(host.querySelector('.nawa-pattern-blank-space')).toBeNull()
    expect(host.querySelector('.ws-chat-composer [data-pattern-placement]')).toBeNull()
  })

  it('decorates only the remainder after restored messages and follows the app-wide chat switch', async () => {
    await mount([{ id: 'question', role: 'user', text: 'Summarize this file.', createdAt: 1 }])
    const log = host.querySelector<HTMLElement>('[role="log"]')!
    const remainder = log.querySelector<HTMLElement>('.nawa-pattern-blank-space')!
    const ornament = () => remainder.querySelector<HTMLElement>('[data-pattern-placement="chat"]')
    expect(log.lastElementChild).toBe(remainder)
    expect(remainder.previousElementSibling?.classList.contains('ws-chat-msg')).toBe(true)
    expect(remainder.previousElementSibling?.textContent).toContain('Summarize this file.')
    expect(ornament()?.dataset.active).toBe('true')
    expect(
      host.querySelector<HTMLElement>('.ws-chat-scroll > [data-pattern-placement]')?.dataset.active,
    ).toBe('false')
    expect(host.querySelector('.ws-chat-msg [data-pattern-placement]')).toBeNull()
    expect(host.querySelector('.ws-chat-composer [data-pattern-placement]')).toBeNull()

    await act(async () => {
      await updateAppearancePreferences({ pattern: 'floral', intensity: 'strong' })
    })
    expect(ornament()?.dataset.patternStyle).toBe('floral')
    expect(ornament()?.dataset.intensity).toBe('strong')
    await act(async () => {
      await updateAppearancePreferences({ chat: false })
    })
    expect(host.querySelector('[data-pattern-placement]')).toBeNull()
    expect(log.lastElementChild).toBe(remainder)
    expect(host.textContent).toContain('Summarize this file.')
    await act(async () => {
      await updateAppearancePreferences({ chat: true, pattern: 'none' })
    })
    expect(host.querySelector('[data-pattern-placement]')).toBeNull()
  })

  it('keeps loading and failed history initialization free of decoration', async () => {
    let fail!: (reason: unknown) => void
    const pending = new Promise<never>((_resolve, reject) => {
      fail = reject
    })
    vi.mocked(window.nawaHistory.list).mockImplementation(() => pending)
    await act(async () => root.render(createElement(PreviewAssistant, { preview })))
    expect(host.querySelector('[role="status"]')).not.toBeNull()
    expect(host.querySelector('[data-pattern-placement]')).toBeNull()
    await act(async () => {
      fail(new Error('File conversation is unavailable'))
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'File conversation is unavailable',
    )
    expect(host.querySelector('[data-pattern-placement]')).toBeNull()
    expect(host.querySelector('.nawa-pattern-blank-space')).toBeNull()
  })
})
