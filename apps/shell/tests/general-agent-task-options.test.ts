/** @vitest-environment jsdom */
import { act, createElement, Fragment, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultAiSettings, type AiSettings } from '@nawa/ai-provider'
import {
  useAgentTaskControls,
  type AgentTaskPreferences,
} from '../src/renderer/src/general-agent/AgentTaskOptions'

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, settings: AiSettings
let load: ReturnType<typeof vi.fn<() => Promise<AiSettings>>>, openModels: ReturnType<typeof vi.fn>
let current: AgentTaskPreferences
let selectHigh: () => void
const supportedSettings = () => {
  const settings = defaultAiSettings()
  settings.provider = 'custom'
  settings.providers.custom = {
    apiKey: '',
    model: 'local',
    baseUrl: 'http://127.0.0.1:8080/v1',
    policy: {
      reasoning: { protocol: 'llama-cpp', levels: ['low', 'high'], defaultLevel: 'default' },
    },
  }
  return settings
}
function Harness({ disabled = false, modelId = '' }: { disabled?: boolean; modelId?: string }) {
  const [value, setValue] = useState<AgentTaskPreferences>({
    reasoning: 'high',
    projectInstructions: false,
    approvalMode: 'scoped-read',
  })
  current = value
  selectHigh = () => setValue((previous) => ({ ...previous, reasoning: 'high' }))
  const controls = useAgentTaskControls({
    lang: 'en',
    modelId,
    disabled,
    loadSettings: load,
    value,
    onChange: (update) => setValue((previous) => ({ ...previous, ...update })),
    onOpenModels: openModels,
    workingFolder: '/workspace',
  })
  return createElement(
    Fragment,
    {},
    controls.menuItems,
    controls.panel,
    controls.notice && createElement('p', { role: 'alert' }, controls.notice),
  )
}
const render = (props = {}) => act(async () => root.render(createElement(Harness, props)))
const trigger = () => host.querySelector<HTMLButtonElement>('button[role="menuitem"]')!
const dialog = () => host.querySelector('dialog')!
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  settings = supportedSettings()
  load = vi.fn(async () => structuredClone(settings))
  openModels = vi.fn()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it('shows the captured approval and instruction settings and offers a Models handoff on failure', async () => {
  await render()
  expect(trigger().textContent).toContain('Agent settings')
  dialog().showModal = () => {
    dialog().open = true
  }
  dialog().close = () => {
    dialog().open = false
  }
  await act(async () => trigger().click())
  expect(dialog().open).toBe(true)
  expect(dialog().querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false)
  expect(dialog().querySelector('select')!.value).toBe('scoped-read')
  expect(host.textContent).toContain('Automatically load project instructions')
  expect(host.textContent).toContain('approved file reads remain available')
  expect(host.textContent).not.toContain('Configure model controls')
  load.mockRejectedValueOnce(new Error('Model settings unavailable'))
  await act(async () => window.dispatchEvent(new Event('nawa:models-changed')))
  expect(host.textContent).toContain('Could not load model controls.')
  const models = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'Configure model controls',
  )!
  await act(async () => models.click())
  expect(openModels).toHaveBeenCalledOnce()
  expect(dialog().open).toBe(false)
  expect(dialog().open).toBe(false)
})

it('refreshes reasoning on model-settings events and focus, visibly explaining an invalidated selection', async () => {
  await render()
  settings.providers.custom.policy!.reasoning!.levels = ['low']
  await act(async () => window.dispatchEvent(new Event('nawa:models-changed')))
  expect(current.reasoning).toBe('default')
  expect(host.querySelector('[role="alert"]')!.textContent).toContain(
    'Model default is now selected',
  )
  expect(dialog().open).toBe(false)
  settings.providers.custom.policy!.reasoning!.levels = ['high']
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect(load).toHaveBeenCalledTimes(3)
  await act(async () => selectHigh())
  expect(current.reasoning).toBe('high')
  expect(host.querySelector('[role="alert"]')).toBeNull()
})

it('does not let an earlier model response erase restored reasoning while the task controls are disabled', async () => {
  let finish!: (settings: AiSettings) => void
  load.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  await render()
  settings.chatModels = [
    {
      id: 'restored',
      name: 'Restored model',
      provider: 'custom',
      config: settings.providers.custom,
    },
  ]
  await render({ disabled: true, modelId: 'restored' })
  const earlier = supportedSettings()
  earlier.providers.custom.policy!.reasoning!.levels = ['low']
  await act(async () => finish(earlier))
  expect(current.reasoning).toBe('high')
  await act(async () => window.dispatchEvent(new Event('nawa:models-changed')))
  expect(load).toHaveBeenCalledTimes(1)
  await render({ disabled: false, modelId: 'restored' })
  expect(current.reasoning).toBe('high')
  expect(load).toHaveBeenCalledTimes(2)
  expect(host.querySelector('[role="alert"]')).toBeNull()
})
