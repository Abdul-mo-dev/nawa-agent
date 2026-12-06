/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChatModelPicker } from '../src/ChatModelPicker'

let host: HTMLDivElement, root: ReturnType<typeof createRoot>
const models = [
  { id: 'local', name: 'Local', provider: 'custom', config: { model: 'local-model' } },
  { id: 'remote', name: 'Remote', provider: 'custom', config: { model: 'remote-model' } },
]
let load: ReturnType<typeof vi.fn>, change: ReturnType<typeof vi.fn>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  load = vi.fn(async () => ({ chatModels: models, defaultChatModelId: 'local' }))
  change = vi.fn()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})
const render = (initialId = '', storageKey?: string) =>
  act(async () =>
    root.render(
      createElement(ChatModelPicker, {
        loadSettings: load,
        onChange: change,
        compact: true,
        initialId,
        storageKey,
      }),
    ),
  )

it('distinguishes the default profile from explicitly selecting the same model in a compact picker', async () => {
  await render()
  const options = [...host.querySelectorAll('option')]
  expect(options.find((option) => option.value === '')!.textContent).toBe('Default · Local')
  expect(options.find((option) => option.value === 'local')!.textContent).toBe('Local')
  expect(change).toHaveBeenLastCalledWith('')
})

it('honors a restored conversation model and validates changes without falling back from a missing profile', async () => {
  localStorage.setItem('model-choice', 'local')
  await render('', 'model-choice')
  expect(host.querySelector('select')!.value).toBe('local')
  await render('remote', 'model-choice')
  expect(host.querySelector('select')!.value).toBe('remote')
  expect(change).toHaveBeenLastCalledWith('remote')
  load.mockResolvedValue({ chatModels: [models[0]], defaultChatModelId: 'local' })
  await act(async () => window.dispatchEvent(new Event('nawa:models-changed')))
  expect(host.querySelector('select')!.value).toBe('remote')
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('removed')
  expect(change).toHaveBeenLastCalledWith('remote')
})
