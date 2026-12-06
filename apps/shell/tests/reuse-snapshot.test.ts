import { expect, it, vi } from 'vitest'
import { reuseUnchangedEntries } from '../src/shared/reuse-snapshot'
import { ConversationBuffer } from '../src/application/history/conversation-buffer'
import type { ConversationRecord, HistoryMessage } from '../src/shared/conversation-api'

const messages: HistoryMessage[] = [
  { id: 'q', role: 'user', text: 'Question', createdAt: 1 },
  {
    id: 'a',
    role: 'assistant',
    text: 'Answer',
    createdAt: 2,
    citations: [{ id: 'RAG:1', path: '/notes.txt', locator: 'line 1', sourceHash: 'old' }],
    request: { id: 'run', phase: 'final', outcome: 'running' },
  },
]

it('reuses the full array only when all fields and ordering are unchanged', () => {
  const cloned = structuredClone(messages)
  expect(reuseUnchangedEntries(messages, cloned)).toBe(messages)
  expect(cloned).not.toBe(messages)
  const reordered = reuseUnchangedEntries(messages, [...cloned].reverse())
  expect(reordered).not.toBe(messages)
  expect(reordered).toEqual([...messages].reverse())
  expect(reordered[0]).toBe(messages[1])
  expect(reuseUnchangedEntries(messages, [cloned[0]!])).toEqual([messages[0]])
})

it.each([
  (message: HistoryMessage) => {
    message.text += ' updated'
  },
  (message: HistoryMessage) => {
    message.citations![0]!.sourceHash = 'changed'
  },
  (message: HistoryMessage) => {
    message.citations!.push({ id: 'RAG:2', path: '/b.txt', locator: 'line 2', sourceHash: 'b' })
  },
  (message: HistoryMessage) => {
    message.request!.outcome = 'completed'
  },
  (message: HistoryMessage) => {
    message.scope = { opened: '/new', files: [], directories: [] }
  },
  (message: HistoryMessage) => {
    delete message.request
  },
  (message: HistoryMessage) => {
    message.error = true
  },
])('retains only unchanged entries when any nested metadata changes (%#)', (change) => {
  const incoming = structuredClone(messages)
  change(incoming[1]!)
  const next = reuseUnchangedEntries(messages, incoming)
  expect(next[0]).toBe(messages[0])
  expect(next[1]).toBe(incoming[1])
  expect(next).toEqual(incoming)
  expect(messages[1]!.request!.outcome).toBe('running')
})

it('retains settled rows across remote snapshots without treating streamed files as saved', () => {
  const record: ConversationRecord = {
    id: 'chat',
    folder: null,
    folderName: 'Workspace',
    title: 'Chat',
    createdAt: 1,
    updatedAt: 2,
    messageCount: 2,
    modelId: 'model',
    revision: 1,
    draft: '',
    messages,
    baselineId: null,
    lastChatAt: null,
  }
  const buffer = new ConversationBuffer(record, { save: vi.fn() })
  const running = structuredClone(record)
  running.messages[1]!.text += ' streamed'
  buffer.adoptRemote(running, false, null, async () => {})
  expect(buffer.getSnapshot().messages[0]).toBe(messages[0])
  expect(buffer.getSnapshot().messages[1]).toBe(running.messages[1])
  expect(buffer.hasSavedRequest(buffer.getSnapshot().messages[1]!)).toBe(false)
  const terminal = structuredClone(running)
  terminal.messages[1]!.request!.outcome = 'completed'
  buffer.adoptRemote(terminal, true, null, async () => {})
  expect(buffer.hasSavedRequest(buffer.getSnapshot().messages[1]!)).toBe(true)
  expect(buffer.getSnapshot().messages[1]!.request!.outcome).toBe('completed')
})
