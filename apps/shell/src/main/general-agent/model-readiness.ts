import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  activeProvider,
  applyChatModel,
  modelCapabilityIdentity,
  normalizeGeneralAgentTest,
  type AiGeneralAgentReadiness,
  type AiGeneralAgentTest,
  type AiSettings,
} from '@nawa/ai-provider'
import { generalAgentModel } from './model'
import { runPiTurn, type PiModel, type PiTurn } from './pi'

/** Bump when Pi or Nawa's adapter behavior changes; old observations then need retesting. */
export const PI_READINESS_ADAPTER = 'pi-1.7.0/nawa-1'
export const GENERAL_AGENT_TEST_MAX_AGE = 7 * 24 * 60 * 60 * 1000

/** Never persist URL query values, credentials or per-probe session headers. */
export function generalAgentModelFingerprint(model: PiModel): string {
  const endpoint = new URL(model.baseUrl)
  endpoint.hash = ''
  return createHash('sha256')
    .update(
      JSON.stringify([
        PI_READINESS_ADAPTER,
        model.id,
        model.api,
        endpoint.href,
        model.contextWindow,
        model.maxTokens,
        model.maxTokensField,
        model.reasoning,
        model.vision,
        model.local,
      ]),
    )
    .digest('hex')
}

interface ReadinessOptions {
  runtime?: (baseUrl: string, model: string) => Promise<AiGeneralAgentTest['runtime']>
  run?: (turn: PiTurn) => Promise<void>
  signal?: AbortSignal
  timeoutMs?: number
  now?: () => number
}

function configuration(settings: AiSettings) {
  const selected = applyChatModel(
    { ...settings, provider: activeProvider(settings) },
    settings.selectedChatModelId,
  )
  return {
    settings: selected,
    provider: selected.provider,
    config: selected.providers[selected.provider],
  }
}

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

/** Reads only saved configuration and local metadata; it never contacts a model endpoint. */
export async function inspectGeneralAgentReadiness(
  settings: AiSettings,
  options: ReadinessOptions = {},
): Promise<AiGeneralAgentReadiness> {
  const { provider, config } = configuration(settings)
  const test = normalizeGeneralAgentTest(config?.policy?.generalAgentTest)
  if (provider === 'codex') return { status: 'unsupported', ...(test ? { test } : {}) }
  if (!test) return { status: 'untested' }
  if (
    test.adapter !== PI_READINESS_ADAPTER ||
    test.identity !== modelCapabilityIdentity(provider, config)
  )
    return { status: 'stale', staleReason: 'configuration', test }
  const age = (options.now ?? Date.now)() - test.at
  if (age < 0 || age > GENERAL_AGENT_TEST_MAX_AGE)
    return { status: 'stale', staleReason: 'expired', test }
  let model: ReturnType<typeof generalAgentModel>
  try {
    model = generalAgentModel(settings, settings.selectedChatModelId ?? '', 'model-readiness')
  } catch {
    return test.status === 'error' && test.reason === 'configuration'
      ? { status: 'error', test }
      : { status: 'stale', staleReason: 'configuration', test }
  }
  if (test.configurationFingerprint !== generalAgentModelFingerprint(model))
    return { status: 'stale', staleReason: 'configuration', test }
  const runtime = (await options.runtime?.(model.baseUrl, model.id)) ?? { kind: 'external' }
  if (JSON.stringify(test.runtime) !== JSON.stringify(runtime))
    return { status: 'stale', staleReason: 'runtime', test }
  return { status: test.status, test }
}

