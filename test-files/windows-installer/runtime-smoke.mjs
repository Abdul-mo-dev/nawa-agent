// Modified for Nawa: product branding and upgrade compatibility.
/* global window */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { copyFile, lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { _electron as electron } from 'playwright'
import {
  assertOwnedPath,
  assertPreserved,
  assertUpgradePair,
  validateRun,
} from './validation-contract.mjs'

const root = resolve(process.argv[2])
const mode = process.argv[3] ?? 'runtime'
assert(
  [
    'runtime',
    'seed-baseline',
    'verify-baseline',
    'seed-current',
    'verify-upgrade',
    'verify-reinstall',
  ].includes(mode) && process.argv.length <= 4,
  'Invalid runtime validation mode.',
)
const { manifest } = await validateRun(root, { cleanupOnly: true })
const workspace = manifest.buildWorkspace
const executable = join(manifest.installDirectory, manifest.executable)
const preservation = mode !== 'runtime'
const seeding = mode.startsWith('seed-')
const baseline = mode.endsWith('-baseline')
if (baseline || mode === 'verify-upgrade') assertUpgradePair(manifest, manifest.previous)
const expectedBuild = baseline ? manifest.previous : manifest
const profile = join(root, preservation ? 'preservation-profile' : 'runtime-profile')
const fixtures = join(root, 'fixture copies')
await assertOwnedPath(root, profile, { missing: seeding || !preservation })
if (seeding || !preservation)
  await mkdir(profile) // Never seed or overwrite an existing profile.
else assert((await lstat(profile)).isDirectory(), 'Missing owned preservation profile.')
if (seeding || !preservation)
  await writeFile(
    join(profile, 'app-settings.json'),
    JSON.stringify({
      onboardingSeen: true,
      cliLink: { version: expectedBuild.version, status: 'present' },
    }),
    { flag: 'wx' },
  )
const env = {
  ...process.env,
  NAWA_USER_DATA: profile,
  NAWA_AUTH_DIR: join(profile, 'auth'),
  NAWA_NO_SPARE_VIEW: '1',
  NAWA_LANG: 'en',
}
delete env.ELECTRON_RUN_AS_NODE
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const report = {
  testedAt: new Date().toISOString(),
  packaged: false,
  payload: [],
  cases: [],
  cli: [],
  passed: false,
}

async function closeApplication() {
  if (!app) return
  const closing = app
  const child = closing.process()
  let forced = false
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      forced = true
      child.kill('SIGKILL')
    }
  }, 20_000)
  try {
    await closing.close()
  } finally {
    clearTimeout(timer)
    app = undefined
  }
  assert(!forced, 'Application did not close within the preservation timeout.')
}

async function readPreservation(page, ids) {
  return page.evaluate(async ({ conversation, drafts }) => {
    const history = window.nawaHistory
    const record = await history.get(conversation)
    const readDraft = async (id) => {
      const { text, revision, consumedRevision, agent } = await history.getDraft(id)
      return { id, text, revision, consumedRevision, ...(agent ? { agent } : {}) }
    }
    const snapshots = []
    for (const id of drafts) {
      const chat = await window.nawaGeneralAgent.get(id)
      snapshots.push({ id, title: chat.title, cwd: chat.cwd, draft: await readDraft(id) })
    }
    return {
      schemaVersion: 1,
      conversations: [
        {
          id: record.id,
          folder: record.folder,
          folderName: record.folderName,
          title: record.title,
          modelId: record.modelId,
          messages: record.messages,
          draft: await readDraft(record.id),
        },
      ],
      drafts: snapshots,
    }
  }, ids)
}

