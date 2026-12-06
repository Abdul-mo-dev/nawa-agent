/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useChatSkills, prepareChatSkills, type ChatSkillsDraft } from '../src/chat-skills'

let root: ReturnType<typeof createRoot>, host: HTMLDivElement, latest: ChatSkillsDraft
function Probe({ identity }: { identity: string }) {
  latest = useChatSkills(identity)
  return null
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  window.nawaChatSkills = {
    available: async () => true,
    list: async () => [],
    import: async () => null,
    remove: async () => {},
    resolve: async (ids) => ids.map((id) => ({ name: id, body: 'Instructions for ' + id })),
  }
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  delete window.nawaChatSkills
  vi.unstubAllGlobals()
})

it('captures selected identities without consuming a later draft and resets on document changes', async () => {
  await act(async () => root.render(createElement(Probe, { identity: 'A' })))
  expect(latest.available).toBe(true)
  act(() => latest.toggle('one'))
  const queued = latest.capture()
  act(() => {
    latest.consume(queued)
    latest.toggle('two')
  })
  expect(queued).toEqual(['one'])
  expect(latest.capture()).toEqual(['two'])
  const options = await latest.prepare(queued)
  expect(options.skills).toEqual([{ name: 'one', body: 'Instructions for one' }])
  await act(async () => root.render(createElement(Probe, { identity: 'B' })))
  expect(latest.capture()).toEqual([])
})

it('fails a missing selected skill explicitly and bounds selection to four', async () => {
  await act(async () => root.render(createElement(Probe, { identity: 'A' })))
  act(() => {
    for (const id of ['one', 'two', 'three', 'four', 'five']) latest.toggle(id)
  })
  expect(latest.capture()).toHaveLength(4)
  window.nawaChatSkills!.resolve = async () => {
    throw new Error('Selected skill was removed')
  }
  expect(await prepareChatSkills(['one'])).toEqual({ preflightError: 'Selected skill was removed' })
  expect(await prepareChatSkills([])).toEqual({})
})

it('restores a bounded draft selection synchronously without resolving or executing it', async () => {
  await act(async () => root.render(createElement(Probe, { identity: 'A' })))
  const resolve = vi.spyOn(window.nawaChatSkills!, 'resolve')
  act(() => latest.restore(['one', '', 'one', 'two', 'three', 'four', 'five']))
  expect(latest.capture()).toEqual(['one', 'two', 'three', 'four'])
  expect(resolve).not.toHaveBeenCalled()
  act(() => latest.restore([]))
  expect(latest.capture()).toEqual([])
})
