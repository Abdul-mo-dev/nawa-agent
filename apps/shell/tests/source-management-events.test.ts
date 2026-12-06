import { expect, it } from 'vitest'
import { sourceManagementPaths } from '../src/renderer/src/source-management-events'
import { MAX_SELECTED_RESOURCES } from '../src/shared/resource-selection'

it('keeps absolute source paths and deduplicates Windows case and separator variants', () => {
  expect(
    sourceManagementPaths({
      paths: ['C:\\Work\\Report.csv', 'c:/work/report.csv', '/Work/Report.csv', '/work/report.csv'],
    }),
  ).toEqual(['C:\\Work\\Report.csv', '/Work/Report.csv', '/work/report.csv'])
  expect(sourceManagementPaths({ paths: [] })).toEqual([])
})

it.each([
  undefined,
  null,
  [],
  { paths: '/work/report.csv' },
  { paths: ['/work/valid.csv', null] },
  { paths: ['relative.csv'] },
  { paths: ['/work/../outside.csv'] },
  { paths: ['C:\\Work\\.\\report.csv'] },
  { paths: ['/work/invalid\0.csv'] },
  { paths: ['/' + 'a'.repeat(4096)] },
  { paths: Array(MAX_SELECTED_RESOURCES + 1).fill('/work/report.csv') },
])('rejects malformed or unbounded source-management events %#', (detail) => {
  expect(sourceManagementPaths(detail)).toBeNull()
})
