import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const HASH = /^[a-f\d]{64}$/u
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024
const EDITORS = ['docs', 'sheets', 'slides', 'pdf', 'markdown', 'html']
const sha256 = (value) => createHash('sha256').update(value).digest('hex')

export async function hashFile(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

/** Reject links and path escapes before a driver writes or launches owned data. */
export async function assertOwnedPath(root, target, { missing = false } = {}) {
  root = resolve(root)
  target = resolve(target)
  const child = relative(root, target)
  assert(
    child && !isAbsolute(child) && !child.split(sep).includes('..'),
    'Path escapes its owned directory.',
  )
  let current = root
  for (const part of ['', ...child.split(sep)]) {
    if (part) current = join(current, part)
    const entry = await lstat(current).catch((error) => {
      if (missing && error.code === 'ENOENT') return null
      throw error
    })
    if (!entry) continue
    assert(!entry.isSymbolicLink(), `Links are not allowed in validation paths: ${current}`)
    assert(current === target || entry.isDirectory(), `Not an ordinary directory: ${current}`)
    assert(entry.isDirectory() || entry.isFile(), `Not an ordinary validation path: ${current}`)
  }
  return target
}

export function buildFingerprint(files) {
  return sha256(
    JSON.stringify(files.map(({ kind, path, sha256, bytes }) => [kind, path, sha256, bytes])),
  )
}

/** Capture code that packaging copies unchanged, excluding generated signing/license metadata. */
export async function captureBuild(workspace) {
  const files = []
  async function add(source, kind, path) {
    await assertOwnedPath(workspace, source)
    const info = await lstat(source)
    assert(info.isFile() && info.size <= 128 * 1024 * 1024, `Invalid build file: ${source}`)
    files.push({ kind, path, sha256: await hashFile(source), bytes: info.size })
    assert(files.length <= 8192, 'Too many validation build files.')
  }
  async function renderer(source, kind, target) {
    await assertOwnedPath(workspace, source)
    for (const entry of await readdir(source, { withFileTypes: true })) {
      assert(!entry.isSymbolicLink(), `Build contains a link: ${entry.name}`)
      if (entry.isDirectory())
        await renderer(join(source, entry.name), kind, `${target}/${entry.name}`)
      else if (/\.(?:html|js|cjs|mjs|css)$/u.test(entry.name))
        await add(join(source, entry.name), kind, `${target}/${entry.name}`)
    }
  }
  for (const part of ['main', 'preload'])
    await renderer(join(workspace, 'apps/shell/out', part), 'asar', `out/${part}`)
  await renderer(join(workspace, 'apps/shell/out/renderer'), 'asar', 'out/renderer')
  for (const editor of EDITORS) {
    await add(
      join(workspace, 'apps', editor, 'out/preload/index.js'),
      'resource',
      `modules/${editor}/preload/index.js`,
    )
    await renderer(
      join(workspace, 'apps', editor, 'out/renderer'),
      'resource',
      `modules/${editor}/renderer`,
    )
  }
  files.sort((a, b) => `${a.kind}/${a.path}`.localeCompare(`${b.kind}/${b.path}`, 'en'))
  const build = { fingerprint: buildFingerprint(files), files }
  validateBuild(build)
  return build
}

function validateBuild(build) {
  assert(
    build && HASH.test(build.fingerprint),
    'Missing recorded build fingerprint. Prepare a new baseline with this driver.',
  )
  assert(
    Array.isArray(build.files) && build.files.length > 0 && build.files.length <= 8192,
    'Invalid build file count.',
  )
  const names = new Set()
  for (const file of build.files) {
    assert(file && ['asar', 'resource'].includes(file.kind), 'Invalid build file kind.')
    assert(
      typeof file.path === 'string' && file.path.length <= 500 && !/[\\:\p{Cc}]/u.test(file.path),
      'Invalid build file path.',
    )
    assert(
      !file.path.startsWith('/') &&
        file.path.split('/').every((part) => part && part !== '.' && part !== '..'),
      'Invalid build file path.',
    )
    assert(
      file.kind === 'asar'
        ? /^out\/(?:main|preload|renderer)\//u.test(file.path)
        : /^modules\/(?:docs|sheets|slides|pdf|markdown|html)\/(?:preload|renderer)\//u.test(
            file.path,
          ),
      'Build file is outside packaged application code.',
    )
    assert(
      HASH.test(file.sha256) &&
        Number.isSafeInteger(file.bytes) &&
        file.bytes >= 0 &&
        file.bytes <= 128 * 1024 * 1024,
      'Invalid build file digest.',
    )
    const key = `${file.kind}/${file.path}`
    assert(!names.has(key), 'Duplicate build file.')
    names.add(key)
  }
  for (const path of ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html'])
    assert(names.has(`asar/${path}`), `Missing shell build file: ${path}`)
  for (const editor of EDITORS)
    for (const path of ['preload/index.js', 'renderer/index.html'])
      assert(
        names.has(`resource/modules/${editor}/${path}`),
        `Missing editor build file: ${editor}/${path}`,
      )
  assert.equal(
    buildFingerprint(build.files),
    build.fingerprint,
    'Recorded build fingerprint does not match its files.',
  )
}

export function validateIdentity(manifest, { legacyCleanup = false } = {}) {
  assert(
    manifest &&
      (manifest.schemaVersion === 2 || (legacyCleanup && manifest.schemaVersion === undefined)),
    'Unsupported validation manifest. Prepare this run with the current driver.',
  )
  assert(
    /^com\.nawa\.validation\.[a-z\d-]{3,50}$/u.test(manifest.appId),
    'Refusing a production or invalid application identity.',
  )
  assert(
    /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu.test(manifest.guid),
    'Invalid validation installer GUID.',
  )
  assert(
    /^Nawa Validation [a-z\d-]{3,50}$/iu.test(manifest.name) &&
      manifest.executable === 'NawaValidation.exe',
    'Invalid validation product identity.',
  )
  assert(
    typeof manifest.version === 'string' &&
      /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[a-z\d-]+(?:\.[a-z\d-]+)*)?(?:\+[a-z\d-]+(?:\.[a-z\d-]+)*)?$/iu.test(
        manifest.version,
      ) &&
      manifest.version.length <= 100,
    'Invalid application version.',
  )
  assert(
    Array.isArray(manifest.associations) &&
      manifest.associations.length > 0 &&
      manifest.associations.length <= 256,
    'Invalid associations.',
  )
  const extensions = new Set()
  for (const entry of manifest.associations) {
    assert(
      /^[a-z\d]{1,20}$/u.test(entry.ext) && entry.name === `${manifest.appId}.${entry.ext}`,
      'Refusing a non-validation ProgID.',
    )
    assert(!extensions.has(entry.ext), 'Duplicate association.')
    extensions.add(entry.ext)
  }
  for (const extension of ['docx', 'xlsx', 'pptx'])
    assert(extensions.has(extension), `Missing .${extension} association.`)
  if (!legacyCleanup || manifest.schemaVersion === 2) validateBuild(manifest.build)
  return manifest
}

