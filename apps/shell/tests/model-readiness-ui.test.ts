/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  defaultAiSettings,
  modelCapabilityIdentity,
  type AiChatResponse,
  type AiGeneralAgentTest,
  type AiSettings,
} from '@nawa/ai-provider'
import { ChatModelsEditor } from '../src/renderer/src/ChatModelsEditor'
import { ModelReadiness } from '../src/renderer/src/ModelReadiness'
import { PanelActivityContext } from '../src/renderer/src/explorer/panel-state'
import { LocaleProvider } from '../src/renderer/src/locale'
import type { Lang } from '@nawa/i18n'
import type { HomeApi } from '../src/shared/home-api'

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, settings: AiSettings
const inspect = vi.fn(),
  generic = vi.fn(),
  pi = vi.fn(),
  saved = vi.fn(),
  tested = vi.fn(),
  cancel = vi.fn(),
  publish = vi.fn()
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  settings = defaultAiSettings()
  settings.provider = 'custom'
  settings.chatModels = [
    {
      id: 'fixture',
      name: 'My model',
      provider: 'custom',
      config: { model: 'local', apiKey: '', baseUrl: 'http://127.0.0.1:8080/v1' },
    },
  ]
  inspect.mockReset().mockResolvedValue({ status: 'untested' })
  generic.mockReset().mockResolvedValue({ ok: true })
  pi.mockReset()
  saved.mockReset()
  tested.mockReset()
  cancel.mockReset().mockResolvedValue(undefined)
  publish.mockReset()
  window.aiOffice = {
    getGeneralAgentReadiness: inspect,
    testAiSettings: generic,
    testGeneralAgentModel: pi,
    cancelGeneralAgentModelTest: cancel,
  } as unknown as HomeApi
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const test = (): AiGeneralAgentTest => ({
  version: 1,
  route: 'pi',
  adapter: 'pi-1.7.0/nawa-1',
  identity: modelCapabilityIdentity('custom', settings.chatModels![0].config),
  configurationFingerprint: 'b'.repeat(64),
  at: Date.now(),
  status: 'passed',
  connection: 'responded',
  runtime: { kind: 'external' },
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (cause: Error) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

async function renderEditor(hidden = false, lang: Lang = 'en') {
  await act(async () =>
    root.render(
      createElement(
        LocaleProvider,
        { initial: lang },
        createElement(
          PanelActivityContext.Provider,
          { value: publish },
          createElement(
            'section',
            { hidden },
            createElement(ChatModelsEditor, {
              settings,
              catalog: [],
              onChange: vi.fn(),
              onTested: tested,
              onGeneralAgentTested: saved,
            }),
          ),
        ),
      ),
    ),
  )
}

const editorButton = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === label,
  )!

it('inspects saved evidence on opening settings without contacting either model route', async () => {
  await act(async () =>
    root.render(createElement(ModelReadiness, { settings, profileId: 'fixture' })),
  )
  await act(async () => vi.advanceTimersByTimeAsync(151))
  expect(inspect).toHaveBeenCalledTimes(1)
  expect(generic).not.toHaveBeenCalled()
  expect(pi).not.toHaveBeenCalled()
  expect(host.textContent).toContain('General Agent: not tested.')
})

it('distinguishes a successful image test in the editor from the saved task profile', async () => {
  const draft = structuredClone(settings)
  const config = draft.chatModels![0].config
  config.policy = { vision: true }
  config.policy.tested = {
    identity: modelCapabilityIdentity('custom', config),
    at: Date.now(),
    tools: true,
    vision: true,
  }
  const display = (savedSettings: AiSettings, edited = draft) =>
    act(async () =>
      root.render(
        createElement(ModelReadiness, { settings: edited, savedSettings, profileId: 'fixture' }),
      ),
    )
  await display(settings)
  expect(host.textContent).toContain('Image understanding passed.')
  expect(host.textContent).toContain('Click Save')
  await display(draft)
  expect(host.textContent).not.toContain('Click Save')
  const changed = structuredClone(draft)
  changed.chatModels![0].config.model = 'changed'
  await display(draft, changed)
  expect(host.textContent).not.toContain('Image understanding passed.')
  expect(host.textContent).toContain('Image understanding has not been tested')
})

it('invalidates displayed success immediately when configuration changes and ignores an old passive response', async () => {
  const observation = test()
  let resolve: (value: unknown) => void = () => {}
  inspect.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done
      }),
  )
  await act(async () =>
    root.render(
      createElement(ModelReadiness, { settings, profileId: 'fixture', test: observation }),
    ),
  )
  await act(async () => vi.advanceTimersByTimeAsync(151))
  const changed = structuredClone(settings)
  changed.chatModels![0].config.policy = { outputTokens: 2048 }
  await act(async () =>
    root.render(
      createElement(ModelReadiness, { settings: changed, profileId: 'fixture', test: observation }),
    ),
  )
  await act(async () => resolve({ status: 'passed', test: observation }))
  expect(host.textContent).toContain('the saved test is out of date')
  expect(host.textContent).not.toContain('General Agent: tool round trip passed.')
})

