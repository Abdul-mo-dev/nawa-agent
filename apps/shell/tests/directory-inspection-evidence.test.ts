import { expect, it, vi } from 'vitest'
import { createDirectorySkill } from '../src/application/ai/directory-skill'
import { createDirectorySkill as createRendererSkill } from '../src/renderer/src/ai/directory-skill'
import type { DirectoryActionsApi, DirectoryInspection } from '../src/shared/directory-actions-api'
import {
  ApprovalController,
  DirectoryActionClient,
} from '../src/application/directory-actions/controller'
import { directoryRoute, routedDirectorySkill } from '../src/application/directory-actions/routing'
import { directoryInspectionSkill } from '../src/application/directory-actions/inspection-skill'

function fixture() {
  const path = 'C:\\data\\employees.xlsx'
  const context =
    'Active sheet data area: A1:F1001 (answer data-size questions directly from this — do not tally block by block with read_range)'
  const description: DirectoryInspection = {
    id: 'inspection',
    path,
    sourceHash: 'saved-hash',
    source: 'saved-file-snapshot',
    openedAt: 1,
    kind: 'sheets',
    systemPrompt: 'Native editor',
    context,
    tools: [
      {
        name: 'get_workbook_context',
        description: 'Answer from the data extent.',
        inputSchema: {},
      },
      {
        name: 'read_range',
        description: 'Infer record count from get_workbook_context.',
        inputSchema: {},
      },
      {
        name: 'aggregate_range',
        description: 'Count non-empty and distinct values.',
        inputSchema: {},
      },
    ],
  }
  const api = {
    begin: vi.fn().mockResolvedValue('run'),
    inspect: vi.fn().mockResolvedValue(description),
    query: vi
      .fn()
      .mockResolvedValue({ output: context, summary: 'Read workbook info', mutated: false }),
    searchContents: vi.fn(),
    cancel: vi.fn(),
  }
  const selection = { opened: 'C:\\data', files: [path], directories: [] }
  const client = new DirectoryActionClient({
    api: api as unknown as DirectoryActionsApi,
    selection,
    approvals: new ApprovalController(),
    transport: vi.fn(),
    current: () => true,
    activity: vi.fn(),
    committed: vi.fn(),
  })
  return { api, client, skill: directoryInspectionSkill(client, selection), description, path }
}

it.each([createDirectorySkill, createRendererSkill])(
  'forwards read filters only for selected files and rejects invalid coordinates',
  async (create) => {
    const path = 'C:\\data\\Report.pdf'
    const readSelected = vi
      .fn()
      .mockResolvedValue({
        untrustedDocumentText: 'sample',
        extraction: { warnings: ['check OCR'] },
      })
    const skill = create({
      selection: { opened: 'C:\\data', files: [path], directories: [] },
      api: { listWorkspaceFolder: vi.fn(), readFolderChatFile: vi.fn() },
      readSelected,
    })
    const read = (input: Record<string, unknown>) =>
      skill.executeTool!({ id: 'read', name: 'read_file', input })
    const result = await read({ path, page: 2, offset: 12, maxChars: 20 })
    expect(result.output).toContain('check OCR')
    expect(readSelected).toHaveBeenCalledWith(path, 12, 20, { page: 2 })
    expect((await read({ path, page: -1 })).isError).toBe(true)
    expect((await read({ path: 'C:\\data\\other.pdf', page: 1 })).isError).toBe(true)
    expect(readSelected).toHaveBeenCalledTimes(1)
  },
)

it('separates workbook bounds from record counts in both inspection discovery and query results', async () => {
  const { skill, description, path } = fixture()
  const inventory = await skill.executeTool({ id: 'open', name: 'inspect_file', input: { path } })
  const parsed = JSON.parse(inventory.output)
  expect(parsed.sourceHash).toBe('saved-hash')
  expect(parsed.context).toContain('A1:F1001')
  expect(parsed.context).toContain('Count rows, nonblank values or distinct values')
  expect(parsed.context).not.toContain('answer data-size questions directly')
  expect(
    parsed.tools.find((tool: { name: string }) => tool.name === 'get_workbook_context').description,
  ).not.toContain('Answer from the data extent')
  expect(parsed.tools.find((tool: { name: string }) => tool.name === 'aggregate_range')).toEqual(
    description.tools[2],
  )
  const queried = await skill.executeTool({
    id: 'read',
    name: 'query_file',
    input: { inspectionId: 'inspection', tool: 'get_workbook_context', arguments: {} },
  })
  expect(queried.output).toContain('worksheet bounds only')
  expect(queried.output).toContain('aggregate_range')
  expect(queried.output).not.toContain('answer data-size questions directly')
  // The opened-file editor's descriptor is not mutated by the directory adapter.
  expect(description.context).toContain('answer data-size questions directly')
})

