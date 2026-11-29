// Modified for Nawa: complete-column filtering, failure rollback and serialization.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BooleanNumber } from '@univerjs/core'
import type { IFilterColumn } from '@univerjs/sheets-filter'
import { createEditJournal } from '../src/renderer/edit-journal'
import { applyLargeFilter, setLargeFilterCriteria } from '../src/renderer/large-filter'
import { largeFilterSheet, resetLargeFilter } from '../src/renderer/large-filter-state'
import { readSheetRangeMapped } from '../src/renderer/univer-sync'
import type {
  LazyWorkbookState,
  UniverRuntime,
  UniverWorksheet,
} from '../src/renderer/univer-state'

vi.mock('../src/renderer/univer-sync', () => ({
  readSheetRangeMapped: vi.fn(),
  toUniverStyle: vi.fn(),
}))

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

function fixture() {
  const state = {
    file: { sheets: [{ id: 's1', name: 'Users', rowCount: 4, columnCount: 2 }] },
    editJournal: createEditJournal(),
  } as unknown as LazyWorkbookState
  const columns = new Map<
    number,
    { getColumnData: () => IFilterColumn; _filteredOutRows: Set<number> | null }
  >()
  const range = { startRow: 0, endRow: 3, startColumn: 0, endColumn: 1 }
  const model = {
    getRange: () => range,
    getAllFilterColumns: () => [...columns.entries()],
    setCriteria: (column: number, criteria: IFilterColumn | null) => {
      if (criteria === null) columns.delete(column)
      else columns.set(column, { getColumnData: () => criteria, _filteredOutRows: null })
    },
    filteredOutRows: new Set<number>(),
    _emitHasCriteria: vi.fn(),
  }
  const worksheet = {
    getSheetId: () => 's1',
    getSheet: () => ({ getUnitId: () => 'unit', getColumnCount: () => 2 }),
  } as unknown as UniverWorksheet
  const runtime = {
    univer: { __getInjector: () => ({ get: () => ({ getFilterModel: () => model }) }) },
    univerAPI: { syncExecuteCommand: vi.fn() },
  } as unknown as UniverRuntime
  vi.mocked(readSheetRangeMapped).mockImplementation(
    async (_state, _id, requested) =>
      ({
        raw: { indexingComplete: true },
        indexedThroughScreen: 3,
        screen: {
          cells: ['alice', 'bob', 'alice'].map((value, index) => ({
            row: index + 1,
            column: requested.startColumn,
            value: requested.startColumn === 0 ? value : [45000, 46000, 47000][index],
          })),
        },
      }) as never,
  )
  return { state, columns, range, model, worksheet, runtime }
}

describe('large filter execution', () => {
  it('combines username and date criteria over all rows and records the native filter change', async () => {
    const f = fixture()
    f.model.setCriteria(0, { colId: 0, filters: { filters: ['alice'] } })
    f.model.setCriteria(1, {
      colId: 1,
      customFilters: {
        and: BooleanNumber.TRUE,
        customFilters: [{ operator: 'greaterThanOrEqual', val: 46000 }],
      },
    })
    await applyLargeFilter(f.runtime, f.state, f.worksheet)
    expect(f.model.filteredOutRows).toEqual(new Set([1, 2]))
    expect(f.state.editJournal.filterDirty.has('s1')).toBe(true)
    expect(readSheetRangeMapped).toHaveBeenCalledTimes(2)
    expect(vi.mocked(readSheetRangeMapped).mock.calls.map((call) => call[2])).toEqual([
      { startRow: 1, endRow: 3, startColumn: 0, endColumn: 0 },
      { startRow: 1, endRow: 3, startColumn: 1, endColumn: 1 },
    ])
  })

  it('keeps previous criteria and visible rows when a native read fails', async () => {
    const f = fixture()
    const previous = { colId: 0, filters: { filters: ['bob'] } }
    f.model.setCriteria(0, previous)
    f.model.filteredOutRows = new Set([1, 3])
    vi.mocked(readSheetRangeMapped).mockRejectedValueOnce(new Error('sidecar disconnected'))
    await expect(
      setLargeFilterCriteria(f.runtime, f.state, f.worksheet, 0, {
        colId: 0,
        filters: { filters: ['alice'] },
      }),
    ).rejects.toThrow('sidecar disconnected')
    expect(f.columns.get(0)?.getColumnData()).toEqual(previous)
    expect(f.model.filteredOutRows).toEqual(new Set([1, 3]))
    expect(f.state.editJournal.filterDirty.size).toBe(0)
  })

  it('rejects incomplete indexing instead of filtering unknown rows as blanks', async () => {
    const f = fixture()
    vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(180001)
    vi.mocked(readSheetRangeMapped).mockResolvedValue({
      raw: { indexingComplete: false },
      indexedThroughScreen: 0,
      screen: { cells: [] },
    } as never)
    await expect(
      setLargeFilterCriteria(f.runtime, f.state, f.worksheet, 0, {
        colId: 0,
        filters: { filters: ['alice'] },
      }),
    ).rejects.toThrow(/not finished/)
    expect(f.columns.size).toBe(0)
    expect(f.state.editJournal.filterDirty.size).toBe(0)
    expect(largeFilterSheet(f.state, 's1').projections.size).toBe(0)
  })

  it('awaits concurrent criteria changes in order and reuses complete projections', async () => {
    const f = fixture()
    const first = setLargeFilterCriteria(f.runtime, f.state, f.worksheet, 0, {
      colId: 0,
      filters: { filters: ['alice'] },
    })
    const second = setLargeFilterCriteria(f.runtime, f.state, f.worksheet, 0, {
      colId: 0,
      filters: { filters: ['bob'] },
    })
    await Promise.all([first, second])
    expect(f.model.filteredOutRows).toEqual(new Set([1, 3]))
    expect(f.columns.get(0)?.getColumnData().filters?.filters).toEqual(['bob'])
    expect(readSheetRangeMapped).toHaveBeenCalledTimes(1)
  })

  it('discards an evaluation if the filter is removed during the read', async () => {
    const f = fixture()
    f.model.setCriteria(0, { colId: 0, filters: { filters: ['alice'] } })
    const pending = applyLargeFilter(f.runtime, f.state, f.worksheet)
    resetLargeFilter(f.state, 's1')
    await expect(pending).rejects.toThrow(/filter changed/)
    expect(f.model.filteredOutRows.size).toBe(0)
    expect(f.state.editJournal.filterDirty.size).toBe(0)
  })

  it('rejects criteria outside the filter span before reading the file', async () => {
    const f = fixture()
    await expect(setLargeFilterCriteria(f.runtime, f.state, f.worksheet, 2, null)).rejects.toThrow(
      /outside/,
    )
    expect(readSheetRangeMapped).not.toHaveBeenCalled()
  })
})
