import { expect, it, vi } from 'vitest'
import { ConversationBuffer } from '../src/application/history/conversation-buffer'
import { RemoteWorkspaceRun } from '../src/renderer/src/chat/remote-workspace-run'
import type { ConversationRecord } from '../src/shared/conversation-api'
import type {
  WorkspaceRunApi,
  WorkspaceRunSnapshot,
  WorkspaceRunStart,
} from '../src/shared/workspace-run-api'
import { createDraftApi } from './helpers/draft-api'

const record = (revision = 1): ConversationRecord => ({
  id: 'conversation',
  title: 'Chat',
  folder: '/work',
  folderName: 'work',
  createdAt: 0,
  updatedAt: 0,
  messageCount: 0,
  modelId: '',
  revision,
  draft: 'Original prompt',
  draftRevision: 0,
  messages: [],
  baselineId: null,
  lastChatAt: null,
})
const scope = { opened: '/work', files: [], directories: [] }
const snapshot = (input: WorkspaceRunStart, terminal = true): WorkspaceRunSnapshot => ({
  token: `run:${input.requestId}`,
  requestId: input.requestId,
  sequence: terminal ? 3 : 1,
  record: {
    ...record(input.revision + 1),
    draft: '',
    messages: [
      { id: 'u', role: 'user', text: input.options!.question, createdAt: 1 },
      ...(terminal
        ? [{ id: 'a', role: 'assistant' as const, text: 'Finished', createdAt: 2 }]
        : []),
    ],
  },
  view: {
    phase: terminal ? 'completed' : 'responding',
    busy: !terminal,
    selection: scope,
    activityMessageId: null,
    explanationOnly: false,
  },
  approval: null,
  workflow: null,
  notice: null,
  saving: false,
  saveError: null,
  submitted: true,
  terminal,
})
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
function fixture(initial = record()) {
  let current: WorkspaceRunSnapshot | null = null
  let changed = (_id: string) => {}
  const drafts = createDraftApi({ [initial.id]: initial.draft })
  const buffer = new ConversationBuffer(initial, {
    ...drafts,
    save: async (input) => ({ revision: input.revision + 1, updatedAt: 1, title: 'Chat' }),
  })
  const api: WorkspaceRunApi = {
    start: vi.fn(async (input) => {
      current = snapshot(input)
      return current
    }),
    get: vi.fn(async () => current),
    list: vi.fn(async () => []),
    stop: vi.fn(async () => {}),
    approve: vi.fn(async () => {}),
    respond: vi.fn(async () => {}),
    retrySave: vi.fn(async () => {}),
    onChanged: (callback) => {
      changed = callback
      return () => {}
    },
  }
  const notice = vi.fn()
  const run = new RemoteWorkspaceRun(api, buffer, () => 'en', notice, vi.fn(), vi.fn())
  return {
    api,
    buffer,
    drafts,
    run,
    notice,
    setCurrent: (next: WorkspaceRunSnapshot) => {
      current = next
    },
    changed: () => changed(initial.id),
  }
}

it('reconciles a completed accepted request after its start response is lost', async () => {
  const f = fixture()
  vi.mocked(f.api.start).mockImplementation(async (input) => {
    f.setCurrent(snapshot(input))
    throw new Error('Lost response')
  })
  f.run.setMounted(true)
  await settle()
  await f.run.send(scope, undefined, undefined, undefined, 'high')
  expect(f.api.start).toHaveBeenCalledWith(expect.objectContaining({ reasoning: 'high' }))
  expect(f.run.getSnapshot().phase).toBe('completed')
  expect(f.buffer.getSnapshot().messages.map((message) => message.text)).toEqual([
    'Original prompt',
    'Finished',
  ])
  expect(f.buffer.getSnapshot().draft).toBe('')
  expect(f.buffer.getSnapshot().revision).toBe(2)
  expect(f.api.get).toHaveBeenCalledWith('conversation', expect.any(String))
  f.run.setMounted(false)
})

it('ignores an older in-flight terminal refresh while a new request is starting', async () => {
  const f = fixture(record(5))
  let resolveOld!: (next: WorkspaceRunSnapshot) => void
  let accept!: (next: WorkspaceRunSnapshot) => void
  let submitted!: WorkspaceRunStart
  vi.mocked(f.api.get).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOld = resolve
      }),
  )
  vi.mocked(f.api.start).mockImplementation((input) => {
    submitted = input
    return new Promise((resolve) => {
      accept = resolve
    })
  })
  f.run.setMounted(true)
  const sending = f.run.send(scope)
  await settle()
  resolveOld(
    snapshot({
      id: 'conversation',
      requestId: 'old',
      revision: 0,
      scope,
      language: 'en',
      options: { question: 'Old prompt' },
    }),
  )
  await settle()
  expect(f.buffer.getSnapshot().revision).toBe(5)
  expect(f.buffer.getSnapshot().draft).toBe('Original prompt')
  expect(f.run.busy).toBe(true)
  const next = snapshot(submitted)
  f.setCurrent(next)
  accept(next)
  await sending
  expect(f.buffer.getSnapshot().revision).toBe(6)
  f.run.setMounted(false)
})

