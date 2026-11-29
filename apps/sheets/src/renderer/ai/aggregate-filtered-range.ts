import {
  formatAddress,
  parseAddress,
  type RangeBounds,
} from '@nawa/xlsx-gateway/domain/cell-address'
import type { CellScalar } from '@nawa/xlsx-gateway/domain/workbook.types'
import { isSheetRemoved, journalEntriesInRange } from '../edit-journal'
import type { WorkbookReadContext } from './workbook-readers'
import { createRangeAggregator, type RangeAggregate } from './aggregate'
import { buildFillBands, fillSegmentAt } from './aggregate-fills'
import { aggregateFilterPredicate, type AggregateFilter } from './aggregate-filters'

/** Read complete row populations in bounded batches, then apply live fills/edits before evaluating conditions. */
export async function aggregateFilteredWorkbookRange(
  ctx: WorkbookReadContext,
  sheetIdArg: string | undefined,
  requested: RangeBounds,
  filters: readonly AggregateFilter[],
  skipHiddenRows: boolean,
): Promise<{ ok: true; aggregate: RangeAggregate } | { ok: false; error: string }> {
  try {
    const state = ctx.lazyWorkbookRef.current
    const workbook = ctx.univerRef.current?.univerAPI.getActiveWorkbook()
    const sheetId =
      sheetIdArg ??
      workbook?.getActiveSheet()?.getSheetId() ??
      ctx.adapterRef.current.getSnapshot().sheets[0]?.id
    if (!sheetId) throw new Error('No workbook is open.')
    const worksheet = workbook?.getSheetBySheetId(sheetId)
    const snapshotSheet = !state
      ? ctx.adapterRef.current.getSnapshot().sheets.find((sheet) => sheet.id === sheetId)
      : undefined
    const fileSheet = state?.file.sheets.find((sheet) => sheet.id === sheetId)
    if (state && (isSheetRemoved(state.editJournal, sheetId) || !fileSheet))
      throw new Error(
        'Filtered aggregation requires a sheet from the current file; save newly added sheets first.',
      )
    if (state && (state.editJournal.structuralOps.get(sheetId) ?? []).length)
      throw new Error(
        'Save after row/column structural changes before running a filtered aggregate.',
      )
    if (!state && !snapshotSheet) throw new Error('Unknown worksheet.')
    const predicates = filters.map((filter) => ({
      column: filter.column,
      matches: aggregateFilterPredicate(filter, state?.file.date1904 === true),
    }))
    let rows = fileSheet?.rowCount ?? 0,
      columns = fileSheet?.columnCount ?? 0
    for (const address of Object.keys(snapshotSheet?.cells ?? {})) {
      const position = parseAddress(address)
      rows = Math.max(rows, position.row + 1)
      columns = Math.max(columns, position.column + 1)
    }
    for (const entry of state?.editJournal.cells.get(sheetId)?.values() ?? []) {
      if (!entry.hasValue) continue
      rows = Math.max(rows, entry.row + 1)
      columns = Math.max(columns, entry.column + 1)
    }
    const fills = state?.editJournal.bulkConstantFills.get(sheetId) ?? []
    for (const fill of fills) {
      rows = Math.max(rows, fill.endRow + 1)
      columns = Math.max(columns, fill.endColumn + 1)
    }
    const bounds = {
      ...requested,
      endRow: Math.min(requested.endRow, rows - 1),
      endColumn: Math.min(requested.endColumn, columns - 1),
    }
    if (bounds.startRow > bounds.endRow || bounds.startColumn > bounds.endColumn)
      throw new Error('The aggregate range is outside the worksheet data extent.')
    const readBounds = {
      ...bounds,
      startColumn: Math.min(bounds.startColumn, ...filters.map((filter) => filter.column)),
      endColumn: Math.max(bounds.endColumn, ...filters.map((filter) => filter.column)),
    }
    const width = readBounds.endColumn - readBounds.startColumn + 1
    if ((bounds.endRow - bounds.startRow + 1) * width > 1_000_000)
      throw new Error(
        'The aggregate and condition columns span more than 1,000,000 cells. Narrow the row range or column span.',
      )
    const fillBands = buildFillBands(fills, readBounds)
    const journal = new Map<string, { value: CellScalar; formula?: string | undefined }>()
    for (const entry of state ? journalEntriesInRange(state.editJournal, sheetId, readBounds) : [])
      if (entry.hasValue)
        journal.set(`${entry.row}:${entry.column}`, {
          value: entry.value ?? null,
          formula: entry.formula,
        })
    const computed = (
      row: number,
      column: number,
      cell: { value: CellScalar; formula?: string | undefined },
    ): CellScalar => {
      if (!cell.formula || cell.value !== null) return cell.value
      if (!worksheet)
        throw new Error(
          'A modified formula result is unavailable; calculate it before aggregating.',
        )
      const value = worksheet.getRange(formatAddress(row, column)).getValue() as
        CellScalar | undefined
      if (value === undefined || value === null)
        throw new Error('A formula result is unavailable; calculate it before aggregating.')
      return value
    }
    const aggregator = createRangeAggregator()
    let scannedRows = 0,
      matchedRows = 0
    const batchRows = Math.max(1, Math.floor(18_000 / width))
    for (let startRow = bounds.startRow; startRow <= bounds.endRow; startRow += batchRows) {
      const endRow = Math.min(startRow + batchRows - 1, bounds.endRow)
      const cells = new Map<string, CellScalar>()
      const hiddenRows = new Set<number>()
      if (
        state &&
        fileSheet &&
        startRow < fileSheet.rowCount &&
        readBounds.startColumn < fileSheet.columnCount
      ) {
        const fileEndRow = Math.min(endRow, fileSheet.rowCount - 1)
        const result = await window.desktopApi.readWorkbookRange({
          sessionId: state.file.sessionId,
          sheetId,
          range: {
            startRow,
            endRow: fileEndRow,
            startColumn: readBounds.startColumn,
            endColumn: Math.min(readBounds.endColumn, fileSheet.columnCount - 1),
          },
        })
        if (result.indexedThroughRow === null || result.indexedThroughRow < fileEndRow)
          throw new Error(
            'The complete condition range is still being indexed; retry after indexing completes.',
          )
        for (const cell of result.cells) cells.set(`${cell.row}:${cell.column}`, cell.value)
        if (skipHiddenRows)
          for (const row of result.rows ?? []) if (row.hidden) hiddenRows.add(row.row)
      }
      const read = (row: number, column: number): CellScalar => {
        const key = `${row}:${column}`,
          edit = journal.get(key)
        if (edit) return computed(row, column, edit)
        const fill = fillSegmentAt(fillBands, row, column)
        if (fill) return fill.value
        if (snapshotSheet) {
          const cell = snapshotSheet.cells[formatAddress(row, column)]
          return cell ? computed(row, column, cell) : null
        }
        return cells.get(key) ?? null
      }
      for (let row = startRow; row <= endRow; row++) {
        if (hiddenRows.has(row)) continue
        scannedRows++
        // Evaluate every typed condition so malformed values cannot be hidden by predicate order.
        const matches = predicates.map((predicate) =>
          predicate.matches(read(row, predicate.column)),
        )
        if (!matches.every(Boolean)) continue
        matchedRows++
        for (let column = bounds.startColumn; column <= bounds.endColumn; column++)
          aggregator.add(read(row, column))
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
    return { ok: true, aggregate: { ...aggregator.finish(50), scannedRows, matchedRows } }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Filtered aggregation failed.',
    }
  }
}
