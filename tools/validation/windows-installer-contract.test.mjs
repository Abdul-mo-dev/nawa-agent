import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import {
  assertOwnedPath,
  assertPreserved,
  assertUpgradePair,
  buildFingerprint,
  captureBuild,
  validateIdentity,
  validateRun,
  versionDirection,
} from '../../test-files/windows-installer/validation-contract.mjs'

let workspace, build
const hash = (text) => createHash('sha256').update(text).digest('hex')
const clone = (value) => JSON.parse(JSON.stringify(value))
async function file(path, text = 'fixture') {
  await mkdir(resolve(path, '..'), { recursive: true })
  await writeFile(path, text)
}
before(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'nawa validation contracts '))
  for (const app of ['shell', 'docs', 'sheets', 'slides', 'pdf', 'markdown', 'html'])
    for (const path of ['preload/index.js', 'renderer/index.html'])
      await file(join(workspace, 'apps', app, 'out', path), `${app}/${path}`)
  await file(join(workspace, 'apps/shell/out/main/index.js'))
  await file(join(workspace, 'apps/shell/out/main/history-worker.cjs'), 'worker baseline')
  build = await captureBuild(workspace)
})
after(async () => {
  await rm(workspace, { recursive: true, force: true })
})

function manifest(root, candidate = false) {
  const captured = clone(build)
  if (candidate) {
    captured.files[0].sha256 = hash('changed application code')
    captured.fingerprint = buildFingerprint(captured.files)
  }
  return {
    schemaVersion: 2,
    root,
    buildWorkspace: workspace,
    name: 'Nawa Validation fixture',
    guid: '11111111-2222-4333-8444-555555555555',
    appId: 'com.nawa.validation.fixture',
    executable: 'NawaValidation.exe',
    version: '0.1.0',
    installDirectory: join(root, 'installed app with spaces'),
    associations: ['docx', 'xlsx', 'pptx'].map((ext) => ({
      ext,
      name: `com.nawa.validation.fixture.${ext}`,
    })),
    build: captured,
  }
}
async function runFixture({ previous = false } = {}) {
  await mkdir(join(workspace, '.task'), { recursive: true })
  const root = await mkdtemp(join(workspace, '.task/windows-installer-'))
  const value = manifest(root, previous)
  if (previous) {
    value.previous = { ...manifest(root), installerSha256: hash('previous installer') }
    await file(join(root, 'baseline/previous-installer.exe'), 'previous installer')
  }
  await file(
    join(root, `package/Nawa-Validation-Setup-${value.version}.exe`),
    'candidate installer',
  )
  await file(join(root, 'manifest.json'), JSON.stringify(value))
  return { root, value }
}

test('captures shell workers, preload, renderers and all six editor code trees', () => {
  assert(build.files.some((entry) => entry.path === 'out/main/history-worker.cjs'))
  assert.equal(build.files.length, 16)
  assert.equal(build.fingerprint, buildFingerprint(build.files))
})

test('no baseline yields no upgrade claim or previous installer evidence', async () => {
  const { root } = await runFixture()
  const result = await validateRun(root, { workspace })
  assert.equal(result.previousInstaller, undefined)
  assert.equal(result.upgradeKind, undefined)
  assert.equal(result.currentSha256, hash('candidate installer'))
})

test('accepts different code with the same version and records a build migration', async () => {
  const { root } = await runFixture({ previous: true })
  const result = await validateRun(root, { workspace })
  assert.equal(result.upgradeKind, 'same-version-build-migration')
  assert.notEqual(result.manifest.build.fingerprint, result.manifest.previous.build.fingerprint)
})

test('distinguishes a version increase and refuses a downgrade or identical code', () => {
  const previous = manifest('previous'),
    current = manifest('current', true)
  current.version = '0.2.0'
  assert.equal(assertUpgradePair(current, previous), 'version-increase')
  current.version = '0.0.9'
  assert.throws(() => assertUpgradePair(current, previous), /older than/)
  current.version = '0.2.0'
  current.build = clone(previous.build)
  assert.throws(() => assertUpgradePair(current, previous), /identical application code/)
})

test('compares prerelease numbers and ignores build metadata for version increases', () => {
  assert.equal(versionDirection('1.0.0-rc.2', '1.0.0-rc.10'), 1)
  assert.equal(versionDirection('1.0.0-rc.10', '1.0.0'), 1)
  assert.equal(versionDirection('1.0.0', '1.0.0-rc.1'), -1)
  assert.equal(versionDirection('1.0.0+previous', '1.0.0+current'), 0)
})

test('rejects mismatched identity and production ProgIDs', () => {
  const previous = manifest('previous'),
    current = manifest('current', true)
  previous.guid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
  assert.throws(() => assertUpgradePair(current, previous), /different guid/)
  current.appId = 'com.nawa.production'
  assert.throws(() => validateIdentity(current), /production or invalid/)
  const changed = manifest('new')
  changed.associations[0].name = 'Nawa.docx'
  assert.throws(() => validateIdentity(changed), /non-validation ProgID/)
})

test('rejects identical installer bytes even when the manifest claims different code', async () => {
  const { root } = await runFixture({ previous: true })
  await file(join(root, 'package/Nawa-Validation-Setup-0.1.0.exe'), 'previous installer')
  await assert.rejects(validateRun(root, { workspace }), /installer bytes are identical/)
})

test('rejects changed baseline bytes and forged build fingerprints', async () => {
  const { root, value } = await runFixture({ previous: true })
  await file(join(root, 'baseline/previous-installer.exe'), 'changed after preparation')
  await assert.rejects(validateRun(root, { workspace }), /changed after preparation/)
  value.build.files[0].sha256 = hash('tampered')
  assert.throws(() => validateIdentity(value), /fingerprint does not match/)
})