it('retries an ambiguous acceptance with the same request and preserves newer typing', async () => {
  const f = fixture()
  let submitted!: WorkspaceRunStart
  vi.mocked(f.api.start).mockImplementationOnce(async (input) => {
    submitted = input
    throw new Error('Transport unavailable')
  })
  vi.mocked(f.api.get).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('Offline'))
  f.run.setMounted(true)
  await settle()
  await f.run.send(scope)
  expect(f.run.needsReconnect).toBe(true)
  expect(f.run.busy).toBe(true)
  f.buffer.edit((value) => ({ ...value, draft: 'Next request typed during reconnect' }))
  await f.buffer.flush()
  await f.run.reconnect()
  expect(f.api.start).toHaveBeenNthCalledWith(2, submitted)
  expect(f.buffer.getSnapshot().messages[0]?.text).toBe('Original prompt')
  expect(f.buffer.getSnapshot().draft).toBe('Next request typed during reconnect')
  expect(f.run.needsReconnect).toBe(false)
  f.run.setMounted(false)
})

it('releases a definitively rejected submission without losing its saved draft', async () => {
  const f = fixture()
  vi.mocked(f.api.start).mockRejectedValue(new Error('Choose a configured model.'))
  f.run.setMounted(true)
  await settle()
  await f.run.send(scope)
  expect(f.run.busy).toBe(false)
  expect(f.run.needsReconnect).toBe(false)
  expect(f.buffer.getSnapshot().draft).toBe('Original prompt')
  expect(f.notice).toHaveBeenLastCalledWith('Check the selected model and its connection settings.')
  f.run.setMounted(false)
})

it('preserves the draft until the submitted user message is durably checkpointed', async () => {
  const f = fixture()
  let input!: WorkspaceRunStart
  vi.mocked(f.api.start).mockImplementation(async (value) => {
    input = value
    const pending = {
      ...snapshot(value, false),
      submitted: false,
      record: record(),
      saveError: 'Disk unavailable',
      view: { ...snapshot(value, false).view, phase: 'save-failed' as const, busy: false },
    }
    f.setCurrent(pending)
    return pending
  })
  f.run.setMounted(true)
  await settle()
  await f.run.send(scope)
  expect(f.buffer.getSnapshot().draft).toBe('Original prompt')
  expect((await f.drafts.getDraft('conversation')).text).toBe('Original prompt')
  f.setCurrent({ ...snapshot(input, false), sequence: 2 })
  f.changed()
  await settle()
  expect(f.buffer.getSnapshot().draft).toBe('')
  f.run.setMounted(false)
})

it('honors Stop while the draft is still flushing without starting backend work', async () => {
  const f = fixture()
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const begin = f.buffer.beginRemote.bind(f.buffer)
  vi.spyOn(f.buffer, 'beginRemote').mockImplementation(async (retry) => {
    await pending
    return begin(retry)
  })
  f.run.setMounted(true)
  await settle()
  const sending = f.run.send(scope)
  f.run.cancel()
  release()
  await sending
  expect(f.api.start).not.toHaveBeenCalled()
  expect(f.run.busy).toBe(false)
  expect(f.buffer.getSnapshot().draft).toBe('Original prompt')
  f.run.setMounted(false)
})

it('rejects a stale nonterminal fetch even after the new submission attempt has resolved', async () => {
  const f = fixture()
  let resolveOld!: (next: WorkspaceRunSnapshot) => void
  vi.mocked(f.api.get).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOld = resolve
      }),
  )
  vi.mocked(f.api.start).mockImplementation(async (input) => {
    const next = snapshot(input, false)
    f.setCurrent(next)
    return next
  })
  f.run.setMounted(true)
  await f.run.send(scope)
  const old = snapshot(
    {
      id: 'conversation',
      requestId: 'old',
      revision: 1,
      scope,
      language: 'en',
      options: { question: 'An old task' },
    },
    false,
  )
  resolveOld(old)
  await settle()
  expect(f.buffer.getSnapshot().messages[0]?.text).toBe('Original prompt')
  expect(f.run.busy).toBe(true)
  f.run.setMounted(false)
})
