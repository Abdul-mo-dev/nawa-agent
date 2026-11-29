import { expect, it, vi } from 'vitest'
import { AgentLoop, type AgentStreamCallbacks, type AgentStreamRequest } from '../src'

it('omits unverified restored facts and rejects a source changing before finalization', async () => {
  let revision = 'saved-v1',
    snapshot = 'buffer-v1'
  let callbacks!: AgentStreamCallbacks
  const requests: AgentStreamRequest[] = [],
    error = vi.fn(),
    done = vi.fn()
  const loop = new AgentLoop({
    skill: {
      id: 'source',
      systemPrompt: '',
      tools: [],
      executeTool: () => ({ output: '', summary: '' }),
    },
    transport: {
      stream(request, cb) {
        requests.push(structuredClone(request))
        callbacks = cb
        return { cancel() {} }
      },
    },
    events: { onError: error, onDone: done },
  })
  loop.restore([
    { role: 'user', text: 'What is the total?' },
    { role: 'assistant', text: 'Old unverified total is 12345.' },
  ])
  loop.setSourceGuard({
    check: async () => ({ revision, description: 'Saved document' }),
    snapshot: () => snapshot,
  })
  loop.run('Check the current total')
  await vi.waitFor(() => expect(requests).toHaveLength(1))
  expect(JSON.stringify(requests[0])).not.toContain('Old unverified total is 12345')
  expect(JSON.stringify(requests[0])).toContain('What is the total?')
  revision = 'saved-v2'
  snapshot = 'buffer-v2'
  callbacks.onDelta('A stale total')
  callbacks.onDone()
  await vi.waitFor(() => expect(error).toHaveBeenCalled())
  expect(done).not.toHaveBeenCalled()
})

it('rejects source-integrity failures from composed skills at finalization', async () => {
  const error = vi.fn(),
    done = vi.fn()
  const loop = new AgentLoop({
    skill: {
      id: 'knowledge',
      systemPrompt: '',
      tools: [],
      executeTool: () => ({ output: '', summary: '' }),
      validateSources: async () => {
        throw new Error('Knowledge file changed')
      },
    },
    transport: {
      stream(_request, cb) {
        queueMicrotask(() => {
          cb.onDelta('Answer')
          cb.onDone()
        })
        return { cancel() {} }
      },
    },
    events: { onError: error, onDone: done },
  })
  loop.run('Answer from the file')
  await vi.waitFor(() =>
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Knowledge file changed')),
  )
  expect(done).not.toHaveBeenCalled()
})

it('finishes cancellation while an editor source check is still pending', async () => {
  let release!: (value: { revision: string; description: string }) => void
  const done = vi.fn(),
    stream = vi.fn()
  const loop = new AgentLoop({
    skill: {
      id: 'editor',
      systemPrompt: '',
      tools: [],
      executeTool: () => ({ output: '', summary: '' }),
    },
    transport: { stream },
    events: { onDone: done },
  })
  loop.setSourceGuard({
    check: () =>
      new Promise((resolve) => {
        release = resolve
      }),
  })
  loop.run('Read the current file')
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  loop.cancel()
  release({ revision: 'v1', description: 'Saved file' })
  await vi.waitFor(() =>
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ cancelled: true })),
  )
  expect(loop.busy).toBe(false)
  expect(stream).not.toHaveBeenCalled()
})

it('keeps explicitly requested earlier answers available as historical reference', async () => {
  const requests: AgentStreamRequest[] = [],
    done = vi.fn()
  const loop = new AgentLoop({
    skill: {
      id: 'editor',
      systemPrompt: '',
      tools: [],
      executeTool: () => ({ output: '', summary: '' }),
    },
    transport: {
      stream(request, callback) {
        requests.push(request)
        queueMicrotask(() => {
          callback.onDelta('That was the earlier answer.')
          callback.onDone()
        })
        return { cancel() {} }
      },
    },
    events: { onDone: done },
  })
  loop.restore([
    { role: 'user', text: 'What was the old total?' },
    { role: 'assistant', text: 'The old total was 12345.' },
  ])
  loop.setSourceGuard({
    check: async () => ({ revision: 'new-file-version', description: 'Saved source changed' }),
  })
  loop.run('Explain your previous answer')
  await vi.waitFor(() => expect(done).toHaveBeenCalled())
  expect(JSON.stringify(requests)).toContain('The old total was 12345.')
  expect(JSON.stringify(requests)).toContain('historical reference')
})
