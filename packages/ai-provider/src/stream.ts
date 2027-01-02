// Modified for Nawa: product branding and upgrade compatibility.
import { AnswerText } from '@nawa/agent-core'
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
import type { AiSettings, AiReasoningSelection, AiReasoningResolution } from './types'
import { resolveModelReasoning } from './reasoning-policy'

export { streamAnthropic } from './protocols/anthropic'
export { streamGemini } from './protocols/gemini'
export { streamOpenAiCompatible } from './protocols/openai-compatible'
export { AiCreditsError, sseLines } from './protocols/shared'
export type { StreamCallbacks } from './protocols/shared'

/** Match the agent's budgets, reserving room for replies and tool calls after cap fallback. */
function reasoningFields(
  { protocol, level }: AiReasoningResolution,
  cap: number,
): Record<string, unknown> {
  if (level === 'default' || protocol === 'none') return {}
  const budget =
    level === 'off'
      ? 0
      : Math.min(
          { low: 1024, medium: 4096, high: 8192 }[level],
          cap - Math.min(1024, Math.floor(cap / 2)),
        )
  switch (protocol) {
    case 'openai-effort':
    case 'llama-cpp':
      return {
        reasoning_effort: level === 'off' ? 'none' : level,
        ...(protocol === 'llama-cpp' && level !== 'off' ? { thinking_budget_tokens: budget } : {}),
      }
    case 'google':
      return { thinkingConfig: { thinkingBudget: budget } }
    case 'google-level':
      return { thinkingConfig: { thinkingLevel: level.toUpperCase() } }
    case 'anthropic':
    case 'anthropic-adaptive':
      if (level === 'off') return { thinking: { type: 'disabled' } }
      if (protocol === 'anthropic-adaptive')
        return { thinking: { type: 'adaptive' }, output_config: { effort: level } }
      if (budget < 1024)
        throw new Error('Anthropic thinking requires an output limit of at least 2048 tokens.')
      return { thinking: { type: 'enabled', budget_tokens: budget } }
  }
}

/** route a streaming, tool-calling-capable turn by provider id */
export async function streamForProvider(
  provider: AiProviderId,
  config: AiProviderConfig,
  system: string,
  messages: AgentMessage[],
  tools: AgentToolDef[],
  maxTokens: number,
  cb: StreamCallbacks,
  requested: AiReasoningSelection = 'default',
): Promise<void> {
  const answer = new AnswerText(cb.onReasoningDelta)
  const { onDelta } = cb
  cb = {
    ...cb,
    onDelta(delta) {
      const text = answer.push(delta)
      if (text) onDelta(text)
    },
  }
  const reasoning = resolveModelReasoning(provider, config, requested)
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
    await streamCodexAppServer(config, system, messages, tools, maxTokens, cb)
  } else {
    const protocol: Exclude<AiProtocol, 'codex-app-server'> = endpoint.protocol
    await withOutputCapFallback(baseUrl, config.model, maxTokens, (cap) => {
      const fields = reasoningFields(reasoning, cap)
      switch (protocol) {
        case 'anthropic':
          return streamAnthropic(config, system, messages, tools, cap, cb, baseUrl, fields)
        case 'gemini':
          return streamGemini(config, system, messages, tools, cap, cb, baseUrl, {
            generationExtras: fields,
            omitTemperature: endpoint.omitTemperature,
          })
        case 'openai-compatible':
          return streamOpenAiCompatible(baseUrl, config, system, messages, tools, cap, cb, {
            omitTemperature: endpoint.omitTemperature,
            useMaxCompletionTokens: endpoint.useMaxCompletionTokens,
            bodyExtras: { ...endpoint.bodyExtras, ...fields },
          })
      }
    })
  }
  const tail = answer.finish()
  if (tail) onDelta(tail)
}
