import {
  activeProvider,
  applyChatModel,
  getProviderAdapter,
  modelPolicyOf,
  modelSupportsVision,
  opencodeSessionHeaders,
  resolveModelReasoning,
  type AiSettings,
  type AiReasoningSelection,
} from '@nawa/ai-provider'

/** Only the main process resolves credentials. The renderer may select a saved profile by ID. */
export function generalAgentModel(
  saved: AiSettings,
  profileId: string,
  chatId: string,
  reasoning: AiReasoningSelection = 'default',
) {
  const settings = applyChatModel({ ...saved, provider: activeProvider(saved) }, profileId)
  const provider = settings.provider
  const config = settings.providers[provider]
  const endpoint = getProviderAdapter(provider).resolveEndpoint(config)
  if (endpoint.protocol === 'codex-app-server') {
    throw new Error(
      'Pi needs a model API. Select a saved API or local llama.cpp model in Nawa Settings.',
    )
  }
  if (!config.model.trim()) throw new Error('Set a chat model ID in Nawa Settings.')
  if (provider !== 'custom' && !config.apiKey.trim())
    throw new Error(`Set the ${provider} API key in Nawa Settings.`)
  const policy = modelPolicyOf(provider, config, settings.maxOutputTokens)
  if (policy.tools === false)
    throw new Error('This model failed the tool-calling test. Choose a tool-capable model.')
  const api = {
    'openai-compatible': 'openai-completions',
    anthropic: 'anthropic-messages',
    gemini: 'google-generative-ai',
  } as const
  const resolvedReasoning = resolveModelReasoning(provider, config, reasoning)
  if (
    resolvedReasoning.protocol === 'anthropic' &&
    resolvedReasoning.level !== 'default' &&
    resolvedReasoning.level !== 'off' &&
    policy.outputTokens < 2048
  )
    throw new Error('Anthropic thinking requires an output limit of at least 2048 tokens.')
  return {
    id: endpoint.model ?? config.model,
    api: api[endpoint.protocol],
    baseUrl: endpoint.baseUrl,
    headers: opencodeSessionHeaders(endpoint.baseUrl, chatId),
    apiKey: config.apiKey,
    local: policy.local,
    contextWindow: policy.contextTokens,
    maxTokens: policy.outputTokens,
    maxTokensField:
      policy.outputField ??
      (endpoint.useMaxCompletionTokens
        ? ('max_completion_tokens' as const)
        : ('max_tokens' as const)),
    vision: modelSupportsVision(settings),
    reasoning: resolvedReasoning,
  }
}
