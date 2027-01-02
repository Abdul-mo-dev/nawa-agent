import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, expect, it, vi } from 'vitest'
import {
  evaluatePiTask,
  evaluationProfile,
  piEvaluationConfig,
  type PiEvaluationTrial,
} from './helpers/pi-evaluation'
import { piEvaluationScenarios } from './helpers/pi-evaluation-scenarios'

vi.mock('../src/main/general-agent/pi-worker.mjs?asset', () => ({
  default: fileURLToPath(new URL('../src/main/general-agent/pi-worker.mjs', import.meta.url)),
}))

const config = piEvaluationConfig(process.env)
const trials = piEvaluationScenarios.flatMap((scenario) =>
  Array.from({ length: config?.repetitions ?? 1 }, (_, index) => ({
    scenario,
    id: scenario.id,
    repetition: index + 1,
  })),
)
const results = new Map<string, PiEvaluationTrial>()

async function piVersion() {
  const require = createRequire(import.meta.url)
  // The SDK exports only an ESM entry point. Read metadata without resolving
  // its main module through the CommonJS loader.
  const name = '@earendil-works/pi-coding-agent'
  for (const directory of require.resolve.paths(name) ?? []) {
    try {
      const metadata = JSON.parse(await readFile(join(directory, name, 'package.json'), 'utf8'))
      if (metadata.name === name) return String(metadata.version)
    } catch {
      /* The entry point may be several directories below package.json. */
    }
  }
  return 'unknown'
}

afterAll(async () => {
  const reportPath = process.env.NAWA_PI_TEST_REPORT
  if (!reportPath || !config) return
  const observations = trials.map(
    ({ scenario, repetition }) =>
      results.get(`${scenario.id}:${repetition}`) ?? {
        id: scenario.id,
        repetition,
        language: scenario.language,
        category: scenario.category,
        status: 'skipped',
        reason: 'Test was filtered or did not execute.',
      },
  )
  const report = {
    version: 1,
    suite: 'general-agent-pi-live',
    recordedAt: new Date().toISOString(),
    profile: evaluationProfile(config),
    runtime: { piSdk: await piVersion(), node: process.version, platform: process.platform },
    limits: {
      requestsPerCase: config.maxRequests,
      timeoutMsPerCase: config.timeoutMs,
      repetitions: config.repetitions,
    },
    notes: [
      'Production Pi worker and installed SDK; a constrained fixture tool set and test approval policy, not the complete desktop tool catalog.',
      'The fixed endpoint relay forwards request bodies unchanged and rejects redirects. No credentials, prompts, file contents, model prose or absolute fixture paths are written to this report.',
      'Only the listed acceptance checks establish task success. Partial means at least one check passed but the complete task did not pass.',
      'Usage is recorded only when the endpoint supplies it. Schema-accepted counts are calls that reached the production approval hook after Pi argument validation; not-reviewed calls may be invalid or interrupted.',
      'Repeated proposals can be legitimate, including the intended read retry. They are observations, not an automatic loop verdict.',
      'The stop and retry scenarios use deterministic host fixtures. Restart continuity exercises two real-model turns with a fresh worker; context compaction remains covered separately by scripted SDK integration tests.',
      'No native editor, Office rendering, real connected-service operation, Windows UI responsiveness or installer behavior is evaluated here.',
    ],
    summary: Object.fromEntries(
      ['success', 'partial', 'failure', 'skipped'].map((status) => [
        status,
        observations.filter((trial) => trial.status === status).length,
      ]),
    ),
    trials: observations,
  }
  const target = resolve(reportPath)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, `${JSON.stringify(report, null, 2)}\n`)
})

it.skipIf(!config).each(trials)(
  'evaluates Pi task $id (trial $repetition)',
  async ({ scenario, repetition }) => {
    const observation = await evaluatePiTask(config!, scenario, repetition)
    results.set(`${scenario.id}:${repetition}`, observation)
    expect(observation.status, JSON.stringify(observation, null, 2)).toBe('success')
  },
  (config?.timeoutMs ?? 180000) + 20000,
)
