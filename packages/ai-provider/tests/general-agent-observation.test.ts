import { expect, it } from 'vitest'
import {
  normalizeGeneralAgentTest,
  normalizeModelPolicy,
  modelCapabilityIdentity,
  canReuseModelCapabilityTest,
  modelPolicyOf,
} from '../src/model-policy'
import type { AiGeneralAgentTest } from '../src/types'

const observation: AiGeneralAgentTest = {
  version: 1,
  route: 'pi',
  adapter: 'pi-fixture',
  identity: 'fixture',
  configurationFingerprint: 'b'.repeat(64),
  at: 100,
  status: 'passed',
  connection: 'responded',
  runtime: { kind: 'managed', fingerprint: 'a'.repeat(64) },
}
it('persists a bounded route observation while stripping arbitrary runtime fields and transcripts', () => {
  const raw = {
    ...observation,
    apiKey: 'hidden-key',
    transcript: 'hidden-model-text',
    runtime: { ...observation.runtime, modelPath: '/private/model.gguf' },
  }
  expect(normalizeGeneralAgentTest(raw)).toEqual(observation)
  expect(normalizeModelPolicy({ generalAgentTest: raw })?.generalAgentTest).toEqual(observation)
  expect(JSON.stringify(normalizeGeneralAgentTest(raw))).not.toMatch(/hidden-|private/)
})
it.each([
  { version: 2 },
  { route: 'provider' },
  { adapter: '' },
  { identity: 'x'.repeat(8193) },
  { at: Number.NaN },
  { at: 0 },
  { at: 9e15 },
  { status: 'ready' },
  { connection: 'online' },
  { runtime: { kind: 'managed', fingerprint: 'not-a-hash' } },
  { reason: 'arbitrary' },
])('ignores malformed observations without widening capabilities: %j', (patch) => {
  expect(normalizeGeneralAgentTest({ ...observation, ...patch })).toBeUndefined()
})
it('keeps ordinary keys and URL credential fields out of the capability identity', () => {
  const identity = modelCapabilityIdentity('custom', {
    model: 'fixture',
    apiKey: 'private-api-key',
    baseUrl:
      'https://account:private-password@example.test/v1?api_key=private-query-key&api-version=2025&sig=private-signature&x=private-arbitrary#private-fragment',
  })
  expect(identity).not.toMatch(/private-|account/)
  expect(identity).toContain('api-version=2025')
})
it('replaces malformed endpoint text with a safe marker and never reuses its cached verdict', () => {
  const config = {
    model: 'fixture',
    apiKey: '',
    baseUrl: 'http://bad host/?token=private-invalid-token#private-invalid-fragment',
  }
  const identity = modelCapabilityIdentity('custom', config)
  expect(identity).toContain('[invalid endpoint]')
  expect(identity).not.toMatch(/private-|bad host|token=/)
  expect(canReuseModelCapabilityTest(config)).toBe(false)
  expect(
    modelPolicyOf('custom', {
      ...config,
      policy: { tested: { identity, at: 1, tools: false } },
    }).tools,
  ).toBeUndefined()
})
