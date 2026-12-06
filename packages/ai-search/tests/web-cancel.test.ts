import { afterEach, expect, it, vi } from 'vitest'
import { webSearch } from '../src'

afterEach(() => vi.unstubAllGlobals())

it('cancels the current provider without sending the query to fallbacks', async () => {
  const controller = new AbortController()
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    const signal = init?.signal
    if (!signal) throw new Error('Provider did not receive a cancellation signal')
    controller.abort()
    signal.throwIfAborted()
    throw new Error('Provider did not receive the cancellation signal')
  })
  vi.stubGlobal('fetch', fetch)
  await expect(
    webSearch('query', 1, { prefer: 'serper', serperKey: 'fixture' }, controller.signal),
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(fetch).toHaveBeenCalledTimes(1)
})
