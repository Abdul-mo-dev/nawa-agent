import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { link, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GeneralAgentStore } from '../src/main/general-agent/store'
import { GeneralAgentService } from '../src/main/general-agent/service'
import { GeneralAgentResults } from '../src/main/general-agent/output-results'
import { agentOutputReceipt, prepareAgentOutput } from '../src/main/general-agent/output-files'
import {
  MAX_OUTPUT_BYTES,
  observeAgentOutput,
  readArtifactSnapshot,
} from '../src/main/general-agent/output-checks'
import { createGeneralAgentHostTools } from '../src/main/general-agent/host-tools'
import { defaultAiSettings } from '@nawa/ai-provider'
import type { PiTurn } from '../src/main/general-agent/pi'
import type { CliRunner } from '../src/main/mcp/cli-runner'

let directory: string, store: GeneralAgentStore
let chatId: string, turnId: string, cwd: string
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const model = { id: 'test', api: 'openai-completions' as const, baseUrl: 'http://127.0.0.1:1/v1' }

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'nawa-result-test-'))
  store = new GeneralAgentStore(directory)
  chatId = store.create()
  cwd = store.summary(chatId).cwd
  turnId = store.start(chatId, 'Produce useful results', '')
})
afterEach(() => {
  vi.restoreAllMocks()
  store.close()
  rmSync(directory, { recursive: true, force: true })
})

async function output(name: string, bytes: string | Buffer = 'hello', tool = 'write') {
  const path = join(cwd, name)
  const input = { path, content: bytes }
  const prepared = await prepareAgentOutput(cwd, tool, input)
  await writeFile(path, bytes)
  const toolEntryId = store.append(chatId, 'tool', 'OK', tool, {
    status: 'completed',
    decision: 'approved',
  })
  const receipt = agentOutputReceipt(cwd, toolEntryId, tool, input, 'OK', prepared)!
  const observed = await observeAgentOutput(cwd, receipt)
  store.updateTool(toolEntryId, { outputs: [observed] })
  return observed
}

function autoApprovedAgent(program: (turn: PiTurn) => Promise<void>, denied = new Set<string>()) {
  const agent: GeneralAgentService = new GeneralAgentService(
    store,
    program,
    () => model,
    (id) => {
      queueMicrotask(() => {
        for (const approval of agent.get(id).approvals)
          agent.decide(id, approval.id, !denied.has(approval.tool))
      })
    },
  )
  return agent
}

async function writeThroughTurn(turn: PiTurn, callId: string, path: string, bytes: string) {
  const input = { path, content: bytes }
  const allowed = await turn.approve({ id: callId, name: 'write', input })
  if (allowed) await writeFile(path, bytes)
  turn.onTool({
    id: callId,
    name: 'write',
    phase: 'end',
    text: allowed ? 'Written' : 'Denied',
    isError: !allowed,
  })
}

it('discovers linkless outputs and keeps them across a completed task and restart', async () => {
  store.finish(chatId, undefined, 'completed')
  const agent = autoApprovedAgent(async (turn) => {
    await writeThroughTurn(turn, 'one', join(cwd, 'one.txt'), 'first')
    await writeThroughTurn(turn, 'two', join(cwd, 'two.json'), '{"answer":42}')
    turn.onText('Finished.')
  })
  agent.send(chatId, 'Create two files', '')
  await vi.waitFor(() => expect(agent.get(chatId).running).toBe(false))
  const user = store
    .history(chatId)
    .entries.filter((entry) => entry.role === 'user')
    .at(-1)!
  store.close()
  store = new GeneralAgentStore(directory)
  const results = await new GeneralAgentResults(store).list(chatId, user.id)
  expect(results.map((result) => result.name)).toEqual(['one.txt', 'two.json'])
  expect(results[0]).toMatchObject({
    operation: 'created',
    availability: 'available',
    fingerprint: hash('first'),
  })
  expect(results[1].checks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'readable', status: 'passed' }),
      expect.objectContaining({
        kind: 'json',
        status: 'passed',
        fingerprint: hash('{"answer":42}'),
      }),
    ]),
  )
  expect(
    store.history(chatId).entries.find((entry) => entry.id === user.id)?.activity?.outcome
      ?.verification,
  ).toBe('unverified')
})

it('deduplicates writes to one path and replaces the previous version’s check evidence', async () => {
  await output('same.json', '{"version":1}')
  const second = await output('same.json', '{"version":2}')
  const results = await new GeneralAgentResults(store).list(chatId, turnId)
  expect(results).toHaveLength(1)
  expect(results[0]).toMatchObject({
    id: second.id,
    operation: 'created',
    fingerprint: hash('{"version":2}'),
  })
  expect(results[0].checks.find((check) => check.kind === 'json')?.status).toBe('not-checked')
})

