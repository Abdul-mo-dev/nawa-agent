import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handler: vi.fn(),
  app: { isPackaged: false, on: vi.fn(), once: vi.fn(), getPath: vi.fn(), quit: vi.fn() },
}))
vi.mock('electron', () => ({
  app: mocks.app,
  shell: { showItemInFolder: vi.fn() },
  ipcMain: { handle: mocks.handler },
  dialog: { showOpenDialog: vi.fn() },
}))
vi.mock('@nawa/electron-utils/desktop-ai-ipc', () => ({ readDesktopAiSettings: () => ({}) }))

import * as artifacts from '../src/main/chat-artifacts'
import { closeApplicationRunCoordinator } from '../src/main/agents/run-coordinator'
import { registerGeneralAgentIpc } from '../src/main/general-agent/ipc'
import { GeneralAgentResults } from '../src/main/general-agent/output-results'
import { GeneralAgentStore } from '../src/main/general-agent/store'
import { agentOutputReceipt, prepareAgentOutput } from '../src/main/general-agent/output-files'
import { observeAgentOutput } from '../src/main/general-agent/output-checks'
import { createCliRunner, type CliRunner } from '../src/main/mcp/cli-runner'

let directory: string
let stores: Set<GeneralAgentStore>
let closed: Set<GeneralAgentStore>
let stops: (() => unknown)[]
let releases: (() => void)[]
let work: Promise<unknown>[]
const closeStore = GeneralAgentStore.prototype.close
const authorizeArtifact = artifacts.authorizedArtifact

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5199/')
  directory = mkdtempSync(join(tmpdir(), 'nawa-result-lifecycle-'))
  mocks.app.getPath.mockReturnValue(directory)
  stores = new Set()
  closed = new Set()
  stops = []
  releases = []
  work = []
  vi.spyOn(GeneralAgentStore.prototype, 'close').mockImplementation(function () {
    if (closed.has(this)) return
    closed.add(this)
    closeStore.call(this)
  })
})

afterEach(async () => {
  for (const stop of stops) stop()
  for (const release of releases) release()
  await Promise.allSettled(work)
  for (const store of stores) if (!closed.has(store)) store.close()
  closeApplicationRunCoordinator()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  rmSync(directory, { recursive: true, force: true })
})

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  releases.push(resolve)
  return { promise, resolve }
}

async function output(
  store: GeneralAgentStore,
  chatId: string,
  name: string,
  bytes: Buffer | string,
) {
  const cwd = store.summary(chatId).cwd
  const input = { path: join(cwd, name), content: '' }
  const prepared = await prepareAgentOutput(cwd, 'write', input)
  await writeFile(input.path, bytes)
  const toolEntryId = store.append(chatId, 'tool', 'Written', 'write', {
    status: 'completed',
    decision: 'approved',
  })
  const receipt = agentOutputReceipt(cwd, toolEntryId, 'write', input, 'Written', prepared)!
  const observed = await observeAgentOutput(cwd, receipt)
  store.updateTool(toolEntryId, { outputs: [observed] })
  return observed
}

async function documentBytes() {
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>',
  )
  zip.file(
    '_rels/.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>',
  )
  zip.file(
    'word/document.xml',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Example</w:t></w:r></w:p></w:body></w:document>',
  )
  return zip.generateAsync({ type: 'nodebuffer' })
}

function processExists(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false
    throw error
  }
}

async function registeredResults(cli: CliRunner) {
  const create = vi.spyOn(GeneralAgentStore.prototype, 'create')
  const home = Object.assign(new EventEmitter(), {
    mainFrame: { url: 'http://localhost:5199/' },
    isDestroyed: () => false,
    send: vi.fn(),
  })
  const window = { webContents: home, isDestroyed: () => false }
  const results = registerGeneralAgentIpc(() => window as never, undefined, undefined, undefined, {
    cli,
  })
  const handler = mocks.handler.mock.calls[0][1]
  const chat = await handler({ sender: home, senderFrame: home.mainFrame }, 'create')
  const store = create.mock.contexts.at(-1)!
  stores.add(store)
  const beforeQuit = mocks.app.on.mock.calls.find(([name]) => name === 'before-quit')![1]
  const willQuit = mocks.app.once.mock.calls.find(([name]) => name === 'will-quit')![1]
  stops.push(() => beforeQuit({ preventDefault: () => undefined }))
  return { results, store, chatId: chat.id as string, beforeQuit, willQuit }
}

