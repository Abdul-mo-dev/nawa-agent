/** @vitest-environment jsdom */
import { act, createElement, Fragment, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultAiSettings, type AiSettings } from '@nawa/ai-provider'
import {
  AgentTaskOptionsMenu,
  type AgentTaskPreferences,
} from '../src/renderer/src/general-agent/AgentTaskOptions'

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, settings: AiSettings
let load: ReturnType<typeof vi.fn<() => Promise<AiSettings>>>, openModels: ReturnType<typeof vi.fn>
let current: AgentTaskPreferences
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
  return createElement(
    Fragment,
    {},
    createElement(AgentTaskOptionsMenu, {
      lang: 'en',
      modelId,
      disabled,
      loadSettings: load,
      value,
      onChange: (update) => setValue((previous) => ({ ...previous, ...update })),
      onOpenModels: openModels,
      workingFolder: '/workspace',
    }),
  )
}
const render = (props = {}) => act(async () => root.render(createElement(Harness, props)))
const trigger = () => host.querySelector<HTMLButtonElement>('button[aria-label="Task settings"]')!
const reasoning = () => host.querySelector<HTMLSelectElement>('select[aria-label="Reasoning"]')!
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

it('keeps the trigger compact, describes overrides and offers a Models handoff only when loading fails', async () => {
  await render()
  expect(trigger().textContent).toBe('Task settings')
  expect(trigger().getAttribute('aria-description')).toContain('Reasoning: High')
  expect(trigger().getAttribute('aria-description')).toContain('Automatic instructions off')
  expect(trigger().getAttribute('aria-description')).toContain('Allow reads in task folder')
  await act(async () => trigger().click())
  expect(document.activeElement).toBe(reasoning())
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
  expect(trigger().getAttribute('aria-expanded')).toBe('false')
})

it('refreshes reasoning on model-settings events and focus, visibly explaining an invalidated selection', async () => {
  await render()
  settings.providers.custom.policy!.reasoning!.levels = ['low']
  await act(async () => window.dispatchEvent(new Event('nawa:models-changed')))
  expect(current.reasoning).toBe('default')
  expect(host.querySelector('.agent-task-options-notice')!.textContent).toContain(
    'Model default is now selected',
  )
  expect(trigger().getAttribute('aria-expanded')).toBe('false')
  settings.providers.custom.policy!.reasoning!.levels = ['high']
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect([...reasoning().options].map((option) => option.value)).toEqual(['default', 'high'])
  await act(async () => {
    reasoning().value = 'high'
    reasoning().dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(current.reasoning).toBe('high')
  expect(host.querySelector('.agent-task-options-notice')).toBeNull()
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
  expect([...reasoning().options].map((option) => option.value)).toContain('high')
  expect(host.querySelector('.agent-task-options-notice')).toBeNull()
})
