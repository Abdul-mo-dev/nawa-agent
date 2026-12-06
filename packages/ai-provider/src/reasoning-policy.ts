import type {
  AiProviderConfig,
  AiProviderId,
  AiReasoningLevel,
  AiReasoningPolicy,
  AiReasoningProtocol,
  AiReasoningResolution,
  AiReasoningSelection,
} from './types'

export const REASONING_LEVELS: readonly AiReasoningLevel[] = ['off', 'low', 'medium', 'high']
export const REASONING_PROTOCOLS: readonly AiReasoningProtocol[] = [
  'none',
  'openai-effort',
  'llama-cpp',
  'anthropic',
  'anthropic-adaptive',
  'google',
  'google-level',
]

export function isReasoningSelection(value: unknown): value is AiReasoningSelection {
  return value === 'default' || REASONING_LEVELS.includes(value as AiReasoningLevel)
}

export function reasoningLevelsFor(protocol: AiReasoningProtocol): readonly AiReasoningLevel[] {
  if (protocol === 'none') return []
  // The discrete Google wire format has no "off" level. Models supporting
  // thinkingBudget: 0 can explicitly use the token-budget protocol instead.
  return protocol === 'google-level' ? ['low', 'medium', 'high'] : REASONING_LEVELS
}

export function normalizeReasoningPolicy(raw: unknown): AiReasoningPolicy | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const value = raw as Partial<AiReasoningPolicy>
  if (!REASONING_PROTOCOLS.includes(value.protocol as AiReasoningProtocol)) return undefined
  const protocol = value.protocol as AiReasoningProtocol
  const levels = !Array.isArray(value.levels)
    ? []
    : reasoningLevelsFor(protocol).filter((level) => value.levels!.includes(level))
  const defaultLevel =
    value.defaultLevel === 'default' || levels.includes(value.defaultLevel as AiReasoningLevel)
      ? (value.defaultLevel as AiReasoningSelection)
      : 'default'
  return { protocol, levels, defaultLevel }
}

/** Protocol choices describe the configured endpoint, never a model-name guess. */
export function reasoningProtocolsFor(provider: AiProviderId): readonly AiReasoningProtocol[] {
  if (provider === 'codex') return ['none']
  if (provider === 'anthropic') return ['none', 'anthropic', 'anthropic-adaptive']
  if (provider === 'gemini') return ['none', 'google', 'google-level']
  return ['none', 'openai-effort', 'llama-cpp']
}

export function reasoningPolicyFor(
  provider: AiProviderId,
  config: AiProviderConfig,
): AiReasoningPolicy {
  const policy = normalizeReasoningPolicy(config.policy?.reasoning)
  if (!policy || !reasoningProtocolsFor(provider).includes(policy.protocol))
    return { protocol: 'none', levels: [], defaultLevel: 'default' }
  return policy
}

export function reasoningSelectionsFor(
  provider: AiProviderId,
  config: AiProviderConfig,
): AiReasoningSelection[] {
  return ['default', ...reasoningPolicyFor(provider, config).levels]
}

export function validateReasoningPolicy(
  provider: AiProviderId,
  config: AiProviderConfig,
): string | null {
  const raw = config.policy?.reasoning
  if (!raw) return null
  const policy = normalizeReasoningPolicy(raw)
  if (!policy || !reasoningProtocolsFor(provider).includes(policy.protocol))
    return 'Choose a reasoning protocol supported by this provider.'
  if (!Array.isArray(raw.levels) || raw.levels.some((level) => !REASONING_LEVELS.includes(level)))
    return 'Choose supported reasoning levels for this model.'
  if (raw.levels.some((level) => !reasoningLevelsFor(policy.protocol).includes(level)))
    return 'This reasoning protocol does not support the selected level.'
  if (policy.protocol !== 'none' && !policy.levels.length)
    return 'Choose at least one supported reasoning level.'
  if (
    !isReasoningSelection(raw.defaultLevel) ||
    (raw.defaultLevel !== 'default' && !policy.levels.includes(raw.defaultLevel))
  )
    return 'Choose a supported default reasoning level.'
  return null
}

export function resolveModelReasoning(
  provider: AiProviderId,
  config: AiProviderConfig,
  requested: AiReasoningSelection = 'default',
): AiReasoningResolution {
  if (!isReasoningSelection(requested)) throw new Error('Invalid reasoning selection.')
  const error = validateReasoningPolicy(provider, config)
  if (error) throw new Error(error)
  const policy = reasoningPolicyFor(provider, config)
  const level = requested === 'default' ? policy.defaultLevel : requested
  if (level !== 'default' && !policy.levels.includes(level))
    throw new Error(
      'This reasoning level is unavailable for the selected model. Review its model settings.',
    )
  return { protocol: policy.protocol, level, supportedLevels: [...policy.levels] }
}