test('rejects reused profiles and run directories before installation; cleanup remains available', async () => {
  for (const existing of [
    'preservation-profile',
    'registry-before.json',
    'installed app with spaces',
  ]) {
    const { root } = await runFixture()
    const evidence = existing.endsWith('.json')
      ? join(root, existing)
      : join(root, existing, 'evidence.txt')
    await file(evidence, 'user evidence must remain')
    await assert.rejects(validateRun(root, { workspace }), /already been used/)
    await validateRun(root, { workspace, cleanupOnly: true })
    assert.equal(await readFile(evidence, 'utf8'), 'user evidence must remain')
  }
})

test('refuses path escapes and symlinked run content without following them', async (context) => {
  const { root, value } = await runFixture()
  value.installDirectory = join(workspace, 'outside-owned-run')
  await file(join(root, 'manifest.json'), JSON.stringify(value))
  await assert.rejects(validateRun(root, { workspace }), /owned install directory/)
  await assert.rejects(assertOwnedPath(root, workspace), /escapes/)
  const link = join(root, 'linked-profile')
  try {
    await symlink(workspace, link, 'junction')
  } catch (error) {
    if (error.code === 'EPERM') return context.skip('Host does not allow test symlinks.')
    throw error
  }
  await assert.rejects(
    assertOwnedPath(root, join(link, 'child'), { missing: true }),
    /Links are not allowed/,
  )
})

test('refuses build paths outside packaged code and incomplete editor snapshots', () => {
  const value = manifest('new')
  value.build.files[0].path = '../app-settings.json'
  assert.throws(() => validateIdentity(value), /Invalid build file path/)
  const incomplete = manifest('new')
  incomplete.build.files = incomplete.build.files.filter(
    (entry) => entry.path !== 'modules/docs/renderer/index.html',
  )
  incomplete.build.fingerprint = buildFingerprint(incomplete.build.files)
  assert.throws(() => validateIdentity(incomplete), /Missing editor build file/)
})

test('preservation comparison detects lost history, empty-text attachments and settings changes', () => {
  const expected = {
    schemaVersion: 1,
    conversations: [{ id: 'history', messages: [{ text: 'answer' }] }],
    drafts: [
      { text: 'unsent' },
      { text: '', agent: { options: { skillIds: ['skill'] } } },
      { text: '', agent: { resources: { files: ['C:\\reference.md'] } } },
      { text: '', agent: { options: { reasoning: 'high' } } },
    ],
  }
  assertPreserved(expected, clone(expected))
  const optionalIpcFields = clone(expected)
  optionalIpcFields.conversations[0].messages[0].snapshotHash = undefined
  assertPreserved(expected, optionalIpcFields)
  for (const mutate of [
    (value) => {
      value.conversations[0].messages = []
    },
    (value) => {
      value.drafts[0].text = ''
    },
    (value) => {
      value.drafts[1].agent.options.skillIds = []
    },
    (value) => {
      value.drafts[2].agent.resources.files = []
    },
    (value) => {
      value.drafts[3].agent.options.reasoning = 'default'
    },
  ]) {
    const changed = clone(expected)
    mutate(changed)
    assert.throws(() => assertPreserved(expected, changed), /Saved conversations or drafts changed/)
  }
})

test('legacy cleanup can recover an old run without inventing upgrade evidence', async () => {
  const { root, value } = await runFixture()
  delete value.schemaVersion
  delete value.build
  await file(join(root, 'manifest.json'), JSON.stringify(value))
  await validateRun(root, { workspace, cleanupOnly: true })
  await assert.rejects(validateRun(root, { workspace }), /Unsupported validation manifest/)
})

test('driver contract gates upgraded on preservation and reports reinstall independently', async () => {
  const source = await readFile(
    new URL('../../test-files/windows-installer/validate.ps1', import.meta.url),
    'utf8',
  )
  assert.match(source, /upgraded = \$false/u)
  assert.match(
    source,
    /status = 'not-run'; reason = 'No previous validation installer was supplied\.'/u,
  )
  assert.match(source, /Run-Runtime 'verify-upgrade'[\s\S]*?\$report\.upgraded = \$true/u)
  assert.match(source, /Run-Runtime 'verify-reinstall'[\s\S]*?\$report\.reinstalled = \$true/u)
  assert.equal((source.match(/\$report\.upgraded = \$true/gu) ?? []).length, 1)
  assert.match(source, /Assert-InstallerIdentity \$inputs\.previousInstaller \$manifest\.previous/u)
})

test('acceptance requires native cleanup while recovery may repair PATH', async () => {
  const source = await readFile(
    new URL('../../test-files/windows-installer/validate.ps1', import.meta.url),
    'utf8',
  )
  const decision = source.slice(source.indexOf('  $executionPassed ='))
  assert.match(decision, /\$cleanupComplete = .*\$report\.installDirectoryRemoved/u)
  assert.match(decision, /\$cleanupComplete = .*\$report\.defaultsRestored/u)
  assert.match(decision, /\(\$CleanupOnly -or \$report\.installerPathCleanupPassed\)/u)
  assert.match(decision, /\$report\.passed = \$executionPassed -and \$cleanupComplete/u)
  assert.match(source, /\$report\.defaultsRestored = \$defaultsMatch/u)
  assert.doesNotMatch(source, /\$report\.defaultsRestored = \$true/u)
  assert.match(source, /Test-SameValue \$after \$entry\.before\)\) \{ \$defaultsMatch = \$false/u)
  assert.match(source, /Test-SameValue \$choice \$entry\.choice\)\) \{ \$defaultsMatch = \$false/u)
})
