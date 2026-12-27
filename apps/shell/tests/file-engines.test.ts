import { afterEach, beforeEach, it, expect } from 'vitest'
import { mkdtempSync, existsSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PDFDocument } from 'pdf-lib'
import { solidPng } from '@nawa/pptx-engine'
import { createCliRunner } from '../src/main/mcp/cli-runner'
import { fileEngines } from '../src/main/general-agent/file-engines'
import { FileTestSession } from '../src/main/general-agent/file-test'
import { allowedTool } from '../src/shared/agent-capabilities'
import { agentOutputReceipt, prepareAgentOutput } from '../src/main/general-agent/output-files'

const entry = fileURLToPath(new URL('../../../packages/cli/dist/nawa.cjs', import.meta.url))
const cli = createCliRunner({ executable: process.execPath, entry })
const signal = new AbortController().signal
let cwd: string
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'engine-test-'))
})
afterEach(() => rmSync(cwd, { recursive: true, force: true }))
const execute = (name: string, input: Record<string, unknown>) =>
  fileEngines(cwd, cli).execute({ id: 'test', name, input }, signal)
it('gates each source and destination and protects originals with receipt tracking', async () => {
  const tools = fileEngines(cwd, cli, ['excel', 'read'])
  expect(tools.definitions.map((t) => t.name)).not.toContain('compose_pdf')
  expect(allowedTool(['excel'], 'apply_sheet_ops')).toBe(true)
  for (const name of [
    'bash',
    'verify_project',
    'start_command',
    'web_search',
    'read_pdf',
    'mcp_call_tool',
    'connections_send_mail',
    'delegate_task',
    'write',
    'unknown',
  ])
    expect(allowedTool(['excel'], name)).toBe(false)
  await expect(
    tools.execute(
      { id: 'test', name: 'file_convert', input: { source: 'missing.pdf', path: 'output.xlsx' } },
      signal,
    ),
  ).rejects.toThrow(/disabled/)
  await expect(execute('file_text', { path: '../escape.md', content: 'bad' })).rejects.toThrow()
  const input = { path: 'demo.md', content: 'working' }
  const prepared = await prepareAgentOutput(cwd, 'file_text', input)
  const output = await execute('file_text', input)
  expect(
    agentOutputReceipt(cwd, 'entry', 'file_text', input, String(output), prepared),
  ).toMatchObject({ operation: 'created', reference: join(cwd, 'demo.md') })
  await expect(execute('file_text', { ...input, content: 'changed' })).rejects.toThrow(/exists/)
  expect(readFileSync(join(cwd, input.path), 'utf8')).toBe('working')
  const open = fileEngines(cwd, cli, undefined, false, async () => [
    { filePath: join(cwd, input.path) },
  ])
  await expect(
    open.execute({ id: 'test', name: 'file_text', input: { ...input, overwrite: true } }, signal),
  ).rejects.toThrow(/open in Nawa/)
  await execute('file_text', { ...input, content: 'new', overwrite: true })
  expect(readFileSync(join(cwd, input.path), 'utf8')).toBe('new')
})
it.skipIf(!existsSync(entry))(
  'creates fresh documents and previews approved outputs in the test workspace',
  async () => {
    const lab = new FileTestSession(cli)
    const test = await lab.start(['read', 'word', 'excel', 'pdf'])
    try {
      const pdf = await lab.approve(test.id, {
        name: 'compose_pdf',
        input: { path: 'demo.pdf', parts: [{ text: 'Demo page' }] },
      })
      expect(pdf.preview).toContain('Demo page')
      const book = await lab.approve(test.id, {
        name: 'file_apply',
        input: {
          path: 'demo.xlsx',
          ops: JSON.stringify([{ op: 'set_cell', address: 'A1', value: 'DemoCell' }]),
        },
      })
      expect(book.preview).toContain('DemoCell')
      const doc = await lab.approve(test.id, {
        name: 'file_apply',
        input: {
          path: 'demo.docx',
          ops: JSON.stringify([{ op: 'insert_content', html: '<p>DemoWord</p>' }]),
        },
      })
      expect(doc.preview).toContain('DemoWord')
    } finally {
      await lab.close()
    }
  },
  90000,
)

