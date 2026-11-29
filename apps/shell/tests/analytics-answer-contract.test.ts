import { afterAll, beforeAll, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { AnalyticsEngine } from '../src/main/analytics/engine'
import {
  DEFAULT_ANALYTICS_SETTINGS,
  type AnalyticsEnvelope,
  type AnalyticsResult,
} from '../src/shared/analytics-api'
import { analyticalResultSummary } from '../src/renderer/src/analytics/result-summary'
import { analyticalHistoryContext } from '../src/renderer/src/analytics/history-context'

let root: string, paths: string[], engine: AnalyticsEngine
let first: { id: string; sqlTable: string }, second: { id: string; sqlTable: string }
const execute = async (action: string, payload: unknown) =>
  ((await engine.execute({ action, paths, payload })) as AnalyticsEnvelope).value
const calculate = async (action: string, payload: unknown) => {
  const r = (await execute(action, payload)) as AnalyticsResult
  return {
    ...r,
    citations: r.sources.map((s, i) => ({
      id: 'RAG:' + r.id + ':' + (i + 1),
      path: s.path,
      sourceHash: s.hash,
      locator: 'Analysis ' + r.id,
    })),
  }
}
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'nawa-answer-contract-'))
  paths = [join(root, 'orders.csv'), join(root, 'returns.csv')]
  await writeFile(
    paths[0],
    'order_id,amount,date,category\n' +
      Array.from({ length: 48 }, (_, i) =>
        ['O' + i, i + 1 + '.50', i < 24 ? '2025-05-01' : '2025-06-01', i % 2 ? 'A' : 'B'].join(','),
      ).join('\n'),
  )
  await writeFile(paths[1], 'return_id,amount\nR1,20.30\nR2,30.40\n')
  engine = new AnalyticsEngine(
    join(root, 'tables.sqlite3'),
    [root],
    { ...DEFAULT_ANALYTICS_SETTINGS, allowAgentApproval: true, allowAgentPreparation: true },
    () => {},
  )
  await execute('prepare', {})
  const catalog = (await execute('discover', {})) as {
    datasets: { id: string; sqlTable: string; path: string }[]
  }
  first = catalog.datasets.find((d) => d.path === paths[0])!
  second = catalog.datasets.find((d) => d.path === paths[1])!
})
afterAll(async () => {
  engine?.close()
  if (root && resolve(dirname(root)) === resolve(tmpdir()))
    await rm(root, { recursive: true, force: true })
})
it('attributes SQL to referenced tables, reopens the execution and retains the original SQL selection', async () => {
  const sql = 'SELECT COUNT(*) AS n FROM "' + first.sqlTable + '"'
  const receipt = await calculate('sql', { datasetIds: [first.id, second.id], sql })
  expect(receipt.rows).toEqual([{ n: '48' }])
  expect(receipt.sources.map((s) => s.path)).toEqual([paths[0]])
  expect(receipt.population.datasets).toHaveLength(1)
  const evidence = [{ path: paths[0], hash: receipt.sources[0].hash, analytics: receipt.sources }]
  const restored = JSON.parse(
    await analyticalHistoryContext(
      { analytics: execute },
      [{ id: 'count', evidence, citations: receipt.citations }],
      ['count'],
    ),
  )
  expect(restored.receipts[0].request.sql).toBe(sql)
  await expect(
    engine.execute({ action: 'result', paths: [paths[0]], payload: { resultId: receipt.id } }),
  ).rejects.toThrow(/scope/)
  const both = await calculate('sql', {
    datasetIds: [first.id, second.id],
    sql:
      'SELECT (SELECT COUNT(*) FROM "' +
      first.sqlTable +
      '") + (SELECT COUNT(*) FROM "' +
      second.sqlTable +
      '") AS n',
  })
  expect(both.rows).toEqual([{ n: '50' }])
  expect(both.sources.map((s) => s.path)).toEqual(paths)
})
it('preserves SQL lower bounds and their display counts', async () => {
  const r = await calculate('sql', {
    datasetIds: [first.id],
    sql: 'SELECT * FROM "' + first.sqlTable + '"',
    limit: 3,
  })
  expect(r.summary?.totalResultRowsExact).toBe(false)
  const summary = analyticalResultSummary(r, 'en')
  expect(summary).toContain('Showing 3 rows. At least 4 result rows matched.')
  expect(summary).not.toContain('1 not shown')
})
it('renders the descriptive statistic, null counts and precision from a summary-only receipt', async () => {
  const r = await calculate('analyze', { datasetIds: [first.id], column: 'c1', method: 'describe' })
  expect(r.rows).toEqual([])
  const summary = analyticalResultSummary(r, 'en')
  const median = r.summary?.median as {
    value: string
    exactRational: { numerator: string; denominator: string }
  }
  expect(Number(median.value)).toBe(25)
  expect(summary).toContain(
    'median: ' +
      median.value +
      ' (' +
      median.exactRational.numerator +
      '/' +
      median.exactRational.denominator +
      ')',
  )
  expect(summary).toContain('missing: 0')
  expect(summary).toContain('precision:')
  expect(summary).not.toContain('no result rows')
  expect(analyticalResultSummary({ ...r, request: { method: 'unknown' } }, 'en')).toBeNull()
})
it('renders the correlation coefficient and pair population', async () => {
  const r = await calculate('analyze', {
    datasetIds: [first.id],
    column: 'c1',
    otherColumn: 'c1',
    method: 'correlation',
  })
  expect(r.rows).toEqual([])
  expect(Number(r.summary?.coefficient)).toBeCloseTo(1)
  const answer = analyticalResultSummary(r, 'en')
  expect(answer).toContain('coefficient: ' + r.summary?.coefficient)
  expect(answer).toContain('pairedRows: 48')
  expect(answer).toContain('excludedMissingPairs: 0')
})
it('renders reconciled period totals alongside the group changes', async () => {
  const r = await calculate('analyze', {
    datasetIds: [first.id],
    column: 'c1',
    dateColumn: 'c2',
    groupColumn: 'c3',
    method: 'compare-periods',
    previous: { from: '2025-05-01', to: '2025-06-01' },
    current: { from: '2025-06-01', to: '2025-07-01' },
  })
  expect(Number(r.summary?.previous)).toBe(312)
  expect(Number(r.summary?.current)).toBe(888)
  const answer = analyticalResultSummary(r, 'en')
  expect(answer).toContain('current: ' + r.summary?.current)
  expect(answer).toContain('previous: ' + r.summary?.previous)
  expect(answer).toContain('change: 576')
  expect(answer).toContain('reconciled: true')
  expect(answer).toContain('contributionToNetChangePercent')
})
it('labels detail values with their field names and retains source-row locators', async () => {
  const r = await calculate('query', { datasetIds: [first.id], columns: ['c0', 'c1'], limit: 1 })
  const summary = analyticalResultSummary(r, 'en')
  expect(summary).toContain('| order_id | amount | __dataset_id | __source_row |')
  expect(summary).toContain('| O0 | 1.5 |')
  expect(summary).not.toContain('| — |')
})

it('independently verifies a fresh generation alongside an obsolete one', async () => {
  const r = await calculate('query', {
    datasetIds: [first.id],
    metrics: [{ as: 'n', op: 'count' }],
  })
  const refs = [{ ...r.sources[0], generation: 'obsolete' }, r.sources[0]]
  await expect(execute('verify', { sources: refs, independent: true })).resolves.toEqual({
    valid: [false, true],
  })
  await expect(execute('verify', { sources: refs })).rejects.toThrow(/generation changed/)
})