export function versionDirection(previous, current) {
  const parts = (value) => {
    const [release, prerelease] = value.split('+')[0].split(/-(.*)/u)
    return { release: release.split('.').map(BigInt), prerelease: prerelease?.split('.') }
  }
  const a = parts(previous),
    b = parts(current)
  for (let index = 0; index < 3; index++)
    if (a.release[index] !== b.release[index]) return a.release[index] < b.release[index] ? 1 : -1
  if (!a.prerelease || !b.prerelease) return a.prerelease ? 1 : b.prerelease ? -1 : 0
  for (let index = 0; index < Math.max(a.prerelease.length, b.prerelease.length); index++) {
    const left = a.prerelease[index],
      right = b.prerelease[index]
    if (left === right) continue
    if (left === undefined) return 1
    if (right === undefined) return -1
    const numericLeft = /^\d+$/u.test(left),
      numericRight = /^\d+$/u.test(right)
    if (numericLeft !== numericRight) return numericLeft ? 1 : -1
    return (numericLeft ? BigInt(left) < BigInt(right) : left < right) ? 1 : -1
  }
  return 0
}

export function assertUpgradePair(current, previous) {
  validateIdentity(current)
  validateIdentity(previous)
  for (const field of ['appId', 'guid', 'name', 'executable'])
    assert.equal(previous[field], current[field], `Previous installer has a different ${field}.`)
  assert.deepEqual(
    previous.associations.map(({ ext, name }) => [ext, name]),
    current.associations.map(({ ext, name }) => [ext, name]),
    'Previous installer has different validation associations.',
  )
  assert.notEqual(
    previous.build.fingerprint,
    current.build.fingerprint,
    'Baseline and candidate contain identical application code; this is a reinstall, not an upgrade.',
  )
  const direction = versionDirection(previous.version, current.version)
  assert(
    direction >= 0,
    'Candidate version is older than the baseline; downgrade validation is not an upgrade.',
  )
  return direction === 0 ? 'same-version-build-migration' : 'version-increase'
}