/** Explicit Settings action using the production Pi worker and synthetic data only. */
export async function testGeneralAgentModel(
  settings: AiSettings,
  options: ReadinessOptions = {},
): Promise<AiGeneralAgentTest> {
  const { provider, config } = configuration(settings)
  const observation: AiGeneralAgentTest = {
    version: 1,
    route: 'pi',
    adapter: PI_READINESS_ADAPTER,
    identity: modelCapabilityIdentity(provider, config),
    at: (options.now ?? Date.now)(),
    status: 'error',
    connection: 'unconfirmed',
    runtime: { kind: 'external' },
  }
  if (provider === 'codex') return { ...observation, status: 'unsupported', reason: 'unsupported' }
  const deadline = AbortSignal.timeout(options.timeoutMs ?? 120_000)
  const guard = new AbortController()
  const signal = AbortSignal.any([
    deadline,
    guard.signal,
    ...(options.signal ? [options.signal] : []),
  ])
  let model: ReturnType<typeof generalAgentModel>
  try {
    signal.throwIfAborted()
    model = generalAgentModel(
      settings,
      settings.selectedChatModelId ?? '',
      `readiness-${randomUUID()}`,
    )
    observation.configurationFingerprint = generalAgentModelFingerprint(model)
    observation.runtime = options.runtime
      ? await untilAborted(options.runtime(model.baseUrl, model.id), signal)
      : { kind: 'external' }
  } catch {
    return {
      ...observation,
      reason: options.signal?.aborted
        ? 'cancelled'
        : deadline.aborted
          ? 'timeout'
          : 'configuration',
    }
  }

  const nonce = `nawa_${randomUUID().replaceAll('-', '')}`
  const proof = `VERIFIED_${randomUUID().replaceAll('-', '')}`
  const name = 'nawa_general_agent_check'
  let calls = 0,
    completed = 0,
    requests = 0,
    final = ''
  let failed: 'tool-call' | 'tool-result' | undefined
  let root: string | undefined
  try {
    signal.throwIfAborted()
    root = await mkdtemp(join(tmpdir(), 'nawa-model-readiness-'))
    const cwd = join(root, 'work')
    await mkdir(cwd)
    await (options.run ?? runPiTurn)({
      cwd,
      sessionDir: join(root, 'session'),
      model,
      signal,
      prompt: `This is a model readiness test. Call ${name} exactly once with nonce "${nonce}". Read the returned verificationReceipt and reply with that receipt. Do not use any other tool.`,
      approve: async (request) => {
        observation.connection = 'responded'
        if (
          request.name !== name ||
          request.input.nonce !== nonce ||
          Object.keys(request.input).length !== 1 ||
          calls
        ) {
          failed = 'tool-call'
          guard.abort()
          return false
        }
        calls++
        return true
      },
      hostTools: {
        definitions: [
          {
            name,
            description:
              'Return a synthetic verification receipt for the supplied nonce. This test tool has no external effects.',
            parameters: {
              type: 'object',
              properties: { nonce: { type: 'string', enum: [nonce] } },
              required: ['nonce'],
              additionalProperties: false,
            },
          },
        ],
        execute: async (request) => {
          signal.throwIfAborted()
          if (request.name !== name || request.input.nonce !== nonce || calls !== 1 || completed)
            throw new Error('No matching readiness check.')
          completed++
          return JSON.stringify({ verificationReceipt: proof })
        },
      },
      onText: (delta) => {
        final = (final + delta).slice(-8192)
      },
      onTool: (event) => {
        if (event.phase === 'end' && (event.isError || event.cancelled)) failed ??= 'tool-call'
      },
      onModel: (event) => {
        if (event.phase === 'start' && ++requests > 3) {
          failed ??= 'tool-call'
          guard.abort()
        }
        if (event.phase === 'end' && ['completed', 'incomplete'].includes(event.status ?? ''))
          observation.connection = 'responded'
        if (event.status === 'incomplete') failed ??= 'tool-result'
      },
    })
    if (failed || calls !== 1 || completed !== 1 || !final.includes(proof))
      return {
        ...observation,
        status: 'failed',
        reason: failed ?? (completed ? 'tool-result' : 'tool-call'),
      }
    return { ...observation, status: 'passed' }
  } catch {
    // Endpoint errors and timeout are observations, never permanent capability verdicts.
    if (failed) return { ...observation, status: 'failed', reason: failed }
    return {
      ...observation,
      reason: options.signal?.aborted
        ? 'cancelled'
        : deadline.aborted
          ? 'timeout'
          : 'request-failed',
    }
  } finally {
    if (root) await rm(root, { recursive: true, force: true }).catch(() => {})
  }
}
