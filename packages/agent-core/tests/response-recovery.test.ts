import { expect, it, vi } from 'vitest'
import { AgentLoop, type AgentSkill, type AgentTransport } from '../src'

function setup(options: Partial<ConstructorParameters<typeof AgentLoop>[0]> = {}) {
  let requests = 0
  const skill: AgentSkill = {
    id: 'test',
    systemPrompt: 'test',
    tools: [],
    executeTool: () => ({ output: '', summary: '' }),
    verifyResponse: (text) => (text === 'verified result' ? null : 'Return the executed result.'),
  }
  const transport: AgentTransport = {
    stream(_request, cb) {
      requests++
      queueMicrotask(() => {
        cb.onDelta('I will count the records.')
        cb.onDone()
      })
      return { cancel() {} }
    },
  }
  const done = vi.fn(),
    error = vi.fn(),
    visible = vi.fn()
  const validateResponse = vi.fn()
  const recoverResponse = vi.fn(() => 'verified result')
  const loop = new AgentLoop({
    skill,
    transport,
    validateResponse,
    recoverResponse,
    events: { onDone: done, onError: error, onText: visible },
    ...options,
  })
  return { loop, done, error, visible, validateResponse, recoverResponse, requests: () => requests }
}
it('uses one corrective attempt then validates, publishes and persists the recovered answer', async () => {
  const h = setup()
  h.loop.run('count records')
  await vi.waitFor(() => expect(h.done).toHaveBeenCalledOnce())
  expect(h.requests()).toBe(2)
  expect(h.validateResponse).toHaveBeenCalledWith('verified result', [])
  expect(h.done.mock.calls[0][0].text).toBe('verified result')
  expect(h.visible).toHaveBeenLastCalledWith('verified result')
  expect(h.loop.messages.at(-1)).toMatchObject({ text: 'verified result' })
  expect(h.error).not.toHaveBeenCalled()
})
it('does not publish a recovered answer when source validation fails', async () => {
  const h = setup({
    validateResponse() {
      throw new Error('Source generation changed')
    },
  })
  h.loop.run('count records')
  await vi.waitFor(() => expect(h.error).toHaveBeenCalledOnce())
  expect(h.error.mock.calls[0][0]).toContain('Source generation changed')
  expect(h.done).not.toHaveBeenCalled()
  expect(h.visible.mock.calls.flat()).not.toContain('verified result')
  expect(
    h.loop.messages.some(
      (message) => message.role !== 'tool' && message.text === 'verified result',
    ),
  ).toBe(false)
})
it('does not let recovery bypass the claimed-action verifier', async () => {
  const h = setup({ recoverResponse: () => 'unbacked replacement' })
  h.loop.run('count records')
  await vi.waitFor(() => expect(h.error).toHaveBeenCalledOnce())
  expect(h.validateResponse).not.toHaveBeenCalled()
  expect(h.done).not.toHaveBeenCalled()
})
it('still runs the remote verifier on a recovered answer', async () => {
  const h = setup({ verifyResponse: () => 'Remote verification failed' })
  h.loop.run('count records')
  await vi.waitFor(() => expect(h.error).toHaveBeenCalledOnce())
  expect(h.error.mock.calls[0][0]).toContain('Remote verification failed')
  expect(h.done).not.toHaveBeenCalled()
})
it('ignores a recovery that completes after cancellation and a fresh request', async () => {
  let resolve!: (text: string | null) => void
  const pending = new Promise<string | null>((done) => {
    resolve = done
  })
  const recover = vi.fn().mockReturnValueOnce(pending).mockReturnValue(null)
  const h = setup({ recoverResponse: recover })
  h.loop.run('old question')
  await vi.waitFor(() => expect(recover).toHaveBeenCalledOnce())
  h.loop.cancel()
  expect(h.done.mock.calls[0][0]).toMatchObject({
    cancelled: true,
    text: 'I will count the records.',
  })
  h.loop.run('new question')
  resolve('verified result')
  await vi.waitFor(() => expect(h.done).toHaveBeenCalledTimes(2))
  expect(h.done.mock.calls[1][0].text).toBe('I will count the records.')
  expect(h.visible.mock.calls.flat()).not.toContain('verified result')
})
it('does not invoke domain recovery for answer-only regeneration', async () => {
  const h = setup()
  h.loop.prepareAnswerRegeneration('previous explanation')
  h.loop.run('explain again')
  await vi.waitFor(() => expect(h.done).toHaveBeenCalledOnce())
  expect(h.recoverResponse).not.toHaveBeenCalled()
})
