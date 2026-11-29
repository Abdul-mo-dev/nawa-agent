import { expect, it } from 'vitest'
import { analyticalResultSummary } from '../src/renderer/src/analytics/result-summary'
const source = {
  path: 'C:\\tables\\records.xlsx',
  hash: 'a'.repeat(64),
  datasetId: 'data',
  generation: 'current',
}
export const receipt = () => ({
  id: 'analysis-abc',
  sources: [source],
  operation: 'query',
  inputSampled: false,
  columns: [{ name: 'matching_records', operation: 'count', unit: '' }],
  rows: [{ matching_records: '500' }],
  totalResultRows: 1,
  displayedRows: 1,
  outputTruncated: false,
  population: { matchedRows: 500, sourceRows: [{ grain: 'One source data record' }] },
  warnings: ['Policies were automatically approved; not manually reviewed.'],
  citations: [{ id: 'RAG:analysis-abc:1', path: source.path, sourceHash: source.hash }],
  request: { filters: [{ column: 'c4', op: 'gte', value: '2041-11-01' }] },
})
it.each(['en', 'ja', 'ar'] as const)(
  'renders actual metrics, provenance and limits in %s',
  (lang) => {
    const result = analyticalResultSummary(receipt(), lang)!
    expect(result).toContain('| matching_records |')
    expect(result).toContain('| 500 |')
    expect(result).toContain('RAG:analysis-abc:1')
    expect(result).toContain('records.xlsx')
    expect(result).toContain('2041-11-01')
    expect(result).toContain('not manually reviewed')
  },
)
it('preserves exact decimals and reports bounded groups without changing calculation coverage', () => {
  const input = {
    ...receipt(),
    rows: Array.from({ length: 20 }, (_, i) => ({
      group: `Item ${i}`,
      amount: '9007199254740993.01',
    })),
    columns: [{ name: 'group' }, { name: 'amount', unit: 'USD' }],
    totalResultRows: 490,
    displayedRows: 20,
    outputTruncated: true,
  }
  const result = analyticalResultSummary(input, 'en')!
  expect(result).toContain('9007199254740993.01')
  expect(result).toContain('amount (USD)')
  expect(result).toContain('Showing 20 of 490 result rows; 470 not shown')
  expect(result).toContain('500 included source records')
})
it('preserves zero and empty results', () => {
  expect(
    analyticalResultSummary(
      { ...receipt(), rows: [{ matching_records: '0' }], population: { matchedRows: 0 } },
      'en',
    ),
  ).toContain('| 0 |')
  expect(
    analyticalResultSummary({ ...receipt(), rows: [], totalResultRows: 0, displayedRows: 0 }, 'en'),
  ).toContain('no result rows')
})
it.each([
  { inputSampled: true },
  { citations: [] },
  { citations: [{ id: 'RAG:other-calculation:1', path: source.path, sourceHash: source.hash }] },
  { citations: [{ id: 'RAG:wrong', path: source.path, sourceHash: 'b'.repeat(64) }] },
  { rows: [] },
  { displayedRows: 2 },
  { totalResultRows: 0 },
  { rows: [{ matching_records: '1'.repeat(1001) }] },
  { columns: Array.from({ length: 13 }, (_, i) => ({ name: `c${i}` })) },
  { warnings: Array(9).fill('warning') },
  { request: { filters: [{ value: 'x'.repeat(2001) }] } },
])('declines incomplete, mismatched or oversized results: %j', (change) => {
  expect(analyticalResultSummary({ ...receipt(), ...change }, 'en')).toBeNull()
})
it('escapes source-derived labels and warning text rather than interpreting Markdown', () => {
  const input = receipt()
  input.columns = [{ name: 'bad | [label] <img>', operation: 'count', unit: '' }]
  input.rows = [{ 'bad | [label] <img>': '5' }] as unknown as typeof input.rows
  input.warnings = ['[click](https://example.test) `code`']
  const result = analyticalResultSummary(input, 'en')!
  expect(result).toContain('bad \\| \\[label\\] \\<img\\>')
  expect(result).not.toContain('[click]')
})

it('distinguishes nonblank and distinct field counts even when the field has a unit', () => {
  for (const [op, label] of [
    ['count', 'nonblank values'],
    ['count-distinct', 'distinct nonblank values'],
  ]) {
    const r = {
      ...receipt(),
      columns: [{ name: 'counted', operation: op, sourceColumn: 'quantity' }],
      rows: [{ counted: '0' }],
    }
    expect(analyticalResultSummary(r, 'en')).toContain('counted counts ' + label + ' in quantity.')
  }
})
