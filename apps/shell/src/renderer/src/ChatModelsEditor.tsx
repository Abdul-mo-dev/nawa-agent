// Modified for Nawa: product branding and upgrade compatibility.
import { useEffect, useRef, useState } from 'react'
import { useSidebarText } from './explorer/sidebar-i18n'
import { usePanelActivity } from './explorer/panel-state'
import type { AiSettings, AiProviderId } from '@nawa/ai-provider'
import {
  REDACTED_AI_KEY,
  applyChatModel,
  validateChatModels,
  modelPolicyOf,
  type AiChatModel,
} from '@nawa/ai-provider/browser'
import type { AiCatalogEntry } from '../../shared/home-api'
import './chat-models-settings.css'
import { ModelPolicyEditor } from './ModelPolicyEditor'
import { ModelReadiness } from './ModelReadiness'
import type { AiChatResponse, AiGeneralAgentTest, AiModelPolicy } from '@nawa/ai-provider/browser'

interface ModelTestRequest {
  cancel?: () => Promise<void>
}

export function ChatModelsEditor({
  settings,
  savedSettings,
  catalog,
  onChange,
  onTested,
  onGeneralAgentTested,
}: {
  settings: AiSettings
  savedSettings?: AiSettings
  catalog: AiCatalogEntry[]
  onChange: (settings: AiSettings) => void
  onTested?: (id: string, tested: NonNullable<AiModelPolicy['tested']>) => void
  onGeneralAgentTested?: (id: string, tested: AiGeneralAgentTest) => void
}) {
  const { s } = useSidebarText()
  const [expanded, setExpanded] = useState<string | null>(null)
  const [addProvider, setAddProvider] = useState<AiProviderId | ''>('')
  const [testing, setTesting] = useState<string | null>(null)
  const [testingAgent, setTestingAgent] = useState(false)
  const [agentTests, setAgentTests] = useState<Record<string, AiGeneralAgentTest>>({})
  const [testMessage, setTestMessage] = useState<{ id: string; text: string } | null>(null)
  const activeTest = useRef<ModelTestRequest | null>(null)
  useEffect(
    () => () => {
      const request = activeTest.current
      activeTest.current = null
      // Hiding Settings keeps this component mounted; only a real unmount stops its probe.
      if (request?.cancel) void request.cancel().catch(() => undefined)
    },
    [],
  )
  usePanelActivity(
    'provider',
    'saved-model-test',
    testing
      ? {
          kind: 'busy',
          text: s(testingAgent ? 'Testing General Agent…' : 'Testing Workspace…'),
        }
      : null,
  )
  const models = settings.chatModels ?? []
  const update = (id: string, patch: Partial<AiChatModel>) => {
    setTestMessage(null)
    onChange({
      ...settings,
      chatModels: models.map((model) => (model.id === id ? { ...model, ...patch } : model)),
    })
  }
  const add = () => {
    const provider = settings.provider
    const source = settings.providers[provider]
    const policy = modelPolicyOf(provider, source, settings.maxOutputTokens)
    const profile: AiChatModel = {
      id: crypto.randomUUID(),
      name: `${s(policy.local ? 'Local' : 'Cloud')} ${models.length + 1}`,
      provider,
      config: { ...source, policy: { ...source.policy, outputTokens: policy.outputTokens } },
    }
    onChange({ ...settings, chatModels: [...models, profile] })
    setExpanded(profile.id)
  }
  const addProviderChoice = catalog.some((entry) => entry.id === addProvider)
    ? (addProvider as AiProviderId)
    : settings.provider
  const addForProvider = () => {
    const provider = addProviderChoice,
      meta = catalog.find((entry) => entry.id === provider),
      source = settings.providers[provider],
      policy = modelPolicyOf(provider, source, settings.maxOutputTokens)
    const profile: AiChatModel = {
      id: crypto.randomUUID(),
      name: `${meta?.label ?? provider} ${models.length + 1}`,
      provider,
      config: {
        ...source,
        model: source?.model ?? meta?.defaultModel ?? '',
        baseUrl: source?.baseUrl ?? meta?.defaultBaseUrl ?? '',
        policy: { ...source?.policy, outputTokens: policy.outputTokens },
      },
    }
    onChange({ ...settings, chatModels: [...models, profile] })
    setExpanded(profile.id)
  }
  return (
    <section className="nawa-models-settings" aria-label={s('Saved chat models')}>
      <div className="nawa-models-title">
        <h4>{s('Saved chat models')}</h4>
        <button type="button" className="set-btn" onClick={add} disabled={models.length >= 64}>
          {s('+ Add current model')}
        </button>
      </div>
      <div className="nawa-model-add-row">
        <label>
          {s('Add model by provider')}
          <select
            aria-label={s('Provider for new model')}
            value={addProviderChoice}
            onChange={(event) => setAddProvider(event.target.value as AiProviderId)}
          >
            {catalog.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="set-btn"
          onClick={addForProvider}
          disabled={models.length >= 64 || !catalog.length}
        >
          {s('Add model')}
        </button>
      </div>
      <p>
        {s('Save reusable connections here. Choose a model for the current conversation in Chat.')}
      </p>
      <label className="nawa-model-default">
        {s('Default chat model')}
        <select
          aria-label={s('Default chat model')}
          value={settings.defaultChatModelId || ''}
          onChange={(event) =>
            onChange({ ...settings, defaultChatModelId: event.target.value || undefined })
          }
        >
          <option value="">{s('Use provider connection')}</option>
          {models.map((model) => (
            <option value={model.id} key={model.id}>
              {model.name}
            </option>
          ))}
        </select>
      </label>
      <p>
        {s(
          'Chats using “Default” follow this setting. A specific model selected in Chat stays with that conversation.',
        )}
      </p>
      {!models.length && <p>{s('Configure the provider above, then add it as a saved model.')}</p>}
      {models.map((model, index) => {
        const meta = catalog.find((c) => c.id === model.provider)
        const config = (patch: Partial<AiChatModel['config']>) =>
          update(model.id, { config: { ...model.config, ...patch } })
        return (
          <details className="nawa-model-card" key={model.id} open={expanded === model.id}>
            <summary
              onClick={(event) => {
                event.preventDefault()
                setExpanded((value) => (value === model.id ? null : model.id))
              }}
            >
              {model.name || s('Model {number}', { number: index + 1 })}{' '}
              <small>
                {model.provider} · {model.config.model || s('Model ID required')}
              </small>
              {settings.defaultChatModelId === model.id && (
                <span className="nawa-model-badge">{s('Default')}</span>
              )}
            </summary>
            <fieldset disabled={!!testing}>
              <div className="nawa-model-fields">
                <label>
                  {s('Display name')}
                  <input
                    aria-label={`Model ${index + 1} name`}
                    value={model.name}
                    maxLength={160}
                    onChange={(event) => update(model.id, { name: event.target.value })}
                  />
                </label>
                <label>
                  {s('Provider')}
                  <select
                    aria-label={`Model ${index + 1} provider`}
                    value={model.provider}
                    onChange={(event) => {
                      const provider = event.target.value as AiProviderId
                      // Intentional provider change starts with that provider's saved config, not another provider's key.
                      update(model.id, { provider, config: { ...settings.providers[provider] } })
                    }}
                  >
                    {catalog.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {s('Model ID')}
                  <input
                    aria-label={`Model ${index + 1} ID`}
                    list={`nawa-model-options-${model.id}`}
                    value={model.config.model}
                    maxLength={256}
                    spellCheck={false}
                    onChange={(event) => config({ model: event.target.value })}
                  />
                  <datalist id={`nawa-model-options-${model.id}`}>
                    {meta?.models.map((id) => (
                      <option value={id} key={id} />
                    ))}
                  </datalist>
                </label>
                {model.provider === 'codex' ? (
                  <label>
                    {s('CLI path (optional)')}
                    <input
                      value={model.config.cliPath || ''}
                      autoComplete="off"
                      onChange={(event) => config({ cliPath: event.target.value })}
                    />
                  </label>
                ) : (
                  <>
                    <label>
                      {s('Base URL')}
                      {model.provider !== 'custom' && ' (optional)'}
                      <input
                        aria-label={`Model ${index + 1} base URL`}
                        value={model.config.baseUrl || ''}
                        placeholder={meta?.defaultBaseUrl || 'http://127.0.0.1:8082/v1'}
                        spellCheck={false}
                        onChange={(event) => config({ baseUrl: event.target.value })}
                      />
                    </label>
                    <label>
                      {s(model.provider === 'custom' ? 'API key (optional)' : 'API key')}
                      <input
                        aria-label={`Model ${index + 1} API key`}
                        type="password"
                        value={model.config.apiKey === REDACTED_AI_KEY ? '' : model.config.apiKey}
                        placeholder={
                          model.config.apiKey === REDACTED_AI_KEY
                            ? s('Saved key · enter a replacement')
                            : ''
                        }
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(event) => config({ apiKey: event.target.value })}
                      />
                    </label>
                    {model.config.apiKey === REDACTED_AI_KEY && (
                      <button
                        type="button"
                        className="set-btn"
                        onClick={() => config({ apiKey: '' })}
                      >
                        {s('Remove saved key')}
                      </button>
                    )}
                  </>
                )}
              </div>
              <ModelPolicyEditor
                provider={model.provider}
                config={model.config}
                onChange={(value) => update(model.id, { config: value })}
              />
              <div className="nawa-model-actions">
                <button
                  type="button"
                  className="set-btn"
                  disabled={!!testing}
                  onClick={async () => {
                    if (activeTest.current) return
                    const error = validateChatModels({
                      ...settings,
                      chatModels: [model],
                      defaultChatModelId: model.id,
                    })
                    if (error) {
                      setTestMessage({ id: model.id, text: error })
                      return
                    }
                    const request: ModelTestRequest = {}
                    activeTest.current = request
                    const api = window.aiOffice
                    setTesting(model.id)
                    setTestMessage(null)
                    try {
                      const result: AiChatResponse = await api
                        .testAiSettings(applyChatModel(settings, model.id))
                        .catch((cause) => ({
                          ok: false,
                          error: cause instanceof Error ? cause.message : String(cause),
                        }))
                      if (activeTest.current !== request) return
                      if (result.capabilities) onTested?.(model.id, result.capabilities)
                      setTestMessage(
                        result.ok
                          ? null
                          : {
                              id: model.id,
                              text: `${s('Workspace')}: ${result.error || s('Connection failed.')}`,
                            },
                      )
                      setTestingAgent(true)
                      request.cancel = () => api.cancelGeneralAgentModelTest()
                      const agentTest = await api.testGeneralAgentModel(
                        applyChatModel(
                          result.capabilities
                            ? {
                                ...settings,
                                chatModels: settings.chatModels?.map((item) =>
                                  item.id === model.id
                                    ? {
                                        ...item,
                                        config: {
                                          ...item.config,
                                          policy: {
                                            ...item.config.policy,
                                            tested: result.capabilities,
                                          },
                                        },
                                      }
                                    : item,
                                ),
                              }
                            : settings,
                          model.id,
                        ),
                      )
                      if (activeTest.current !== request) return
                      request.cancel = undefined
                      setAgentTests((current) => ({ ...current, [model.id]: agentTest }))
                      onGeneralAgentTested?.(model.id, agentTest)
                    } catch (cause) {
                      if (activeTest.current === request)
                        setTestMessage({
                          id: model.id,
                          text: cause instanceof Error ? cause.message : String(cause),
                        })
                    } finally {
                      if (activeTest.current === request) {
                        activeTest.current = null
                        setTesting(null)
                        setTestingAgent(false)
                      }
                    }
                  }}
                >
                  {s(
                    testing === model.id
                      ? testingAgent
                        ? 'Testing General Agent…'
                        : 'Testing Workspace…'
                      : 'Test model',
                  )}
                </button>
                <button
                  type="button"
                  className="set-btn"
                  onClick={() =>
                    onChange({
                      ...settings,
                      chatModels: models.filter((m) => m.id !== model.id),
                      defaultChatModelId:
                        settings.defaultChatModelId === model.id
                          ? undefined
                          : settings.defaultChatModelId,
                    })
                  }
                >
                  {s('Remove profile')}
                </button>
              </div>
            </fieldset>
            {testing === model.id && testingAgent && (
              <button
                type="button"
                className="set-btn"
                onClick={() => {
                  const request = activeTest.current
                  if (!request?.cancel) return
                  void request.cancel().catch((cause) => {
                    if (activeTest.current === request)
                      setTestMessage({
                        id: model.id,
                        text: cause instanceof Error ? cause.message : String(cause),
                      })
                  })
                }}
              >
                {s('Stop test')}
              </button>
            )}
            {testMessage?.id === model.id && <p role="status">{s(testMessage.text)}</p>}
            {expanded === model.id && model.config.model.trim() && (
              <ModelReadiness
                settings={settings}
                savedSettings={savedSettings}
                profileId={model.id}
                test={agentTests[model.id]}
              />
            )}
          </details>
        )
      })}
      <p className="nawa-model-security">
        {s(
          'Profiles are saved through Nawa’s existing AI-settings file. API keys are not written into chat history or browser preferences.',
        )}
      </p>
    </section>
  )
}