it('keeps completed outputs when the task is stopped after writing', async () => {
  store.finish(chatId, undefined, 'completed')
  const file = join(cwd, 'kept.txt')
  const agent = autoApprovedAgent(async (turn) => {
    await writeThroughTurn(turn, 'write', file, 'keep me')
    await new Promise<void>((resolve) =>
      turn.signal.addEventListener('abort', () => resolve(), { once: true }),
    )
  })
  agent.send(chatId, 'Create and continue', '')
  await vi.waitFor(() => expect(existsSync(file)).toBe(true))
  agent.stop(chatId)
  await vi.waitFor(() => expect(agent.get(chatId).running).toBe(false))
  const user = store
    .history(chatId)
    .entries.filter((entry) => entry.role === 'user')
    .at(-1)!
  expect(user.activity?.status).toBe('cancelled')
  expect(await new GeneralAgentResults(store).list(chatId, user.id)).toEqual([
    expect.objectContaining({ name: 'kept.txt', fingerprint: hash('keep me') }),
  ])
})

it('retries saving output observations without replaying a completed write', async () => {
  store.finish(chatId, undefined, 'completed')
  let writable = false
  const original = store.updateTool.bind(store)
  vi.spyOn(store, 'updateTool').mockImplementation((id, update, details) => {
    if (update.outputs && !writable) throw new Error('Disk full')
    original(id, update, details)
  })
  const program = vi.fn(async (turn: PiTurn) => {
    await writeThroughTurn(turn, 'write', join(cwd, 'saved.txt'), 'only once')
  })
  const agent = autoApprovedAgent(program)
  agent.send(chatId, 'Save output', '')
  await vi.waitFor(() => expect(agent.get(chatId).saveError).toContain('Disk full'))
  writable = true
  await agent.retrySave(chatId)
  expect(program).toHaveBeenCalledTimes(1)
  const user = store
    .history(chatId)
    .entries.filter((entry) => entry.role === 'user')
    .at(-1)!
  expect(await new GeneralAgentResults(store).list(chatId, user.id)).toEqual([
    expect.objectContaining({ name: 'saved.txt', fingerprint: hash('only once') }),
  ])
})

it('does not manufacture outputs from declined writes, failed writes, reads, or arbitrary command text', async () => {
  store.finish(chatId, undefined, 'completed')
  const agent = autoApprovedAgent(
    async (turn) => {
      await writeThroughTurn(turn, 'declined', join(cwd, 'declined.txt'), 'no')
      for (const name of ['read', 'bash']) {
        await turn.approve({
          id: name,
          name,
          input: { path: join(cwd, 'claim.txt'), command: 'echo claim.txt' },
        })
        turn.onTool({
          id: name,
          name,
          phase: 'end',
          text: JSON.stringify({ path: join(cwd, 'claim.txt') }),
        })
      }
      turn.onTool({ id: 'failed', name: 'write', phase: 'end', text: 'claim.txt', isError: true })
    },
    new Set(['write']),
  )
  agent.send(chatId, 'Check claims', '')
  await vi.waitFor(() => expect(agent.get(chatId).running).toBe(false))
  const user = store
    .history(chatId)
    .entries.filter((entry) => entry.role === 'user')
    .at(-1)!
  expect(await new GeneralAgentResults(store).list(chatId, user.id)).toEqual([])
  expect(existsSync(join(cwd, 'declined.txt'))).toBe(false)
})

it('records native Office output paths only from their known successful response contract', async () => {
  const input = { path: join(cwd, 'created'), overwrite: false }
  const prepared = await prepareAgentOutput(cwd, 'create_docx', input)
  const receipt = agentOutputReceipt(
    cwd,
    'tool',
    'create_docx',
    input,
    JSON.stringify({ path: join(cwd, 'created.docx') }),
    prepared,
  )
  expect(receipt).toMatchObject({ name: 'created.docx', operation: 'created' })
  expect(
    agentOutputReceipt(
      cwd,
      'tool',
      'mcp_call_tool',
      input,
      JSON.stringify({ path: join(cwd, 'fake.docx') }),
    ),
  ).toBeUndefined()
  expect(
    agentOutputReceipt(
      cwd,
      'tool',
      'create_docx',
      input,
      JSON.stringify({ path: join(directory, 'outside.docx') }),
    ),
  ).toBeUndefined()
  expect(
    agentOutputReceipt(cwd, 'tool', 'create_docx', input, 'File created: created.docx'),
  ).toBeUndefined()
  expect(await prepareAgentOutput(cwd, 'write', { path: '../outside.txt' })).toBeUndefined()
})

