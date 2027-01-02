import type { AgentStreamCallbacks, AgentStreamRequest, AgentTransport } from '@nawa/agent-core'
import { defaultAiSettings } from '@nawa/ai-provider'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type {
  ConversationHistoryApi,
  ConversationRecord,
  HistorySave,
} from '../src/shared/conversation-api'
import type { DirectoryActionsApi } from '../src/shared/directory-actions-api'
import { selectionKey, selectionSnapshot } from '../src/application/ai/directory-selection'
import { ApprovalController } from '../src/application/directory-actions/controller'
import { WorkflowController } from '../src/application/directory-actions/workflow-controller'
import { ConversationBuffer } from '../src/application/history/conversation-buffer'
import { WorkspaceChatRunCoordinator } from '../src/application/workspace/workspace-run'

const selection = selectionSnapshot(null, [], [])

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function saveResult(input: HistorySave) {
  return { revision: input.revision + 1, updatedAt: Date.now(), title: 'Conversation' }
}

function fixture(messages: ConversationRecord['messages'] = []) {
  const now = Date.now()
  const record: ConversationRecord = {
    id: 'conversation',
    folder: null,
    folderName: 'Workspace',
    title: 'Conversation',
    createdAt: now,
    updatedAt: now,
    messageCount: messages.length,
    modelId: '',
    revision: 0,
    draft: '',
    messages,
    baselineId: null,
    lastChatAt: null,
  }
  const save = vi.fn(async (input: HistorySave) => saveResult(input))
  const buffer = new ConversationBuffer(record, { save } as ConversationHistoryApi)
  const notice = vi.fn()
  const onSaved = vi.fn()
  const pauseQueue = vi.fn()
  const streams: Array<{
    request: AgentStreamRequest
    callbacks: AgentStreamCallbacks
    cancel: ReturnType<typeof vi.fn>
  }> = []
  const transport: AgentTransport = {
    stream(request, callbacks) {
      const cancel = vi.fn(() => callbacks.onDone())
      streams.push({ request, callbacks, cancel })
      return { cancel }
    },
  }
  const coordinator = new WorkspaceChatRunCoordinator({
    buffer,
    approvals: new ApprovalController(),
    workflow: new WorkflowController(),
    directoryApi: () => ({}) as DirectoryActionsApi,
    fileApi: () => ({ listWorkspaceFolder: vi.fn(), readFolderChatFile: vi.fn() }),
    loadSettings: async () => defaultAiSettings(),
    transport: () => transport,
    language: () => 'en',
    pauseQueue,
    notice,
    onSaved,
  })
  const phases: string[] = []
  coordinator.subscribe(() => phases.push(coordinator.getSnapshot().phase))
  coordinator.setMounted(true)
  return { buffer, coordinator, notice, onSaved, pauseQueue, phases, save, streams }
}

beforeEach(() => {
  // Keep text buffered until a lifecycle transition explicitly flushes it.
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
})

afterEach(() => vi.unstubAllGlobals())

it('checkpoints the request before dispatch and verifies the answer before saving it', async () => {
  const { buffer, coordinator, notice, onSaved, phases, save, streams } = fixture()
  const firstSave = deferred()
  const answerSave = deferred()
  save.mockImplementationOnce(async (input) => {
    await firstSave.promise
    return saveResult(input)
  })
  save.mockImplementationOnce(async (input) => {
    await answerSave.promise
    return saveResult(input)
  })

  const started = coordinator.send(selection, undefined, { question: 'Hello' })
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  expect(notice.mock.calls).toEqual([[null]])
  expect(coordinator.getSnapshot()).toMatchObject({ phase: 'saving-request', busy: true })
  expect(streams).toHaveLength(0)
  expect(save.mock.calls[0][0].messages[0]).toMatchObject({
    text: 'Hello',
    request: { phase: 'user', outcome: 'running' },
  })

  firstSave.resolve()
  await started
  await vi.waitFor(() => expect(streams).toHaveLength(1))
  streams[0].callbacks.onDelta('Ready to help.')
  streams[0].callbacks.onDone()

  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2))
  expect(coordinator.getSnapshot()).toMatchObject({ phase: 'saving-answer', busy: false })
  expect(save.mock.calls[1][0].messages.at(-1)).toMatchObject({
    text: 'Ready to help.',
    streaming: false,
    request: { phase: 'final', outcome: 'completed', evidence: [] },
  })
  expect(phases).toEqual([
    'preparing',
    'saving-request',
    'responding',
    'verifying',
    'saving-answer',
  ])

  answerSave.resolve()
  await vi.waitFor(() => expect(coordinator.getSnapshot().phase).toBe('completed'))
  expect(onSaved).toHaveBeenCalledTimes(2)
  expect(buffer.getSnapshot().messages[1].activity?.steps).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: 'history.save', status: 'completed' })]),
  )
})

