import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFile, lstat, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import {
  assertOwnedPath,
  assertUpgradePair,
  captureBuild,
  hashFile,
  readManifest,
} from './validation-contract.mjs'

assert.equal(process.platform, 'win32', 'The installer smoke test requires Windows.')
const workspace = resolve(import.meta.dirname, '../..')
const options = {}
for (let index = 2; index < process.argv.length; index += 2) {
  const name = process.argv[index]
  assert(
    ['--build-workspace', '--previous-run', '--previous-installer'].includes(name) &&
      process.argv[index + 1] &&
      !process.argv[index + 1].startsWith('--') &&
      !Object.hasOwn(options, name),
    `Invalid or repeated preparation option: ${name}`,
  )
  options[name] = resolve(process.argv[index + 1])
}
assert(
  !options['--previous-installer'] || options['--previous-run'],
  '--previous-installer requires --previous-run to establish the isolated validation identity.',
)
const buildWorkspace = options['--build-workspace'] ?? workspace
const require = createRequire(import.meta.url)
const base = require(join(buildWorkspace, 'apps/shell/electron-builder.cjs'))
// Fail before allocating a run if either checkout has not been built completely.
const build = await captureBuild(buildWorkspace)
const previousRun = options['--previous-run']
const previous = previousRun ? await readManifest(join(previousRun, 'manifest.json')) : undefined
if (previous)
  assert.equal(
    resolve(previous.root),
    previousRun,
    'Baseline manifest belongs to another directory.',
  )
let previousInstaller
if (previous) {
  previousInstaller =
    options['--previous-installer'] ??
    join(previousRun, 'package', `Nawa-Validation-Setup-${previous.version}.exe`)
  const file = await lstat(previousInstaller)
  assert(
    file.isFile() && !file.isSymbolicLink(),
    'Previous installer must be an ordinary local file.',
  )
}
await mkdir(join(workspace, '.task'), { recursive: true })
await assertOwnedPath(workspace, join(workspace, '.task'))
const root = await mkdtemp(join(workspace, '.task/windows-installer-'))
const tag = root.split(/[\\/]/).at(-1).slice('windows-installer-'.length)
const name = previous?.name ?? `Nawa Validation ${tag}`
const guid = previous?.guid ?? randomUUID()
const appId = previous?.appId ?? `com.nawa.validation.${tag.toLowerCase()}`
const associations = base.fileAssociations.map((entry) => ({
  ...entry,
  name: `${appId}.${entry.ext}`,
  description: entry.description || entry.name,
}))
const include = await readFile(join(buildWorkspace, 'apps/shell/build/installer.nsh'), 'utf8')
await writeFile(join(root, 'installer.nsh'), include)
let sourceRevision = null
try {
  sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: buildWorkspace,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim()
} catch {
  /* Source archives have no Git revision; the actual built code is still hashed. */
}
const manifest = {
  schemaVersion: 2,
  root,
  buildWorkspace,
  sourceRevision,
  name,
  guid,
  appId,
  installDirectory: join(root, 'installed app with spaces'),
  executable: 'NawaValidation.exe',
  version: require(join(buildWorkspace, 'apps/shell/package.json')).version,
  associations,
  build,
}
if (previous) {
  assertUpgradePair(manifest, previous)
  await mkdir(join(root, 'baseline'))
  const stagedInstaller = join(root, 'baseline/previous-installer.exe')
  await copyFile(previousInstaller, stagedInstaller)
  manifest.previous = {
    schemaVersion: previous.schemaVersion,
    name: previous.name,
    guid: previous.guid,
    appId: previous.appId,
    executable: previous.executable,
    version: previous.version,
    sourceRevision: previous.sourceRevision ?? null,
    associations: previous.associations,
    build: previous.build,
    installerSha256: await hashFile(stagedInstaller),
  }
}
await writeFile(join(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
const overrides = {
  appId: manifest.appId,
  productName: name,
  executableName: 'NawaValidation',
  directories: { output: join(root, 'package') },
  fileAssociations: associations,
  publish: null,
  nsis: {
    ...base.nsis,
    guid,
    include: join(root, 'installer.nsh'),
    artifactName: 'Nawa-Validation-Setup-${version}.${ext}',
    shortcutName: name,
    createDesktopShortcut: false,
    createStartMenuShortcut: false,
    runAfterFinish: false,
    allowElevation: false,
  },
}
await writeFile(
  join(root, 'config.cjs'),
  `const base = require(${JSON.stringify(join(buildWorkspace, 'apps/shell/electron-builder.cjs'))})\nmodule.exports = { ...base, ...${JSON.stringify(overrides, null, 2)} }\n`,
)
console.log(root)