it('exposes explicit script-output registration without claiming the file was created', async () => {
  await writeFile(join(cwd, 'script.json'), '{"ok":true}')
  const host = createGeneralAgentHostTools(directory, cwd, defaultAiSettings)
  try {
    const signal = new AbortController().signal
    expect(host.definitions.some((tool) => tool.name === 'record_output')).toBe(true)
    const result = await host.execute(
      { id: 'register', name: 'record_output', input: { path: 'script.json' } },
      signal,
    )
    expect(JSON.parse(typeof result === 'string' ? result : result.text)).toMatchObject({
      recorded: true,
      path: join(cwd, 'script.json'),
    })
    expect(await prepareAgentOutput(cwd, 'record_output', { path: 'script.json' })).toMatchObject({
      operation: 'recorded',
    })
    await expect(
      host.execute({ id: 'bad', name: 'record_output', input: { path: '../outside.txt' } }, signal),
    ).rejects.toThrow()
    await expect(
      host.execute(
        { id: 'missing', name: 'record_output', input: { path: 'missing.txt' } },
        signal,
      ),
    ).rejects.toThrow()
  } finally {
    await host.close()
  }
})

it('ties JSON checks to exact bytes, invalidates edits and records a fresh check explicitly', async () => {
  const receipt = await output('data.json', '{"ok":true}')
  const results = new GeneralAgentResults(store)
  const checked = await results.check(chatId, turnId, receipt.id)
  expect(checked.checks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'json', status: 'passed', fingerprint: hash('{"ok":true}') }),
    ]),
  )
  await writeFile(receipt.reference, '{"ok":oops}')
  const [stale] = await results.list(chatId, turnId)
  expect(stale.availability).toBe('changed')
  expect(stale.checks.find((check) => check.kind === 'json')?.fingerprint).toBe(hash('{"ok":true}'))
  const failed = await results.check(chatId, turnId, receipt.id)
  expect(failed.availability).toBe('available')
  expect(failed.checks.find((check) => check.kind === 'json')).toMatchObject({
    status: 'failed',
    fingerprint: hash('{"ok":oops}'),
  })
  expect(readFileSync(receipt.reference, 'utf8')).toBe('{"ok":oops}')
})

it('marks deleted files missing and blocks linked, special and out-of-scope outputs', async () => {
  const receipt = await output('safe.txt')
  const results = new GeneralAgentResults(store)
  await rm(receipt.reference)
  expect((await results.list(chatId, turnId))[0].availability).toBe('missing')
  expect((await results.check(chatId, turnId, receipt.id)).checks[0].status).toBe('failed')
  const outside = join(directory, 'private.txt')
  await writeFile(outside, 'private')
  await link(outside, receipt.reference)
  expect((await results.list(chatId, turnId))[0].availability).toBe('unavailable')
  await expect(readArtifactSnapshot(cwd, receipt.reference)).rejects.toThrow(/Linked|regular/)
  await rm(receipt.reference)
  if (process.platform !== 'win32') {
    await symlink(outside, receipt.reference)
    expect((await results.list(chatId, turnId))[0].availability).toBe('unavailable')
  }
  await expect(readArtifactSnapshot(cwd, outside)).rejects.toThrow(/scope/)
})

it('keeps task boundaries, rejects stale receipt IDs and does not resurrect purged results', async () => {
  const old = await output('same.txt', 'old')
  const newer = await output('same.txt', 'new')
  const results = new GeneralAgentResults(store)
  await expect(results.check(chatId, turnId, old.id)).rejects.toThrow(/no longer/)
  store.finish(chatId, undefined, 'completed')
  const priorTurn = turnId
  turnId = store.start(chatId, 'Another turn', '')
  expect(await results.list(chatId, turnId)).toEqual([])
  await expect(results.check(chatId, turnId, newer.id)).rejects.toThrow(/no longer/)
  expect(await results.list(chatId, priorTurn)).toHaveLength(1)
  store.finish(chatId, undefined, 'completed')
  store.delete(chatId)
  store.purge(chatId)
  await expect(results.list(chatId, priorTurn)).rejects.toThrow(/not found/)
})

it('does not fingerprint oversized files or treat an unread output as checked', async () => {
  const receipt = await output('large.txt')
  await truncate(receipt.reference, MAX_OUTPUT_BYTES + 1)
  const results = new GeneralAgentResults(store)
  const checked = await results.check(chatId, turnId, receipt.id)
  expect(checked.canOpen).toBe(false)
  expect(checked.checks[0]).toMatchObject({ kind: 'readable', status: 'not-checked' })
  expect(checked.checks[0].details?.[0]).toContain('64 MiB')
})