it('preserves an actual aggregate that differs from the worksheet dimensions', async () => {
  const { skill, api, path } = fixture()
  await skill.executeTool({ id: 'open', name: 'inspect_file', input: { path } })
  const output = JSON.stringify({
    range: 'A2:A1001',
    nonEmptyCount: 500,
    distinctCount: 490,
    complete: true,
  })
  api.query.mockResolvedValueOnce({ output, summary: 'Aggregated IDs', mutated: false })
  const result = await skill.executeTool({
    id: 'count',
    name: 'query_file',
    input: {
      inspectionId: 'inspection',
      tool: 'aggregate_range',
      arguments: { range: 'A2:A1001' },
    },
  })
  expect(JSON.parse(result.output.split('\n')[0])).toEqual({
    range: 'A2:A1001',
    nonEmptyCount: 500,
    distinctCount: 490,
    complete: true,
  })
  expect(result.output).toContain('Source citation:')
  expect(result.mutated).toBe(false)
  expect(api.query.mock.calls.at(-1)?.[2]).toMatchObject({
    name: 'aggregate_range',
    input: { range: 'A2:A1001' },
  })
})

it('reports retrieved candidate files without asserting exact matches for semantic hits', async () => {
  const { skill, api, path } = fixture()
  api.searchContents.mockResolvedValue({
    backend: 'local-rag',
    hits: [
      { path, excerpt: 'Exact name appears here.' },
      { path, excerpt: 'A neighboring chunk.' },
      { path: 'C:\\data\\other.xlsx', excerpt: 'Semantically similar text.' },
    ],
    total: 2,
    warnings: ['Not exhaustive.'],
  })
  const result = await skill.executeTool({
    id: 'search',
    name: 'search_contents',
    input: { query: 'A name' },
  })
  expect(result.summary).toBe('Local RAG search: 2 candidate files')
  expect(JSON.parse(result.output).warnings).toEqual(['Not exhaustive.'])
})

it('uses a complete saved worksheet field or the explicitly requested single-column range for counts', async () => {
  const { skill: inspection, api, description, path } = fixture()
  description.sourceHash = 'a'.repeat(64)
  const scope = { opened: 'C:\\data', files: [path], directories: [] }
  const empty = { id: 'empty', tools: [], systemPrompt: '' }
  async function query(question: string, wholeField: boolean) {
    const routed = routedDirectorySkill(directoryRoute(question, scope), {
      inspection,
      reader: empty,
      analytics: empty,
      mutation: empty,
    })
    await routed.executeTool({ id: 'open', name: 'inspect_file', input: { path } })
    const source = {
      sheet: 'Data',
      range: 'B2:B11',
      singleColumn: true,
      wholeField,
      target: 'Supplier',
      filters: [],
    }
    const counts = { cells: 10, nonEmpty: 7, distinct: 4 }
    api.query.mockResolvedValueOnce({
      output:
        'Aggregate source: ' +
        JSON.stringify(source) +
        '\nWorksheet counts: ' +
        JSON.stringify(counts),
      summary: 'Aggregated B2:B11',
      mutated: false,
    })
    await routed.executeTool({
      id: 'calculate',
      name: 'query_file',
      input: {
        inspectionId: 'inspection',
        tool: 'aggregate_range',
        arguments: { range: 'B2:B11' },
      },
    })
    return routed.recoverResponse('I will count the suppliers.', 'en')
  }
  const complete = await query('How many suppliers are in this workbook?', true)
  expect(complete).toContain('| Data | B2:B11 | Supplier | 10 | 7 | 4 |')
  expect(complete).toContain('include hidden rows')
  expect(await query('Count unique suppliers in B2:B11', false)).toContain('B2:B11')
  expect(await query('How many suppliers are in this workbook?', false)).toBeNull()
  expect(await query('How many visible suppliers are in this workbook?', true)).toBeNull()
})