it('runs Pi even if the generic route errors and keeps the two observations separate', async () => {
  generic.mockRejectedValue(new Error('Workspace endpoint failed'))
  const observation = test()
  pi.mockResolvedValue(observation)
  inspect.mockResolvedValue({ status: 'passed', test: observation })
  await act(async () =>
    root.render(
      createElement(ChatModelsEditor, {
        settings,
        catalog: [],
        onChange: vi.fn(),
        onGeneralAgentTested: saved,
      }),
    ),
  )
  const button = [...host.querySelectorAll('button')].find(
    (item) => item.textContent === 'Test model',
  )!
  await act(async () => button.click())
  expect(generic).toHaveBeenCalledTimes(1)
  expect(pi).toHaveBeenCalledTimes(1)
  expect(saved).toHaveBeenCalledWith('fixture', observation)
  expect(host.textContent).toContain('Workspace endpoint failed')
})

it('does not crash the saved-model card while its model ID is being edited to empty', async () => {
  settings.chatModels![0].config.model = ''
  await act(async () =>
    root.render(createElement(ChatModelsEditor, { settings, catalog: [], onChange: vi.fn() })),
  )
  await act(async () => host.querySelector('summary')!.click())
  await act(async () => vi.advanceTimersByTimeAsync(151))
  expect(host.textContent).toContain('Model ID required')
  expect(inspect).not.toHaveBeenCalled()
  expect(pi).not.toHaveBeenCalled()
})

it('keeps both test phases busy while Settings is hidden and lets Stop finish before releasing the guard', async () => {
  const workspace = deferred<AiChatResponse>()
  const agent = deferred<AiGeneralAgentTest>()
  generic.mockReturnValue(workspace.promise)
  pi.mockReturnValue(agent.promise)
  await renderEditor()
  await act(async () => host.querySelector('summary')!.click())
  await act(async () => {
    const button = editorButton('Test model')
    button.click()
    button.click()
  })
  expect(generic).toHaveBeenCalledTimes(1)
  expect(publish).toHaveBeenLastCalledWith(
    'provider',
    'saved-model-test',
    expect.objectContaining({ kind: 'busy', text: 'Testing Workspace…' }),
  )

  await renderEditor(true)
  await act(async () => workspace.resolve({ ok: true }))
  expect(pi).toHaveBeenCalledTimes(1)
  expect(cancel).not.toHaveBeenCalled()
  expect(publish).toHaveBeenLastCalledWith(
    'provider',
    'saved-model-test',
    expect.objectContaining({ kind: 'busy', text: 'Testing General Agent…' }),
  )
  await renderEditor()
  const stop = editorButton('Stop test')
  expect(stop.matches(':disabled')).toBe(false)
  await act(async () => stop.click())
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(publish.mock.lastCall?.[2]?.kind).toBe('busy')

  const observation: AiGeneralAgentTest = { ...test(), status: 'error', reason: 'cancelled' }
  await act(async () => agent.resolve(observation))
  expect(saved).toHaveBeenCalledWith('fixture', observation)
  expect(publish).toHaveBeenLastCalledWith('provider', 'saved-model-test', null)
  expect(editorButton('Stop test')).toBeUndefined()
  expect(editorButton('Test model').disabled).toBe(false)
})

