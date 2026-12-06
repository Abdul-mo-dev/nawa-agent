import { describe, expect, it } from 'vitest'
import { normalizeChatModels } from '../src/chat-models'
import { normalizeModelPolicy, validateModelPolicy } from '../src/model-policy'
import {
  normalizeReasoningPolicy,
  reasoningSelectionsFor,
  resolveModelReasoning,
} from '../src/reasoning-policy'
import type { AiProviderConfig, AiReasoningProtocol } from '../src/types'

const local: AiProviderConfig = { apiKey: '', model: 'local', baseUrl: 'http://127.0.0.1:8080/v1' }
const configured = (protocol: AiReasoningProtocol): AiProviderConfig => ({
  ...local,
  policy: { reasoning: { protocol, levels: ['off', 'low', 'high'], defaultLevel: 'low' } },
})

describe('explicit reasoning capability policy', () => {
  it('does not infer local reasoning support from an endpoint or model name', () => {
    expect(
      reasoningSelectionsFor('custom', { ...local, model: 'reasoning-thinking-model' }),
    ).toEqual(['default'])
    expect(resolveModelReasoning('custom', local)).toEqual({
      protocol: 'none',
      level: 'default',
      supportedLevels: [],
    })
    expect(() => resolveModelReasoning('custom', local, 'high')).toThrow('unavailable')
  })

  it('resolves the profile default and validates task overrides without mutating settings', () => {
    const config = configured('llama-cpp')
    expect(reasoningSelectionsFor('custom', config)).toEqual(['default', 'off', 'low', 'high'])
    expect(resolveModelReasoning('custom', config).level).toBe('low')
    expect(resolveModelReasoning('custom', config, 'off').level).toBe('off')
    expect(() => resolveModelReasoning('custom', config, 'medium')).toThrow('unavailable')
    expect(config.policy?.reasoning?.defaultLevel).toBe('low')
  })

  it('keeps endpoint default distinct from disabling reasoning', () => {
    const config = configured('openai-effort')
    config.policy!.reasoning!.defaultLevel = 'default'
    expect(resolveModelReasoning('custom', config).level).toBe('default')
    expect(resolveModelReasoning('custom', config, 'off').level).toBe('off')
  })

  it('rejects protocol and level mismatches before running an agent', () => {
    expect(validateModelPolicy('custom', configured('anthropic'))).toContain('protocol')
    expect(() => resolveModelReasoning('gemini', configured('openai-effort'), 'low')).toThrow(
      'protocol',
    )
    expect(() => resolveModelReasoning('custom', local, 'untrusted' as 'low')).toThrow('Invalid')
    const empty = configured('llama-cpp')
    empty.policy!.reasoning!.levels = []
    expect(validateModelPolicy('custom', empty)).toContain('at least one')
    expect(validateModelPolicy('gemini', configured('google-level'))).toContain('does not support')
  })

  it('normalizes malformed persisted configuration without throwing or adding capabilities', () => {
    expect(normalizeReasoningPolicy({ protocol: 'llama-cpp', levels: 7 })).toEqual({
      protocol: 'llama-cpp',
      levels: [],
      defaultLevel: 'default',
    })
    expect(
      normalizeReasoningPolicy({ protocol: 'execute-shell', levels: ['high'] }),
    ).toBeUndefined()
    expect(
      normalizeReasoningPolicy({
        protocol: 'openai-effort',
        levels: ['high', 'invalid', 'high'],
        defaultLevel: 'off',
      }),
    ).toEqual({
      protocol: 'openai-effort',
      levels: ['high'],
      defaultLevel: 'default',
    })
  })

  it('preserves explicit capabilities when normalizing settings and saved profiles', () => {
    const config = configured('llama-cpp')
    expect(normalizeModelPolicy(config.policy)?.reasoning).toEqual(config.policy?.reasoning)
    const profiles = normalizeChatModels(
      [{ id: 'one', name: 'Local', provider: 'custom', config }],
      ['custom'],
    )
    expect(profiles[0]?.config.policy?.reasoning).toEqual(config.policy?.reasoning)
  })
})