async function workbookBytes() {
  const zip = new JSZip()
  const relationships = 'http://schemas.openxmlformats.org/package/2006/relationships'
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  zip.file(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '</Types>',
  )
  zip.file(
    '_rels/.rels',
    `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  )
  zip.file(
    'xl/workbook.xml',
    `<workbook xmlns="${spreadsheet}" xmlns:r="${office}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  )
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  )
  zip.file('xl/worksheets/sheet1.xml', `<worksheet xmlns="${spreadsheet}"><sheetData/></worksheet>`)
  return zip.generateAsync({ type: 'nodebuffer' })
}

async function officeOutput() {
  const receipt = await output('book.xlsx')
  await writeFile(receipt.reference, await workbookBytes())
  return receipt
}

function officeOk(issues: object[] = [], counts = { error: 0, warning: 0, info: 0 }) {
  return {
    ok: true,
    code: 0,
    stdout: '',
    stderr: '',
    json: {
      status: 'ok' as const,
      command: 'sheet check',
      summary: 'Checked',
      detail: { issues, counts, checks: ['formula_error'] },
    },
  }
}

it('reuses Office checks on a private immutable snapshot and marks concurrent source edits stale', async () => {
  const receipt = await officeOutput()
  const original = await readFile(receipt.reference)
  let copiedPath = ''
  const cli: CliRunner = {
    run: vi.fn(async (args, options) => {
      expect(args.slice(0, 2)).toEqual(['sheet', 'check'])
      copiedPath = args[2]
      expect(copiedPath).not.toBe(receipt.reference)
      expect(await readFile(copiedPath)).toEqual(original)
      expect(options).toMatchObject({ timeoutMs: 45_000, maxOutputBytes: 256 * 1024 })
      await writeFile(receipt.reference, 'changed while checking')
      return officeOk()
    }),
  }
  const result = await new GeneralAgentResults(store, { cli }).check(chatId, turnId, receipt.id)
  expect(result.availability).toBe('changed')
  expect(result.checks.find((check) => check.kind === 'xlsx')).toMatchObject({
    status: 'passed',
    fingerprint: hash(original),
  })
  expect(existsSync(copiedPath)).toBe(false)
})

it('retains Office diagnostics and treats warnings, malformed reports and malformed packages honestly', async () => {
  const receipt = await officeOutput()
  const run = vi.fn(async () =>
    officeOk([{ level: 'warning', path: 'Data!A1', message: 'Placeholder left' }], {
      error: 0,
      warning: 1,
      info: 0,
    }),
  )
  const results = new GeneralAgentResults(store, { cli: { run } })
  const failed = await results.check(chatId, turnId, receipt.id)
  expect(failed.checks.find((check) => check.kind === 'xlsx')).toMatchObject({
    status: 'failed',
    details: ['warning: Data!A1: Placeholder left'],
  })
  run.mockResolvedValueOnce({
    ...officeOk(),
    json: { status: 'ok', command: 'sheet check', summary: 'Incomplete', detail: {} },
  } as ReturnType<typeof officeOk>)
  expect(
    (await results.check(chatId, turnId, receipt.id)).checks.find((check) => check.kind === 'xlsx')
      ?.status,
  ).toBe('not-checked')
  const empty = await new JSZip().generateAsync({ type: 'nodebuffer' })
  await writeFile(receipt.reference, empty)
  expect(
    (await results.check(chatId, turnId, receipt.id)).checks.find((check) => check.kind === 'xlsx')
      ?.status,
  ).toBe('failed')
  expect(run).toHaveBeenCalledTimes(2)
})

it('coalesces checks for the same output and caps simultaneous Office work', async () => {
  const one = await officeOutput()
  const two = await output('two.xlsx')
  const three = await output('three.xlsx')
  await writeFile(two.reference, await workbookBytes())
  await writeFile(three.reference, await workbookBytes())
  const completions: Array<() => void> = []
  const run = vi.fn(
    () =>
      new Promise<ReturnType<typeof officeOk>>((resolve) =>
        completions.push(() => resolve(officeOk())),
      ),
  )
  const results = new GeneralAgentResults(store, { cli: { run } })
  const first = results.check(chatId, turnId, one.id)
  expect(results.check(chatId, turnId, one.id)).toBe(first)
  const second = results.check(chatId, turnId, two.id)
  await expect(results.check(chatId, turnId, three.id)).rejects.toThrow(/Two file checks/)
  await vi.waitFor(() => expect(completions).toHaveLength(2))
  completions.forEach((complete) => complete())
  await Promise.all([first, second])
  expect(run).toHaveBeenCalledTimes(2)
})

