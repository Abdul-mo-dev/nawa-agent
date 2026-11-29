import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluateAudit, assertDevelopmentOnlyMitigations } from './dependency-security-policy.mjs'
const now = new Date('2026-10-18T00:00:00Z')
const advisory = {
  name: 'example',
  severity: 'high',
  url: 'https://github.com/advisories/GHSA-example',
}
const audit = { auditReportVersion: 2, vulnerabilities: { example: { via: [advisory] } } }
const rule = {
  advisory: 'GHSA-example',
  package: 'example',
  version: '1.0.0',
  reviewBy: '2026-11-17',
  reason: 'Reviewed mitigation',
  evidence: ['test'],
}
test('accepts only the reviewed version until its review deadline', () => {
  assert.equal(evaluateAudit(audit, { mitigations: [rule] }, () => '1.0.0', now).length, 1)
  for (const [policy, version, date] of [
    [{ mitigations: [] }, '1.0.0', now],
    [{ mitigations: [rule] }, '1.0.1', now],
    [{ mitigations: [rule] }, '1.0.0', new Date('2026-11-18')],
  ])
    assert.throws(() => evaluateAudit(audit, policy, () => version, date), /Unmitigated/)
})
test('rejects registry failures and critical advisories', () => {
  assert.throws(
    () => evaluateAudit({ error: { code: 'ENETDOWN' } }, { mitigations: [] }, () => ''),
    /complete/,
  )
  const critical = structuredClone(audit)
  critical.vulnerabilities.example.via[0].severity = 'critical'
  assert.throws(
    () => evaluateAudit(critical, { mitigations: [rule] }, () => '1.0.0', now),
    /Unmitigated/,
  )
})

test('accepts an explicitly reviewed set and rejects drift, missing versions and ambiguous rules', () => {
  const multiple = { ...rule, versions: ['1.0.0', '2.0.0'] }
  delete multiple.version
  const policy = { mitigations: [multiple] }
  assert.equal(evaluateAudit(audit, policy, () => ['2.0.0', '1.0.0'], now).length, 1)
  for (const installed of [
    undefined,
    [],
    ['1.0.0'],
    ['1.0.0', '2.0.1'],
    ['1.0.0', '2.0.0', '3.0.0'],
  ]) {
    assert.throws(() => evaluateAudit(audit, policy, () => installed, now), /Unmitigated/)
  }
  assert.throws(
    () =>
      evaluateAudit(
        audit,
        { mitigations: [{ ...multiple, version: '1.0.0' }] },
        () => ['1.0.0', '2.0.0'],
        now,
      ),
    /Unmitigated/,
  )
})

test('minimatch mitigation stays limited to reviewed development dependencies', async () => {
  const { readFile } = await import('node:fs/promises')
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'))
  const policy = JSON.parse(
    await readFile(new URL('../packaging/security-advisories.json', import.meta.url), 'utf8'),
  )
  const entries = Object.entries(lock.packages).filter(([path]) =>
    path.endsWith('node_modules/minimatch'),
  )
  const reviewed = policy.mitigations.find((item) => item.advisory === 'GHSA-g3hv-75wg-m249')
  assert.doesNotThrow(() => assertDevelopmentOnlyMitigations(lock, policy))
  assert.deepEqual(
    Object.fromEntries(
      entries
        .filter(([, entry]) => entry.dev !== true)
        .map(([path, entry]) => [path, entry.version]),
    ),
    { 'node_modules/@earendil-works/pi-coding-agent/node_modules/minimatch': '11.0.3' },
  )
  assert.deepEqual(
    [...new Set(entries.map(([, entry]) => entry.version))].sort(),
    [...reviewed.versions].sort(),
  )
})

test('release gate rejects production reachability drift independently of registry advisory output', () => {
  const policy = { mitigations: [{ ...rule, developmentOnly: true, reviewedAt: '2026-10-18' }] }
  const lock = {
    packages: {
      'node_modules/example': { version: '1.0.0', dev: true },
      'nested/node_modules/example': { version: '1.0.0', dev: true },
    },
  }
  assert.doesNotThrow(() => assertDevelopmentOnlyMitigations(lock, policy))
  for (const entry of [
    { version: '1.0.0' },
    { version: '1.0.0', dev: false },
    { version: '1.0.0', devOptional: true },
  ]) {
    assert.throws(
      () =>
        assertDevelopmentOnlyMitigations(
          { packages: { ...lock.packages, 'nested/node_modules/example': entry } },
          policy,
        ),
      /production reachability/,
    )
  }
  assert.throws(
    () => assertDevelopmentOnlyMitigations({ packages: {} }, policy),
    /production reachability/,
  )
  assert.throws(
    () => assertDevelopmentOnlyMitigations({ packages: null }, policy),
    /complete lockfile/,
  )
  assert.throws(
    () =>
      assertDevelopmentOnlyMitigations(lock, {
        mitigations: [{ ...policy.mitigations[0], reviewedAt: '2026-11-18' }],
      }),
    /review dates/,
  )
})

test('requires exact patched runtime location, version and audit coverage', () => {
  const path = 'nested/node_modules/example'
  const mitigation = {
    ...rule,
    developmentOnly: true,
    reviewedAt: '2026-10-18',
    versions: ['1.0.0', '2.0.0'],
    reviewedRuntime: { [path]: '2.0.0' },
    severity: 'high',
    affectedRange: '<2.0.0',
  }
  delete mitigation.version
  const policy = { mitigations: [mitigation] }
  const packages = {
    'node_modules/example': { version: '1.0.0', dev: true },
    [path]: { version: '2.0.0' },
  }
  assert.doesNotThrow(() => assertDevelopmentOnlyMitigations({ packages }, policy))
  for (const drift of [
    { ...packages, [path]: { version: '1.0.0' } },
    { ...packages, ['second/' + path]: { version: '2.0.0' } },
    { ...packages, 'node_modules/alias': { name: 'example', version: '1.0.0' } },
    { 'node_modules/example': packages['node_modules/example'] },
    { ...packages, 'node_modules/example': { version: '1.0.1', dev: true } },
  ])
    assert.throws(() => assertDevelopmentOnlyMitigations({ packages: drift }, policy))
  const report = structuredClone(audit)
  const check = () => evaluateAudit(report, policy, () => mitigation.versions, now, packages)
  const finding = report.vulnerabilities.example.via[0]
  finding.range = '<2.0.0'
  for (const nodes of [undefined, [], ['node_modules/nonexistent']]) {
    report.vulnerabilities.example.nodes = nodes
    assert.throws(check, /Unmitigated/)
  }
  report.vulnerabilities.example.nodes = ['node_modules/example']
  assert.equal(check().length, 1)
  finding.range = '<3.0.0'
  assert.throws(check, /Unmitigated/)
  finding.range = '<2.0.0'
  finding.severity = 'moderate'
  assert.throws(check, /Unmitigated/)
  finding.severity = 'high'
  report.vulnerabilities.example.nodes.push(path)
  assert.throws(check, /Unmitigated/)
})