async function preserveHistory(asar) {
  await assertOwnedPath(
    manifest.installDirectory,
    join(manifest.installDirectory, 'resources/app.asar'),
  )
  for (const file of expectedBuild.build.files) {
    const bytes =
      file.kind === 'asar'
        ? asar.extractFile(join(manifest.installDirectory, 'resources/app.asar'), file.path)
        : await readFile(
            await assertOwnedPath(
              manifest.installDirectory,
              join(manifest.installDirectory, 'resources', file.path),
            ),
          )
    assert.equal(bytes.byteLength, file.bytes, `Wrong installed build size: ${file.path}`)
    assert.equal(hash(bytes), file.sha256, `Wrong installed build: ${file.path}`)
  }
  app = await electron.launch({ executablePath: executable, args: [], env, timeout: 60_000 })
  const runtime = await app.evaluate(({ app }) => ({
    packaged: app.isPackaged,
    version: app.getVersion(),
    executable: app.getPath('exe'),
    userData: app.getPath('userData'),
  }))
  assert(runtime.packaged, 'Preservation checks require the installed application.')
  assert.equal(runtime.version, expectedBuild.version, 'Wrong installed application version.')
  assert.equal(
    resolve(runtime.executable).toLowerCase(),
    resolve(executable).toLowerCase(),
    'Wrong application executable.',
  )
  assert.equal(
    resolve(runtime.userData).toLowerCase(),
    profile.toLowerCase(),
    'Application did not use the isolated validation profile.',
  )
  const home = await app.firstWindow()
  await home.waitForFunction(
    () => !!window.nawaHistory?.getDraft && !!window.nawaGeneralAgent?.create,
    undefined,
    { timeout: 30_000 },
  )
  const evidenceFile = join(root, 'preservation-seed.json')
  let evidence
  if (seeding) {
    const fixtureDirectory = join(profile, 'selected resources')
    await mkdir(fixtureDirectory)
    const fixtureFile = join(fixtureDirectory, 'reference.md')
    const sentinel = `NAWA_PRESERVATION_${randomUUID()}`
    await writeFile(fixtureFile, sentinel + '\n', { flag: 'wx' })
    const ids = await home.evaluate(
      async ({ sentinel, fixtureDirectory, fixtureFile }) => {
        const history = window.nawaHistory
        await history.initialize()
        const conversation = await history.create({
          folder: null,
          folderName: 'Installer preservation',
          modelId: 'local',
        })
        const now = Date.now()
        await history.save({
          id: conversation.id,
          revision: conversation.revision,
          draft: `${sentinel} workspace draft`,
          modelId: 'local',
          baselineId: null,
          lastChatAt: now,
          messages: [
            {
              id: `${sentinel}-user`,
              role: 'user',
              text: `${sentinel} question`,
              createdAt: now,
              request: { id: sentinel, phase: 'user', outcome: 'completed' },
            },
            {
              id: `${sentinel}-answer`,
              role: 'assistant',
              text: `${sentinel} completed answer`,
              createdAt: now + 1,
              request: { id: sentinel, phase: 'final', outcome: 'completed' },
            },
          ],
        })
        await history.rename(conversation.id, 'Installer preservation sentinel')
        const drafts = []
        for (let index = 0; index < 4; index++) {
          const chat = await window.nawaGeneralAgent.create()
          await window.nawaGeneralAgent.rename(chat.id, `Preserved draft ${index + 1}`)
          const current = await history.getDraft(chat.id)
          const agent = {
            version: 1,
            modelId: 'local',
            options: {
              reasoning: 'high',
              projectInstructions: false,
              approvalMode: 'ask',
              skillIds: index === 1 ? ['validation-skill'] : [],
            },
            ...(index === 2
              ? {
                  resources: {
                    opened: null,
                    files: [fixtureFile],
                    directories: [fixtureDirectory],
                  },
                }
              : {}),
          }
          await history.saveDraft({
            id: chat.id,
            revision: current.revision,
            text: index === 0 ? `${sentinel} unsent text\nSecond line` : '',
            agent,
          })
          drafts.push(chat.id)
        }
        return { conversation: conversation.id, drafts }
      },
      { sentinel, fixtureDirectory, fixtureFile },
    )
    const snapshot = await readPreservation(home, ids)
    assert.equal(snapshot.conversations[0].messages.length, 2)
    assert.equal(snapshot.conversations[0].messages[1].text, `${sentinel} completed answer`)
    assert.equal(snapshot.conversations[0].messages[1].request.outcome, 'completed')
    assert.equal(snapshot.conversations[0].draft.text, `${sentinel} workspace draft`)
    assert.equal(snapshot.drafts[0].draft.text, `${sentinel} unsent text\nSecond line`)
    assert.deepEqual(snapshot.drafts[1].draft.agent.options.skillIds, ['validation-skill'])
    assert.deepEqual(snapshot.drafts[2].draft.agent.resources, {
      opened: null,
      files: [fixtureFile],
      directories: [fixtureDirectory],
    })
    assert.equal(snapshot.drafts[3].draft.agent.options.reasoning, 'high')
    for (const { draft } of snapshot.drafts) {
      assert.equal(draft.agent.version, 1)
      assert.equal(draft.agent.modelId, 'local')
      assert.equal(draft.agent.options.reasoning, 'high')
      assert.equal(draft.agent.options.projectInstructions, false)
      assert.equal(draft.agent.options.approvalMode, 'ask')
    }
    evidence = {
      schemaVersion: 1,
      appId: manifest.appId,
      sourceFingerprint: expectedBuild.build.fingerprint,
      ids,
      snapshot,
      fixtureFile,
      fixtureSha256: hash(await readFile(fixtureFile)),
    }
    await writeFile(evidenceFile, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' })
  } else {
    await assertOwnedPath(root, evidenceFile)
    assert((await lstat(evidenceFile)).size <= 512 * 1024, 'Preservation evidence is too large.')
    evidence = JSON.parse(await readFile(evidenceFile, 'utf8'))
    assert.equal(evidence.schemaVersion, 1)
    assert.equal(
      evidence.appId,
      manifest.appId,
      'Preservation evidence belongs to another validation identity.',
    )
    assert.equal(
      evidence.sourceFingerprint,
      (manifest.previous ?? manifest).build.fingerprint,
      'Preservation evidence belongs to another baseline build.',
    )
    await assertOwnedPath(profile, evidence.fixtureFile)
    assert.equal(
      hash(await readFile(evidence.fixtureFile)),
      evidence.fixtureSha256,
      'Attached resource contents changed.',
    )
    assertPreserved(evidence.snapshot, await readPreservation(home, evidence.ids))
  }
  await closeApplication()
  Object.assign(report, {
    mode,
    packaged: true,
    version: runtime.version,
    sourceRevision: expectedBuild.sourceRevision,
    buildFingerprint: expectedBuild.build.fingerprint,
    checkedBuildFiles: expectedBuild.build.files.length,
    conversations: evidence.snapshot.conversations.length,
    drafts: evidence.snapshot.drafts.length,
    preserved: !seeding,
    passed: true,
  })
}

async function control(request) {
  const endpoint = JSON.parse(await readFile(join(profile, 'control.json'), 'utf8'))
  return new Promise((resolveReply, reject) => {
    const socket = createConnection(endpoint.endpoint)
    socket.setEncoding('utf8')
    socket.setTimeout(130_000, () => socket.destroy(new Error('Control request timed out')))
    socket.on('error', reject)
    let data = ''
    socket.on('data', (chunk) => {
      data += chunk
      if (!data.includes('\n')) return
      socket.end()
      try {
        resolveReply(JSON.parse(data.slice(0, data.indexOf('\n'))))
      } catch (error) {
        reject(error)
      }
    })
    socket.on('connect', () =>
      socket.write(JSON.stringify({ token: endpoint.token, request }) + '\n'),
    )
  })
}

let app
try {
  const require = createRequire(import.meta.url)
  const asar = require('@electron/asar')
  if (preservation) {
    await preserveHistory(asar)
  } else {
    await mkdir(fixtures, { recursive: true })
    const main = asar.extractFile(
      join(manifest.installDirectory, 'resources/app.asar'),
      join('out', 'main', 'index.js'),
    )
    assert(
      !asar
        .listPackage(join(manifest.installDirectory, 'resources/app.asar'))
        .some((file) => /(?:^|[/\\])node_modules[/\\](?:sharp|@img)(?:[/\\]|$)/u.test(file)),
      'Forbidden Sharp/libvips runtime in app.asar',
    )
    const { readdir } = await import('node:fs/promises')
    async function verifyPermissiveImagePayload(directory) {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        assert(!['sharp', '@img'].includes(entry.name), `Forbidden image package: ${entry.name}`)
        await verifyPermissiveImagePayload(join(directory, entry.name))
      }
    }
    await verifyPermissiveImagePayload(join(manifest.installDirectory, 'resources'))
    report.payload.push('No Sharp/libvips package in app.asar or external resources')
    assert.equal(
      hash(main),
      hash(await readFile(join(workspace, 'apps/shell/out/main/index.js'))),
      'Packaged Shell main is stale',
    )
    report.payload.push('Shell main SHA-256 matches current build')
    const { readdir: rendererFiles } = await import('node:fs/promises')
    for (const part of [
      'index.html',
      ...(await rendererFiles(join(workspace, 'apps/shell/out/renderer/assets')))
        .filter((file) => /\.(?:js|css)$/u.test(file))
        .map((file) => `assets/${file}`),
    ]) {
      assert.equal(
        hash(
          asar.extractFile(
            join(manifest.installDirectory, 'resources/app.asar'),
            join('out', 'renderer', part),
          ),
        ),
        hash(await readFile(join(workspace, 'apps/shell/out/renderer', part))),
        `Stale shell renderer: ${part}`,
      )
    }
    report.payload.push('Shell renderer HTML, JavaScript and CSS match current build')
    for (const module of ['docs', 'sheets', 'slides', 'pdf', 'markdown', 'html']) {
      for (const part of ['preload/index.js', 'renderer/index.html']) {
        const source = await readFile(join(workspace, 'apps', module, 'out', part))
        const installed = await readFile(
          join(manifest.installDirectory, 'resources/modules', module, part),
        )
        assert.equal(hash(installed), hash(source), `Stale or missing ${module}/${part}`)
      }
      report.payload.push(`${module} preload and renderer match current build`)
    }
    for (const [source, target] of [
      ['apps/sheets/native/xlsx-engine/target/release/xlsx-sidecar.exe', 'native/xlsx-sidecar.exe'],
      ['packages/cli/dist/nawa.cjs', 'cli/nawa.cjs'],
      ['node_modules/@embedpdf/pdfium/dist/pdfium.wasm', 'wasm/pdfium.wasm'],
    ]) {
      assert.equal(
        hash(await readFile(join(workspace, source))),
        hash(await readFile(join(manifest.installDirectory, 'resources', target))),
      )
      report.payload.push(`${target} SHA-256 matches source`)
    }
    app = await electron.launch({ executablePath: executable, args: [], env, timeout: 60_000 })
    let stderr = ''
    app.process().stderr?.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-16_000)
    })
    app.on('window', (page) =>
      page.on('pageerror', (error) => console.error('Renderer error:', error.message)),
    )
    const runtime = await app.evaluate(({ app }) => ({
      packaged: app.isPackaged,
      version: app.getVersion(),
    }))
    assert(runtime.packaged)
    assert.equal(runtime.version, manifest.version)
    report.packaged = true
    const home = await app.firstWindow()
    await home.waitForFunction(() => !!window.aiOffice?.openPath, undefined, { timeout: 30_000 })
    const samples = [
      ['macro-office-chat/sample.docm', 'block'],
      ['macro-office-chat/sample.pptm', 'slide'],
      ['xlsm-chat/sample.xlsm', 'range'],
      ['xltm-chat/sample.xltm', 'range'],
      ['legacy-office/document-sample.doc', 'block'],
      ['legacy-office/presentation-sample.ppt', 'slide'],
      ['opendocument/document-sample.odt', 'block'],
      ['opendocument/presentation-sample.odp', 'slide'],
      ['spreadsheet-chat/formulas.ods', 'range'],
      ['spreadsheet-chat/sheets.xlsb', 'range'],
      ['spreadsheet-chat/table.tsv', 'range'],
    ]
    for (const [sample, kind] of samples) {
      const source = join(workspace, 'test-files', sample)
      const path = join(fixtures, sample.replaceAll('/', '-'))
      await copyFile(source, path)
      const before = hash(await readFile(path))
      const target =
        kind === 'block'
          ? { kind, block: 0 }
          : kind === 'slide'
            ? { kind, slide: 0 }
            : { kind, range: 'A1:C3' }
      const started = performance.now()
      const opened = await control({ cmd: 'open', path, target })
      if (!opened.ok) {
        console.error('Failed sample:', sample, 'Electron stderr:', stderr)
        for (const page of app.windows())
          console.error(
            'Editor state:',
            page.url(),
            (
              await page
                .locator('body')
                .innerText({ timeout: 2000 })
                .catch(() => 'unavailable')
            ).slice(0, 4000),
          )
      }
      assert(opened.ok, JSON.stringify(opened.error))
      const selected = await control({ cmd: 'selection', path })
      assert(selected.ok, JSON.stringify(selected.error))
      assert.equal(hash(await readFile(path)), before)
      report.cases.push({
        sample,
        readyMs: Math.round(performance.now() - started),
        opened: opened.result,
        selected: selected.result,
        originalUnchanged: true,
        passed: true,
      })
      console.log(`PASS installed runtime: ${sample}`)
    }
    await closeApplication()
    for (const args of [
      ['--version'],
      [
        'docs',
        'read',
        join(workspace, 'test-files/legacy-office/source/document-sample.docx'),
        '--json',
      ],
      [
        'sheet',
        'read',
        join(workspace, 'test-files/xlsm-chat/sample.xlsm'),
        '--range',
        'A1:C3',
        '--json',
      ],
    ]) {
      const { stdout } = await promisify(execFile)(
        executable,
        [join(manifest.installDirectory, 'resources/cli/nawa.cjs'), ...args],
        {
          env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
          windowsHide: true,
          timeout: 60_000,
          maxBuffer: 2 * 1024 * 1024,
        },
      )
      if (args[0] === '--version') assert(stdout.includes(manifest.version))
      else assert.equal(JSON.parse(stdout).status, 'ok', stdout)
      report.cli.push({ command: args.slice(0, 2).join(' '), passed: true })
    }
    report.passed = true
  }
} catch (error) {
  report.error = error.stack || String(error)
  process.exitCode = 1
} finally {
  if (app) await closeApplication().catch(() => {})
  await writeFile(
    join(root, preservation ? `${mode}-report.json` : 'runtime-report.json'),
    JSON.stringify(report, null, 2) + '\n',
  )
  if (report.error) console.error(report.error)
}