it('rejects malformed PowerPoint packages and invalid UTF-8 JSON', async () => {
  const slides = await output('slides.pptx', 'not a presentation')
  const json = await output('invalid.json')
  await writeFile(json.reference, Buffer.from([0x22, 0xff, 0x22]))
  const results = new GeneralAgentResults(store)
  expect(
    (await results.check(chatId, turnId, slides.id)).checks.find((check) => check.kind === 'pptx')
      ?.status,
  ).toBe('failed')
  expect(
    (await results.check(chatId, turnId, json.id)).checks.find((check) => check.kind === 'json')
      ?.status,
  ).toBe('failed')
})

it('automatically checks invalid output and lets the model check a corrected version before completion', async () => {
  store.finish(chatId, undefined, 'completed')
  const path = join(cwd, 'report.json')
  const host = createGeneralAgentHostTools(directory, cwd, defaultAiSettings)
  try {
    const agent = autoApprovedAgent(async (turn) => {
      await writeThroughTurn(turn, 'first', path, '{invalid')
      const bad = JSON.parse(
        String(
          await host.execute({ id: 'check', name: 'check_output', input: { path } }, turn.signal),
        ),
      )
      expect(bad.checks).toContainEqual(expect.objectContaining({ kind: 'json', status: 'failed' }))
      await writeThroughTurn(turn, 'second', path, '{"fixed":true}')
      const good = JSON.parse(
        String(
          await host.execute({ id: 'verify', name: 'check_output', input: { path } }, turn.signal),
        ),
      )
      expect(good.checks).toContainEqual(
        expect.objectContaining({ kind: 'json', status: 'passed' }),
      )
      await expect(
        host.execute(
          { id: 'outside', name: 'check_output', input: { path: join(directory, 'outside.json') } },
          turn.signal,
        ),
      ).rejects.toThrow()
      turn.onText('Checked the corrected output.')
    })
    agent.send(chatId, 'Create valid JSON', '')
    await vi.waitFor(() => expect(agent.get(chatId).running).toBe(false))
    const user = store
      .history(chatId)
      .entries.filter((entry) => entry.role === 'user')
      .at(-1)!
    expect(user.activity?.status).toBe('completed')
    const [result] = await new GeneralAgentResults(store).list(chatId, user.id)
    expect(result?.checks).toContainEqual(
      expect.objectContaining({
        kind: 'json',
        status: 'passed',
        fingerprint: hash('{"fixed":true}'),
      }),
    )
  } finally {
    await host.close()
  }
})

it('keeps a newer explicit Office check when a background original-version check finishes later', async () => {
  const receipt = await output('current.xlsx', await workbookBytes())
  let release!: () => void
  const waiting = new Promise<void>((resolve) => (release = resolve))
  let entered!: () => void
  const started = new Promise<void>((resolve) => (entered = resolve))
  const background = new GeneralAgentResults(store, {
    cli: {
      run: async () => {
        entered()
        await waiting
        return officeOk()
      },
    },
  })
  const explicit = new GeneralAgentResults(store, {
    cli: {
      run: async () =>
        officeOk([{ level: 'warning', path: 'Data!A1', message: 'Placeholder left' }], {
          error: 0,
          warning: 1,
          info: 0,
        }),
    },
  })
  const checking = background.check(chatId, turnId, receipt.id, true)
  await started
  const checked = await explicit.check(chatId, turnId, receipt.id)
  expect(checked.checks.find((check) => check.kind === 'xlsx')).toMatchObject({
    status: 'failed',
    details: ['warning: Data!A1: Placeholder left'],
  })
  release()
  await checking
  const [stored] = await new GeneralAgentResults(store).list(chatId, turnId)
  expect(stored.checks.find((check) => check.kind === 'xlsx')).toMatchObject({
    status: 'failed',
    details: ['warning: Data!A1: Placeholder left'],
  })
})

it('does not attach a background original-version check to a changed file', async () => {
  const receipt = await output('current.xlsx', await workbookBytes())
  await writeFile(receipt.reference, 'changed after observation')
  const run = vi.fn(async () => officeOk())
  const results = new GeneralAgentResults(store, { cli: { run } })
  const checked = await results.check(chatId, turnId, receipt.id, true)
  expect(checked.availability).toBe('changed')
  expect(run).not.toHaveBeenCalled()
  const [stored] = await new GeneralAgentResults(store).list(chatId, turnId)
  expect(stored.checks.find((check) => check.kind === 'xlsx')?.status).toBe('not-checked')
})