it('cancels and drains a real Office checker and removes its snapshot before will-quit closes the store', async () => {
  const marker = join(directory, 'checker-started.json')
  const entry = join(directory, 'waiting-checker.cjs')
  writeFileSync(
    entry,
    `require('node:fs').writeFileSync(process.env.NAWA_RESULTS_CHILD_MARKER,
      JSON.stringify({ pid: process.pid, cwd: process.cwd() }));
    setInterval(() => {}, 1000);`,
  )
  const cli = createCliRunner({
    executable: process.execPath,
    entry,
    env: { NAWA_RESULTS_CHILD_MARKER: marker },
  })
  const run = vi.spyOn(cli, 'run')
  const { results, store, chatId, beforeQuit, willQuit } = await registeredResults(cli)
  const turnId = store.start(chatId, 'Create a document', '')
  const receipt = await output(store, chatId, 'report.docx', await documentBytes())
  store.finish(chatId, undefined, 'completed')
  const update = vi.spyOn(store, 'updateArtifactReceipt')
  const checking = results.checkResult(chatId, turnId, receipt.id)
  expect(results.checkResult(chatId, turnId, receipt.id)).toBe(checking)
  let checkSettled = false
  const outcome = checking.then(
    () => {
      checkSettled = true
      return undefined
    },
    (error: unknown) => {
      checkSettled = true
      return error
    },
  )
  work.push(outcome)
  let child!: { pid: number; cwd: string }
  await vi.waitFor(
    () => {
      child = JSON.parse(readFileSync(marker, 'utf8'))
      expect(processExists(child.pid)).toBe(true)
    },
    { timeout: 5000 },
  )
  expect(existsSync(join(child.cwd, 'output.docx'))).toBe(true)

  let closure: { childAlive: boolean; snapshotExists: boolean; checkSettled: boolean } | undefined
  vi.spyOn(store, 'close').mockImplementation(() => {
    if (closed.has(store)) return
    closure = {
      childAlive: processExists(child.pid),
      snapshotExists: existsSync(child.cwd),
      checkSettled,
    }
    closed.add(store)
    closeStore.call(store)
  })
  let repeatedWasPrevented: boolean | undefined
  mocks.app.quit.mockImplementation(() => {
    const retry = { preventDefault: vi.fn() }
    beforeQuit(retry)
    repeatedWasPrevented = retry.preventDefault.mock.calls.length > 0
    if (!repeatedWasPrevented) willQuit()
  })
  const event = { preventDefault: vi.fn() }
  beforeQuit(event)
  expect(event.preventDefault).toHaveBeenCalledOnce()
  expect(mocks.app.quit).not.toHaveBeenCalled()
  expect(closed.has(store)).toBe(false)
  expect(run.mock.calls[0][1]?.signal?.aborted).toBe(true)
  expect(() => results.checkResult(chatId, turnId, receipt.id)).toThrow('stopping')
  expect(() => results.listResults(chatId, turnId)).toThrow('stopping')
  await expect(outcome).resolves.toEqual(
    expect.objectContaining({ message: 'Nawa is stopping file checks.' }),
  )
  await vi.waitFor(() => expect(mocks.app.quit).toHaveBeenCalledOnce())
  expect(repeatedWasPrevented).toBe(false)
  expect(closure).toEqual({ childAlive: false, snapshotExists: false, checkSettled: true })
  expect(update).not.toHaveBeenCalled()
  expect(closed.has(store)).toBe(true)
})

it('drains an in-flight result listing without re-reading a closing store', async () => {
  const store = new GeneralAgentStore(directory)
  stores.add(store)
  const chatId = store.create()
  const turnId = store.start(chatId, 'Create a result', '')
  const receipt = await output(store, chatId, 'result.json', '{"answer":42}')
  const results = new GeneralAgentResults(store)
  stops.push(() => results.stopAll())
  const entered = deferred()
  const release = deferred()
  vi.spyOn(artifacts, 'authorizedArtifact').mockImplementation(async (...args) => {
    entered.resolve()
    await release.promise
    return authorizeArtifact(...args)
  })
  const read = vi.spyOn(store, 'artifactReceipts')
  const listing = results.list(chatId, turnId).catch((error: unknown) => error)
  work.push(listing)
  await entered.promise
  expect(read).toHaveBeenCalledOnce()
  let drained = false
  const stopping = results.stopAll()!.then(() => {
    drained = true
  })
  work.push(stopping)
  await Promise.resolve()
  expect(drained).toBe(false)
  await expect(results.list(chatId, turnId)).rejects.toThrow('stopping')
  await expect(results.check(chatId, turnId, receipt.id)).rejects.toThrow('stopping')
  release.resolve()
  await stopping
  store.close()
  await expect(listing).resolves.toEqual(
    expect.objectContaining({ message: 'Nawa is stopping file checks.' }),
  )
  expect(read).toHaveBeenCalledOnce()
  expect(results.stopAll()).toBeUndefined()
})

it('does not persist a late successful checker report after cancellation', async () => {
  const store = new GeneralAgentStore(directory)
  stores.add(store)
  const chatId = store.create()
  const turnId = store.start(chatId, 'Create a document', '')
  const receipt = await output(store, chatId, 'report.docx', await documentBytes())
  const entered = deferred()
  const release = deferred()
  let snapshot = ''
  const cli: CliRunner = {
    async run(_args, options) {
      snapshot = options!.cwd!
      entered.resolve()
      await release.promise
      return {
        ok: true,
        code: 0,
        stdout: '',
        stderr: '',
        json: {
          status: 'ok',
          command: 'docs check',
          summary: 'Checked',
          detail: { counts: { error: 0, warning: 0, info: 0 }, issues: [] },
        },
      }
    },
  }
  const results = new GeneralAgentResults(store, { cli })
  stops.push(() => results.stopAll())
  const update = vi.spyOn(store, 'updateArtifactReceipt')
  const checking = results.check(chatId, turnId, receipt.id).catch((error: unknown) => error)
  work.push(checking)
  await entered.promise
  const stopping = results.stopAll()!
  work.push(stopping)
  expect(existsSync(snapshot)).toBe(true)
  release.resolve()
  await stopping
  await expect(checking).resolves.toEqual(
    expect.objectContaining({ message: 'Nawa is stopping file checks.' }),
  )
  expect(existsSync(snapshot)).toBe(false)
  expect(update).not.toHaveBeenCalled()
  expect(store.artifactReceipts(chatId, turnId)).toEqual([receipt])
})
