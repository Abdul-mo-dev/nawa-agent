import { describe, expect, it } from 'vitest'
import { defaultAiSettings } from '@nawa/ai-provider'
import { generalAgentModel } from '../src/main/general-agent/model'

describe('Pi model resolution', () => {
  it('passes an explicit task reasoning override and preserves the saved model default', () => {
    const settings = defaultAiSettings()
    settings.chatModels = [
      {
        id: 'local',
        name: 'Local',
        provider: 'custom',
        config: {
          apiKey: '',
          model: 'reasoning-local',
          baseUrl: 'http://127.0.0.1:8080/v1',
          policy: {
            reasoning: {
              protocol: 'llama-cpp',
              levels: ['off', 'low', 'high'],
              defaultLevel: 'low',
            },
          },
        },
      },
    ]
    expect(generalAgentModel(settings, 'local', 'chat-a').reasoning.level).toBe('low')
    expect(generalAgentModel(settings, 'local', 'chat-a', 'high').reasoning.level).toBe('high')
    expect(generalAgentModel(settings, 'local', 'chat-a', 'off').reasoning.level).toBe('off')
    expect(() => generalAgentModel(settings, 'local', 'chat-a', 'medium')).toThrow('unavailable')
    expect(settings.chatModels[0].config.policy?.reasoning?.defaultLevel).toBe('low')
  })
  it('rejects an Anthropic budget that leaves no supported answer space before accepting a turn', () => {
    const settings = defaultAiSettings()
    settings.provider = 'anthropic'
    settings.providers.anthropic.apiKey = 'test'
    settings.providers.anthropic.policy = {
      outputTokens: 1024,
      reasoning: { protocol: 'anthropic', levels: ['low'], defaultLevel: 'low' },
    }
    expect(() => generalAgentModel(settings, '', 'chat-a')).toThrow('at least 2048')
  })
  it('resolves the selected saved model, its credential and token policy independently of the global provider', () => {
    const saved = defaultAiSettings()
    saved.provider = 'codex'
    saved.chatModels = [
      {
        id: 'llama',
        name: 'Local',
        provider: 'custom',
        config: {
          model: 'qwen',
          baseUrl: 'http://127.0.0.1:8080/v1',
          apiKey: '',
          policy: {
            mode: 'local',
            contextTokens: 32_768,
            outputTokens: 2048,
            outputField: 'max_tokens',
          },
        },
      },
    ]
    saved.defaultChatModelId = 'llama'
    expect(generalAgentModel(saved, '', 'chat-a')).toMatchObject({
      id: 'qwen',
      local: true,
      api: 'openai-completions',
      apiKey: '',
      contextWindow: 32_768,
      maxTokens: 2048,
      maxTokensField: 'max_tokens',
    })
    expect(saved.provider).toBe('codex')
    expect(() => generalAgentModel(saved, 'deleted-profile', 'chat-a')).toThrow('removed')
  })
  it('reports unavailable Codex login and missing cloud keys before starting the turn', () => {
    const saved = defaultAiSettings()
    saved.provider = 'codex'
    expect(() => generalAgentModel(saved, '', 'chat-a')).toThrow('Pi needs a model API')
    saved.provider = 'anthropic'
    expect(() => generalAgentModel(saved, '', 'chat-a')).toThrow('API key')
    saved.providers.anthropic.apiKey = 'test'
    expect(generalAgentModel(saved, '', 'chat-a')).toMatchObject({
      api: 'anthropic-messages',
      apiKey: 'test',
    })
  })
})

it.each(['opencode-zen', 'opencode-go'] as const)(
  'uses the stable chat ID only for an OpenCode endpoint (%s)',
  (provider) => {
    const settings = defaultAiSettings()
    settings.chatModels = [
      { id: 'saved', name: 'Gateway', provider, config: { model: 'claude-test', apiKey: 'test' } },
    ]
    const selected = (chatId: string) => generalAgentModel(settings, 'saved', chatId)
    expect(selected('chat-a').headers).toEqual({ 'x-opencode-session': 'chat-a' })
    expect(selected('chat-a').headers).toEqual(selected('chat-a').headers)
    expect(selected('chat-b').headers).toEqual({ 'x-opencode-session': 'chat-b' })
    settings.chatModels[0].config.baseUrl = 'https://other.example/zen'
    expect(selected('chat-a').headers).toEqual({})
    settings.chatModels[0].config.baseUrl = 'https://opencode.ai.unrelated.example/zen'
    expect(selected('chat-b').headers).toEqual({})
  },
)