it('merges, selects and reorders PDF pages without editing inputs', async () => {
  const pdf = await PDFDocument.create()
  pdf.addPage([200, 300])
  pdf.addPage([400, 500])
  writeFileSync(join(cwd, 'input.pdf'), await pdf.save())
  await execute('compose_pdf', {
    path: 'result.pdf',
    parts: [{ source: 'input.pdf', pages: [2] }, { source: 'input.pdf' }],
  })
  const result = await PDFDocument.load(readFileSync(join(cwd, 'result.pdf')))
  expect(result.getPages().map((p) => p.getWidth())).toEqual([400, 200, 400])
})
it('isolates creator samples, denies arbitrary paths and expires previous sessions', async () => {
  const lab = new FileTestSession()
  const first = await lab.start(['read', 'write'])
  try {
    expect(first.files).toContain('notes.md')
    const read = (path: string) => lab.approve(first.id, { name: 'file_read', input: { path } })
    expect((await read('notes.md')).output).toContain('three releases')
    await expect(read(join(cwd, 'test.md'))).rejects.toThrow()
    await expect(lab.approve(first.id, { name: 'powershell', input: {} })).rejects.toThrow()
    await expect(
      lab.approve(first.id, {
        name: 'file_text',
        input: { path: 'notes.md', overwrite: true, content: 'bad' },
      }),
    ).rejects.toThrow()
    const copy = await lab.approve(first.id, {
      name: 'file_text',
      input: { path: 'output.md', content: 'Sample output' },
    })
    expect(copy.preview).toContain('Sample output')
    const second = await lab.start([])
    expect(second.files).not.toContain('output.md')
    expect(second.tools).toHaveLength(0)
    await expect(read('notes.md')).rejects.toThrow()
  } finally {
    await lab.close()
  }
})

it.skipIf(!existsSync(entry))(
  'reads, edits and validates closed Office files through the bundled engines',
  async () => {
    writeFileSync(join(cwd, 'report.md'), '# Results\n\nA short report.')
    await execute('file_convert', { source: 'report.md', path: 'report.docx' })
    await execute('file_apply', {
      source: 'report.docx',
      path: 'revised.docx',
      ops: JSON.stringify([{ op: 'insert_content', html: '<p>Findings</p>' }]),
    })
    expect(await execute('file_read', { path: 'revised.docx' })).toContain('Findings')
    expect(await execute('file_read', { path: 'report.docx' })).not.toContain('Findings')
    expect(await execute('file_guide', { engine: 'excel', operation: 'add_chart' })).toContain(
      'chartType',
    )
    writeFileSync(join(cwd, 'photo.png'), solidPng(400, 200, [20, 40, 60]))
    await execute('file_apply', {
      path: 'slides.pptx',
      images: ['photo.png'],
      ops: JSON.stringify([
        { op: 'addBlankSlide', target: { slide: 0 } },
        {
          op: 'addPicture',
          target: { slide: 0 },
          bytes: 'photo.png',
          offset: { x: 914400, y: 914400, cx: 1828800, cy: 914400 },
        },
      ]),
    })
    expect(await execute('file_read', { path: 'slides.pptx' })).toContain('slides')
  },
  90000,
)

it.skipIf(!existsSync(entry))(
  'converts CSV and produces a new styled workbook with formulas and a chart',
  async () => {
    writeFileSync(join(cwd, 'sales.csv'), 'Month,Sales\nJanuary,20\nFebruary,30\n')
    await execute('file_convert', { source: 'sales.csv', path: 'sales.xlsx' })
    await execute('file_apply', {
      source: 'sales.xlsx',
      path: 'trend.xlsx',
      ops: JSON.stringify([
        { op: 'set_formula', address: 'B4', formula: '=SUM(B2:B3)' },
        { op: 'format_range', range: 'A1:B1', format: { bold: true } },
        { op: 'add_chart', chartType: 'line', dataRange: 'A1:B3', title: 'Trend' },
      ]),
    })
    expect(await execute('file_read', { path: 'trend.xlsx' })).toContain('SUM')
  },
  90000,
)

it('limits file format guidance and sheet fields to enabled engines', () => {
  const { definitions } = fileEngines(cwd, cli, ['read', 'word'])
  const read = definitions.find((t) => t.name === 'file_read')!
  expect(read.description).toContain('.docx')
  expect(JSON.stringify(read)).not.toMatch(/xlsx|pptx|"sheet"|"range"/i)
  const guide = definitions.find((t) => t.name === 'file_guide')!
  expect(JSON.stringify(guide)).toContain('word')
  expect(JSON.stringify(guide)).not.toMatch(/excel|slides/)
})