export async function readManifest(path, options) {
  const info = await lstat(path)
  assert(
    info.isFile() && !info.isSymbolicLink() && info.size <= MAX_MANIFEST_BYTES,
    'Invalid or oversized validation manifest.',
  )
  return validateIdentity(JSON.parse(await readFile(path, 'utf8')), options)
}

export async function validateRun(root, { workspace, cleanupOnly = false } = {}) {
  root = resolve(root)
  workspace = resolve(workspace ?? join(import.meta.dirname, '../..'))
  await assertOwnedPath(workspace, root)
  const owned = relative(join(workspace, '.task'), root)
  assert(
    owned && !isAbsolute(owned) && !owned.split(sep).includes('..'),
    'Run directory must be owned scratch data under .task.',
  )
  const manifest = await readManifest(join(root, 'manifest.json'), { legacyCleanup: cleanupOnly })
  assert.equal(resolve(manifest.root), root, 'Manifest belongs to another run directory.')
  assert.equal(
    resolve(manifest.installDirectory),
    join(root, 'installed app with spaces'),
    'Invalid owned install directory.',
  )
  await assertOwnedPath(root, manifest.installDirectory, { missing: true })
  const installed = await lstat(manifest.installDirectory).catch((error) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  assert(!installed || installed.isDirectory(), 'Invalid owned install directory type.')
  if (cleanupOnly) return { manifest }
  for (const path of [
    manifest.installDirectory,
    join(root, 'preservation-profile'),
    join(root, 'preservation-seed.json'),
    join(root, 'registry-before.json'),
  ]) {
    const existing = await lstat(path).catch((error) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    assert(
      !existing,
      'Validation run has already been used. Use -CleanupOnly for recovery, then prepare a fresh run.',
    )
  }
  const installer = join(root, 'package', `Nawa-Validation-Setup-${manifest.version}.exe`)
  await assertOwnedPath(root, installer)
  assert((await lstat(installer)).isFile(), 'Current installer is not an ordinary file.')
  const currentSha256 = await hashFile(installer)
  let previousInstaller, previousSha256, upgradeKind
  if (manifest.previous) {
    upgradeKind = assertUpgradePair(manifest, manifest.previous)
    previousInstaller = join(root, 'baseline/previous-installer.exe')
    await assertOwnedPath(root, previousInstaller)
    assert((await lstat(previousInstaller)).isFile(), 'Previous installer is not an ordinary file.')
    previousSha256 = await hashFile(previousInstaller)
    assert(HASH.test(manifest.previous.installerSha256), 'Missing previous installer digest.')
    assert.equal(
      previousSha256,
      manifest.previous.installerSha256,
      'Previous installer changed after preparation.',
    )
    assert.notEqual(
      previousSha256,
      currentSha256,
      'Previous and current installer bytes are identical.',
    )
  }
  return { manifest, installer, currentSha256, previousInstaller, previousSha256, upgradeKind }
}

/** Compare semantic records, not SQLite file bytes that change during migration/checkpointing. */
export function assertPreserved(expected, actual) {
  assert(
    expected &&
      expected.schemaVersion === 1 &&
      Array.isArray(expected.conversations) &&
      expected.conversations.length === 1,
    'Invalid history preservation evidence.',
  )
  assert(
    Array.isArray(expected.drafts) && expected.drafts.length === 4,
    'Invalid draft preservation evidence.',
  )
  // IPC can return explicit undefined optional fields; JSON evidence omits them.
  assert.deepEqual(
    JSON.parse(JSON.stringify(actual)),
    JSON.parse(JSON.stringify(expected)),
    'Saved conversations or drafts changed across application launches.',
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    assert(
      process.argv.length >= 3 &&
        process.argv.length <= 4 &&
        (!process.argv[3] || process.argv[3] === '--cleanup-only'),
      'Usage: node validation-contract.mjs <run-directory> [--cleanup-only]',
    )
    console.log(
      JSON.stringify(
        await validateRun(process.argv[2], { cleanupOnly: process.argv[3] === '--cleanup-only' }),
      ),
    )
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
