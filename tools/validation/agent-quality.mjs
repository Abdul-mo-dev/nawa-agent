import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Exercise the real runtime, tool implementations and editor regression suites.
// Live-model scores are separate from deterministic software checks.
const root = fileURLToPath(new URL('../../', import.meta.url))
const directory = resolve(root, '.task', 'agent-quality')
const npm = process.env.npm_execpath
if (!npm) throw new Error('Run this benchmark with npm run benchmark:agents.')
mkdirSync(directory, { recursive: true })

const groups = [
  ['shared', 'agent-core', []],
  ['model-policy', 'ai-provider', ['model-policy', 'general-agent-observation']],
  ['workspace', 'shell', ['directory-', 'workspace-', 'analytics-', 'myagent-skill']],
  [
    'general',
    'shell',
    ['general-agent-', 'native-agent-', 'agent-tool-approval', 'connections-agent-'],
  ],
  ['docs', 'docs', ['agent-docs', 'ai-']],
  [
    'sheets',
    'sheets',
    [
      'ai-',
      'workbook-skill-tools',
      'formula-audit',
      'formula-cached-values',
      'workbook-transactions',
    ],
  ],
  ['slides', 'slides', ['ai-', 'slide-qc', 'qc-screenshot-guard']],
  ['pdf', 'pdf', ['ai-tools', 'ai-context']],
  ['markdown', 'markdown', ['ai-tools', 'ai-doc-writer', 'source-skill', 'redact-agent-view']],
  ['html', 'html', ['tools.test', 'ops.test', 'page-writer', 'preview-policy', 'redact-edit']],
]

const environment = { ...process.env }
delete environment.NAWA_PI_TEST_URL
delete environment.NAWA_LLAMA_TEST_URL
// Recent Node versions expose their own localStorage global, which shadows
// the isolated jsdom storage used by renderer tests when no storage file is set.
if (process.allowedNodeEnvironmentFlags.has('--no-experimental-webstorage')) {
  environment.NODE_OPTIONS = [environment.NODE_OPTIONS, '--no-experimental-webstorage']
    .filter(Boolean)
    .join(' ')
}
const results = []
for (const [group, workspace, filters] of groups) {
  const output = resolve(directory, `${group}-${process.pid}.json`)
  const start = performance.now()
  console.log(`\nAgent quality: ${group}`)
  const run = spawnSync(
    process.execPath,
    [
      npm,
      'test',
      '-w',
      `@nawa/${workspace}`,
      '--',
      ...filters,
      '--reporter=dot',
      '--reporter=json',
      `--outputFile.json=${output}`,
    ],
    {
      cwd: root,
      env: environment,
      stdio: 'inherit',
    },
  )
  let report
  try {
    report = JSON.parse(readFileSync(output, 'utf8'))
  } catch {
    // Build or runner failure before a test report was produced.
  } finally {
    try {
      unlinkSync(output)
    } catch {
      /* A failed runner may not create a report. */
    }
  }
  const passed = report?.numPassedTests ?? 0
  const failed = report?.numFailedTests ?? 0
  const skipped = report?.numPendingTests ?? 0
  results.push({
    group,
    workspace,
    elapsedMs: Math.round(performance.now() - start),
    status: run.status === 0 && report?.success && passed > 0 ? 'passed' : 'failed',
    passed,
    failed,
    skipped,
    failures: (report?.testResults ?? []).flatMap((file) =>
      (file.assertionResults ?? [])
        .filter((test) => test.status === 'failed')
        .map((test) => ({
          name: test.fullName,
          message: test.failureMessages?.[0]?.split('\n')[0]?.slice(0, 500),
        })),
    ),
    ...(run.error ? { runnerError: run.error.message } : {}),
  })
}

const report = {
  version: 1,
  recordedAt: new Date().toISOString(),
  node: process.version,
  platform: process.platform,
  scope:
    'Deterministic runtime and tool tests. Live-model tasks require a separately configured evaluation.',
  groups: results,
}
const target = resolve(directory, 'report.json')
writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`)
console.table(results)
console.log(`Report: ${target}`)
if (results.some((result) => result.status !== 'passed')) process.exitCode = 1
