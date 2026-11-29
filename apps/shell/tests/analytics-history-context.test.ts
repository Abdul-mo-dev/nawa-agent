import { expect, it, vi } from 'vitest'
import { analyticalHistoryContext } from '../src/renderer/src/analytics/history-context'
import type { AnalyticsResult, SourceRef } from '../src/shared/analytics-api'

const source: SourceRef = {
  path: 'C:\\data\\employees.xlsx',
  hash: 'a'.repeat(64),
  datasetId: 'employees',
  generation: 'reviewed-generation',
}
const id = 'analysis_1234-abcd'
const request = {
  datasetIds: ['employees'],
  filters: [
    { column: 'c4', op: 'gte', value: '2025-05-01' },
    { column: 'c4', op: 'lt', value: '2025-06-01' },
  ],
  metrics: [{ op: 'count', as: 'employee_count' }],
}
const receipt = (resultId = id): AnalyticsResult => ({
  id: resultId,
  createdAt: 1,
  operation: 'query',
  sources: [source],
  request,
  sql: ['SELECT COUNT(*) FROM included WHERE c4 >= ? AND c4 < ?'],
  parameters: [['2025-05-01', '2025-06-01']],
  population: { matchedRows: 7 },
  columns: [{ name: 'employee_count', operation: 'count' }],
  rows: [{ employee_count: '7' }],
  totalResultRows: 1,
  displayedRows: 1,
  outputTruncated: false,
  inputSampled: false,
  warnings: [],
})
const candidate = (resultId = id, requestId = 'may-request') => ({
  id: requestId,
  evidence: [{ path: source.path, hash: source.hash, analytics: [source] }],
  citations: [
    { id: `RAG:${resultId}:1`, path: source.path, sourceHash: source.hash, locator: 'Analysis' },
  ],
})

it('restores the exact executed date filters, SQL and parameters without replaying a calculation', async () => {
  const analytics = vi.fn().mockResolvedValue(receipt())
  const context = JSON.parse(
    await analyticalHistoryContext({ analytics }, [candidate()], ['may-request']),
  )
  expect(analytics).toHaveBeenCalledExactlyOnceWith('result', { resultId: id })
  expect(context.receipts).toEqual([
    expect.objectContaining({
      id,
      request,
      sql: receipt().sql,
      parameters: receipt().parameters,
      population: { matchedRows: 7 },
    }),
  ])
  expect(context.receipts[0]).not.toHaveProperty('rows')
  expect(context.unavailable).toEqual([])
})

it('never restores denied history, unmatched citations or evidence without analytical source references', async () => {
  const analytics = vi.fn()
  const mismatched = {
    ...candidate(),
    citations: [{ ...candidate().citations[0], sourceHash: 'b'.repeat(64) }],
  }
  const textOnly = { ...candidate(), evidence: [{ path: source.path, hash: source.hash }] }
  for (const [entries, accepted] of [
    [[candidate()], []],
    [[mismatched, textOnly], ['may-request']],
  ] as const) {
    const context = JSON.parse(await analyticalHistoryContext({ analytics }, entries, accepted))
    expect(context.receipts).toEqual([])
  }
  expect(analytics).not.toHaveBeenCalled()
})

it('does not expose an old receipt after a source, policy generation or selection change', async () => {
  const analytics = vi
    .fn()
    .mockRejectedValueOnce(new Error('Selection revoked'))
    .mockResolvedValueOnce({ ...receipt(), sources: [{ ...source, generation: 'new-policy' }] })
    .mockResolvedValueOnce({ ...receipt(), sources: [{ ...source, hash: 'b'.repeat(64) }] })
  for (let index = 0; index < 3; index++) {
    const context = JSON.parse(
      await analyticalHistoryContext({ analytics }, [candidate()], ['may-request']),
    )
    expect(context.receipts).toEqual([])
    expect(context.unavailable).toEqual([id])
    expect(JSON.stringify(context)).not.toContain('SELECT COUNT')
  }
})

it('loads only the latest three distinct receipts and labels oversized execution details as omitted', async () => {
  const analytics = vi.fn(async (_action, payload) => receipt(payload.resultId))
  const candidates = [1, 2, 3, 4].map((n) => candidate(`analysis_abcd-${n}`, `request-${n}`))
  candidates.push(candidate('analysis_abcd-4', 'request-4'))
  const context = JSON.parse(
    await analyticalHistoryContext(
      { analytics },
      candidates,
      candidates.map((c) => c.id),
    ),
  )
  expect(analytics).toHaveBeenCalledTimes(3)
  expect(context.receipts.map((r: AnalyticsResult) => r.id)).toEqual([
    'analysis_abcd-2',
    'analysis_abcd-3',
    'analysis_abcd-4',
  ])
  analytics.mockResolvedValueOnce({ ...receipt(), parameters: [['X'.repeat(20_000)]] })
  const bounded = await analyticalHistoryContext({ analytics }, [candidate()], ['may-request'])
  expect(bounded.length).toBeLessThan(13_000)
  expect(JSON.parse(bounded)).toMatchObject({ receipts: [], omitted: [id] })
})

it('restores a retained legacy SQL UUID as well as prefixed receipt IDs', async () => {
  const legacy = 'd7d89096-38bc-4dd7-b587-8f0fe1d7d6ad'
  const analytics = vi.fn().mockResolvedValue({ ...receipt(legacy), operation: 'sql' })
  const context = JSON.parse(
    await analyticalHistoryContext({ analytics }, [candidate(legacy)], ['may-request']),
  )
  expect(context.receipts[0]).toMatchObject({ id: legacy, operation: 'sql', sql: receipt().sql })
})