it('does not dispatch after Stop during a pending request checkpoint', async () => {
  const { buffer, coordinator, onSaved, save, streams } = fixture()
  const firstSave = deferred()
  save.mockImplementationOnce(async (input) => {
    await firstSave.promise
    return saveResult(input)
  })
  const started = coordinator.send(selection, undefined, { question: 'Hello' })
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))

  coordinator.cancel()
  firstSave.resolve()
  await started
  expect(coordinator.getSnapshot()).toMatchObject({ phase: 'cancelled', busy: false })
  expect(streams).toHaveLength(0)
  expect(onSaved).not.toHaveBeenCalled()
  expect(buffer.getSnapshot().messages).toMatchObject([
    { request: { outcome: 'cancelled' } },
    { streaming: false, error: true, request: { outcome: 'cancelled' } },
  ])
})

it('preserves buffered text on unmount and ignores a stopped stream after a new run starts', async () => {
  const { buffer, coordinator, notice, pauseQueue, streams } = fixture()
  await coordinator.send(selection, undefined, { question: 'First' })
  await vi.waitFor(() => expect(streams).toHaveLength(1))
  streams[0].callbacks.onDelta('Partial answer')

  coordinator.setMounted(false)
  expect(streams[0].cancel).toHaveBeenCalledOnce()
  expect(buffer.getSnapshot().messages[1]).toMatchObject({
    text: 'Partial answer',
    request: { outcome: 'cancelled' },
  })

  coordinator.setMounted(true)
  await coordinator.send(selection, undefined, { question: 'Second' })
  await vi.waitFor(() => expect(streams).toHaveLength(2))
  streams[0].callbacks.onError('old stream failed')
  streams[0].callbacks.onDelta('stale answer')
  expect(coordinator.getSnapshot()).toMatchObject({ phase: 'responding', busy: true })
  expect(buffer.getSnapshot().messages[1].text).toBe('Partial answer')
  expect(buffer.getSnapshot().messages.at(-1)?.text).toBe('')
  expect(notice).not.toHaveBeenCalledWith('old stream failed')
  expect(pauseQueue).not.toHaveBeenCalled()
  coordinator.cancel()
})

it('retains a verified answer and reports a failed final save', async () => {
  const { buffer, coordinator, notice, onSaved, save, streams } = fixture()
  save.mockImplementationOnce(async (input) => saveResult(input))
  save.mockRejectedValueOnce(new Error('History is unavailable'))
  await coordinator.send(selection, undefined, { question: 'Hello' })
  await vi.waitFor(() => expect(streams).toHaveLength(1))
  streams[0].callbacks.onDelta('Ready to help.')
  streams[0].callbacks.onDone()

  await vi.waitFor(() => expect(coordinator.getSnapshot().phase).toBe('save-failed'))
  expect(notice).not.toHaveBeenCalledWith('History is unavailable')
  expect(buffer.error).toBeTruthy()
  expect(onSaved).toHaveBeenCalledTimes(1)
  expect(buffer.getSnapshot().messages.at(-1)).toMatchObject({
    text: 'Ready to help.',
    request: { phase: 'final', outcome: 'completed' },
  })
  expect(buffer.getSnapshot().messages[1].activity?.steps).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: 'history.save', status: 'failed' })]),
  )
})

it('includes only current-selection receipt fields in the model request', async () => {
  const oldScope = selectionSnapshot('/old', ['/old/previous.docx'], [])
  const newScope = selectionSnapshot('/new', ['/new/current.docx'], [])
  const { coordinator, streams } = fixture(
    [oldScope, newScope].map((scope, index) => ({
      id: `receipt-${index}`,
      role: 'assistant',
      text: 'A local receipt',
      createdAt: index,
      contextKey: selectionKey(scope),
      request: {
        id: `action-${index}`,
        phase: 'receipt',
        outcome: 'completed',
        action: {
          path: scope.files[0],
          operation: 'update',
          backup: '/private/local-history-backup.docx',
          bytes: 42,
        },
      },
    })),
  )
  await coordinator.send(newScope, undefined, { question: 'List the selected files' })
  await vi.waitFor(() => expect(streams).toHaveLength(1))
  const outbound = JSON.stringify(streams[0].request)
  expect(outbound).toContain('/new/current.docx')
  expect(outbound).not.toContain('/old/previous.docx')
  expect(outbound).not.toContain('/private/local-history-backup.docx')
  coordinator.cancel()
})

it('keeps partial answer text separate from provider failures and does not save response bodies', async () => {
  const { buffer, coordinator, streams } = fixture()
  await coordinator.send(selection, undefined, { question: 'Hello' })
  await vi.waitFor(() => expect(streams).toHaveLength(1))
  streams[0].callbacks.onDelta('Partial response')
  streams[0].callbacks.onError('HTTP 429 PRIVATE_PROVIDER_PAYLOAD')
  await vi.waitFor(() => expect(coordinator.getSnapshot().phase).toBe('failed'))
  const last = buffer.getSnapshot().messages.at(-1)
  expect(last).toMatchObject({
    error: true,
    text: 'Partial response',
    request: { failure: 'busy', outcome: 'failed' },
  })
  expect(JSON.stringify(last)).not.toContain('PRIVATE_PROVIDER_PAYLOAD')
})
