// Modified for Nawa: product branding and upgrade compatibility.
import type { AgentMessage, AgentToolDef } from '@nawa/agent-core'
import { withOutputCapFallback } from './output-cap'
import { streamAnthropic } from './protocols/anthropic'
import { streamGemini } from './protocols/gemini'
import { streamOpenAiCompatible } from './protocols/openai-compatible'
import { simplifyUnionTypeArrays } from './protocols/openai-compatible'
import { isLoopbackApiUrl } from './local-endpoint'
import { streamCodexAppServer } from './codex-app-server'
import type { StreamCallbacks } from './protocols/shared'
import { getProviderAdapter, type AiProtocol } from './registry'
import type { AiProviderConfig, AiProviderId } from './types'
import { prepareModelRequest } from './request-budget'
import { modelSupportsVision } from './model-policy'
import type { AiSettings } from './types'

export { streamAnthropic } from './protocols/anthropic'
export { streamGemini } from './protocols/gemini'
export { streamOpenAiCompatible } from './protocols/openai-compatible'
export { AiCreditsError, sseLines } from './protocols/shared'
export type { StreamCallbacks } from './protocols/shared'

/** route a streaming, tool-calling-capable turn by provider id */
export async function streamForProvider(
  provider: AiProviderId,
  config: AiProviderConfig,
  system: string,
  messages: AgentMessage[],
  tools: AgentToolDef[],
  maxTokens: number,
  cb: StreamCallbacks,
): Promise<void> {
  const endpoint = getProviderAdapter(provider).resolveEndpoint(config)
  const { baseUrl } = endpoint
  if (
    messages.some((m) => m.role === 'user' && m.images?.length) &&
    !modelSupportsVision({ provider, providers: { [provider]: config } } as AiSettings)
  )
    throw new Error(
      'This model has no verified vision capability. Use OCR text or select and test a vision model in Settings.',
    )
  if (endpoint.protocol === 'openai-compatible' && isLoopbackApiUrl(baseUrl))
    tools = tools.map((tool) => ({
      ...tool,
      inputSchema: simplifyUnionTypeArrays(tool.inputSchema),
    }))
  const budget = await prepareModelRequest(
    provider,
    config,
    baseUrl,
    system,
    messages,
    tools,
    maxTokens,
    cb.signal,
  )
  messages = budget.messages
  maxTokens = budget.maxTokens
  if (endpoint.model) config = { ...config, model: endpoint.model }
  if (endpoint.protocol === 'codex-app-server') {
    return streamCodexAppServer(config, system, messages, tools, maxTokens, cb)
  }
  const protocol: Exclude<AiProtocol, 'codex-app-server'> = endpoint.protocol
  return withOutputCapFallback(baseUrl, config.model, maxTokens, (cap) => {
    switch (protocol) {
      case 'anthropic':
        return streamAnthropic(config, system, messages, tools, cap, cb, baseUrl)
      case 'gemini':
        return streamGemini(config, system, messages, tools, cap, cb, baseUrl, {
          omitTemperature: endpoint.omitTemperature,
        })
      case 'openai-compatible':
        return streamOpenAiCompatible(baseUrl, config, system, messages, tools, cap, cb, {
          omitTemperature: endpoint.omitTemperature,
          useMaxCompletionTokens: endpoint.useMaxCompletionTokens,
          bodyExtras: endpoint.bodyExtras,
        })
    }
  })
}