it('does not start Pi or store a late Workspace result after the model editor unmounts', async () => {
  const workspace = deferred<AiChatResponse>()
  generic.mockReturnValue(workspace.promise)
  await renderEditor()
  await act(async () => editorButton('Test model').click())
  await act(async () => root.render(null))
  expect(publish).toHaveBeenLastCalledWith('provider', 'saved-model-test', null)
  await act(async () =>
    workspace.resolve({
      ok: true,
      capabilities: {
        identity: modelCapabilityIdentity('custom', settings.chatModels![0].config),
        at: Date.now(),
        tools: true,
      },
    }),
  )
  expect(pi).not.toHaveBeenCalled()
  expect(tested).not.toHaveBeenCalled()
  expect(saved).not.toHaveBeenCalled()
  expect(cancel).not.toHaveBeenCalled()
})

it('cancels an active Pi test on unmount and ignores its eventual observation', async () => {
  const agent = deferred<AiGeneralAgentTest>()
  pi.mockReturnValue(agent.promise)
  await renderEditor()
  await act(async () => editorButton('Test model').click())
  expect(pi).toHaveBeenCalledTimes(1)
  await act(async () => root.render(null))
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(publish).toHaveBeenLastCalledWith('provider', 'saved-model-test', null)
  await act(async () => agent.resolve(test()))
  expect(saved).not.toHaveBeenCalled()
})

it('releases the close guard after a Pi request fails and allows another test', async () => {
  const agent = deferred<AiGeneralAgentTest>()
  pi.mockReturnValueOnce(agent.promise)
  await renderEditor()
  await act(async () => editorButton('Test model').click())
  await act(async () => agent.reject(new Error('Probe connection failed')))
  expect(host.textContent).toContain('Probe connection failed')
  expect(publish).toHaveBeenLastCalledWith('provider', 'saved-model-test', null)
  pi.mockResolvedValue(test())
  await act(async () => editorButton('Test model').click())
  expect(pi).toHaveBeenCalledTimes(2)
  expect(saved).toHaveBeenCalledTimes(1)
  expect(publish).toHaveBeenLastCalledWith('provider', 'saved-model-test', null)
})

it.each([
  {
    lang: 'ja' as const,
    readiness: 'モデルの動作確認',
    untested: '汎用エージェント: 未テストです。',
    workspace: 'ワークスペースをテスト中…',
    agent: '汎用エージェントをテスト中…',
    stop: 'テストを停止',
  },
  {
    lang: 'ar' as const,
    readiness: 'جاهزية النموذج',
    untested: 'الوكيل العام: لم يُختبر.',
    workspace: 'جارٍ اختبار مساحة العمل…',
    agent: 'جارٍ اختبار الوكيل العام…',
    stop: 'إيقاف الاختبار',
  },
])('uses the runtime $lang catalog for readiness, both test phases and Stop', async (labels) => {
  const workspace = deferred<AiChatResponse>()
  const agent = deferred<AiGeneralAgentTest>()
  generic.mockReturnValue(workspace.promise)
  pi.mockReturnValue(agent.promise)
  cancel.mockImplementation(async () =>
    agent.resolve({ ...test(), status: 'error', reason: 'cancelled' }),
  )
  await renderEditor(false, labels.lang)
  await act(async () => host.querySelector('summary')!.click())
  await act(async () => vi.advanceTimersByTimeAsync(151))
  const readiness = host.querySelector('.nawa-model-readiness')!
  expect(readiness.getAttribute('aria-label')).toBe(labels.readiness)
  expect(readiness.textContent).toContain(labels.untested)

  await act(async () =>
    host.querySelector<HTMLButtonElement>('.nawa-model-actions button')!.click(),
  )
  expect(publish.mock.lastCall?.[2]?.text).toBe(labels.workspace)
  expect(editorButton(labels.workspace)).toBeDefined()
  await act(async () => workspace.resolve({ ok: true }))
  expect(publish.mock.lastCall?.[2]?.text).toBe(labels.agent)
  expect(editorButton(labels.agent)).toBeDefined()
  const stop = editorButton(labels.stop)
  expect(stop.matches(':disabled')).toBe(false)
  await act(async () => stop.click())
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(publish).toHaveBeenLastCalledWith('provider', 'saved-model-test', null)
})
