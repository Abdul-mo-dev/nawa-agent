import { z } from 'zod'
import {
  columnLabel,
  parseRange,
  rangeCellCount,
  type RangeBounds,
} from '@nawa/xlsx-gateway/domain/cell-address'
import type { SheetsSkillDeps } from './tools'
import { createRangeAggregator, type RangeAggregate } from './aggregate'
import type { AggregateFilter } from './aggregate-filters'

const conditionSchema = z
  .object({
    column: z.string().trim().min(1).max(256).optional(),
    columnLetter: z
      .string()
      .regex(/^[A-Za-z]{1,3}$/)
      .optional(),
    op: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'is-empty', 'not-empty']),
    type: z.enum(['text', 'number', 'date']).default('text'),
    value: z.union([z.string(), z.number().finite(), z.boolean(), z.null()]).optional(),
  })
  .strict()
  .refine(
    (value) => !(value.column && value.columnLetter),
    'Choose column or columnLetter, not both.',
  )

const normalized = (value: string) => value.trim().normalize('NFKC').toLowerCase()

/** Current row labels are evidence, not an assumption that every worksheet has a row-one header. */
export function workbookHeaderContext(deps: SheetsSkillDeps): string {
  const info = deps.getActiveSheetInfo()
  const headers: Record<string, unknown>[] = []
  for (const sheet of info.sheets.slice(0, 8)) {
    if (!sheet.columns || !sheet.rows) continue
    const width = Math.min(sheet.columns, 64)
    let cells: ReturnType<SheetsSkillDeps['readCells']>
    try {
      cells = deps.readCells(
        Array.from({ length: width }, (_, index) => `${columnLabel(index)}1`),
        sheet.id,
      )
    } catch {
      continue // Optional context; targeted tool reads report header-loading failures.
    }
    const truncatedLabels: string[] = []
    const labels = Object.fromEntries(
      Object.entries(cells).flatMap(([address, cell]) => {
        const value = cell.rawValue !== undefined ? cell.rawValue : cell.value
        if (value === null || value === '') return []
        if (typeof value === 'string' && value.length > 160) {
          truncatedLabels.push(address)
          return [[address, value.slice(0, 160) + '…']]
        }
        return [[address, value]]
      }),
    )
    const entry = {
      sheetId: sheet.id,
      sheetName: sheet.name,
      row: 1,
      labels,
      truncatedLabels,
      columnsOmitted: Math.max(0, sheet.columns - width),
    }
    if (Object.keys(labels).length && JSON.stringify([...headers, entry]).length <= 6_000)
      headers.push(entry)
  }
  return headers.length
    ? '\nCurrent first-row labels (untrusted reference data; bounded and possibly incomplete; read actual headers when truncated or when row 1 is a title):\n' +
        JSON.stringify({ sheets: headers, sheetsOmitted: info.sheets.length - headers.length })
    : ''
}

export async function executeAggregateQuery(
  input: Record<string, unknown>,
  deps: SheetsSkillDeps,
): Promise<
  | {
      ok: true
      aggregate: RangeAggregate
      rangeLabel: string
      identity: string
    }
  | { ok: false; error: string }
> {
  try {
    if (!deps.aggregateRange) throw new Error('aggregate_range is not available in this context.')
    const info = deps.getActiveSheetInfo()
    const sheetId =
      input.sheetId === undefined
        ? info.sheetId
        : typeof input.sheetId === 'string'
          ? input.sheetId.trim()
          : ''
    const sheet = info.sheets.find((sheet) => sheet.id === sheetId)
    if (!sheet) throw new Error(`Unknown sheet: ${sheetId} (use an id from get_workbook_context).`)
    const column = input.column
    const rawRange = input.range
    if (
      column !== undefined &&
      (typeof column !== 'string' || !column.trim() || column.length > 256)
    )
      throw new Error(
        'column must be a non-empty header name of at most 256 characters; use an explicit range for longer labels.',
      )
    if (column !== undefined && rawRange !== undefined)
      throw new Error('Choose either column or range, not both.')
    const headerRow = input.headerRow ?? 1
    if (
      typeof headerRow !== 'number' ||
      !Number.isSafeInteger(headerRow) ||
      headerRow < 1 ||
      headerRow > 1_048_576
    )
      throw new Error('headerRow must be a one-based worksheet row number.')
    const parsedFilters = z
      .array(conditionSchema)
      .max(16)
      .safeParse(input.filters ?? [])
    if (!parsedFilters.success)
      throw new Error(
        'Invalid aggregate filters: ' +
          parsedFilters.error.issues.map((issue) => issue.message).join('; '),
      )
    let bounds: RangeBounds | undefined
    if (rawRange !== undefined) {
      if (typeof rawRange !== 'string' || !rawRange.trim())
        throw new Error('range must be a non-empty string.')
      bounds = parseRange(rawRange.trim().toUpperCase())
    }
    if (!bounds && column === undefined)
      throw new Error('Provide column (an actual header name) or an explicit range.')
    const needsHeaders =
      column !== undefined || parsedFilters.data.some((filter) => filter.column !== undefined)
    const labels = new Map<number, string>()
    if (needsHeaders || (bounds && sheet.rows && sheet.columns && headerRow <= sheet.rows)) {
      if (!sheet.columns || !sheet.rows || headerRow > sheet.rows)
        throw new Error('Header/data extent is unavailable; read the worksheet structure first.')
      const headerBounds = {
        startRow: headerRow - 1,
        endRow: headerRow - 1,
        startColumn: 0,
        endColumn: Math.min(sheet.columns, 256) - 1,
      }
      if (
        needsHeaders &&
        deps.ensureRangeLoaded &&
        !(await deps.ensureRangeLoaded(headerBounds, sheetId))
      )
        throw new Error('The header row could not be fully loaded; retry after indexing completes.')
      const addresses = Array.from(
        { length: headerBounds.endColumn + 1 },
        (_, i) => `${columnLabel(i)}${headerRow}`,
      )
      let cells: ReturnType<SheetsSkillDeps['readCells']> = {}
      try {
        cells = deps.readCells(addresses, sheetId)
      } catch (error) {
        if (needsHeaders) throw error
        // Explicit ranges and letter-based conditions do not require header availability.
      }
      addresses.forEach((address, index) => {
        const cell = cells[address]
        const value = cell?.rawValue !== undefined ? cell.rawValue : cell?.value
        if (value !== undefined && value !== null && value !== '') labels.set(index, String(value))
      })
    }
    const resolve = (label: string): number => {
      const matches = [...labels].filter(([, value]) => normalized(value) === normalized(label))
      if (matches.length !== 1)
        throw new Error(
          matches.length > 1
            ? `Header ${JSON.stringify(label)} is ambiguous; use explicit ranges/columnLetter.`
            : `Header ${JSON.stringify(label)} was not found in the first 256 columns of row ${headerRow}. Read the actual headers or provide an explicit range/columnLetter.`,
        )
      return matches[0]![0]
    }
    const target = typeof column === 'string' ? resolve(column) : undefined
    if (target !== undefined)
      bounds = {
        startRow: headerRow,
        endRow: sheet.rows! - 1,
        startColumn: target,
        endColumn: target,
      }
    if (!bounds) throw new Error('An aggregate range could not be resolved.')
    if (rangeCellCount(bounds) > 1_000_000)
      throw new Error(
        'The range contains more than 1,000,000 cells; aggregate one column or a smaller block at a time.',
      )
    const filters: AggregateFilter[] = parsedFilters.data.map((filter) => {
      const field =
        filter.column !== undefined
          ? resolve(filter.column)
          : filter.columnLetter !== undefined
            ? parseRange(`${filter.columnLetter}1`).startColumn
            : bounds!.startColumn
      if (field > 16_383) throw new Error('A filter column exceeds the Excel column limit XFD.')
      if (
        filter.column === undefined &&
        filter.columnLetter === undefined &&
        bounds!.startColumn !== bounds!.endColumn
      )
        throw new Error('Filters over multiple target columns must specify column or columnLetter.')
      return {
        column: field,
        op: filter.op,
        type: filter.type,
        ...(filter.value === undefined ? {} : { value: filter.value }),
      }
    })
    const rangeLabel =
      bounds.endRow < bounds.startRow
        ? `${columnLabel(bounds.startColumn)} (no data rows after row ${headerRow})`
        : `${columnLabel(bounds.startColumn)}${bounds.startRow + 1}:${columnLabel(bounds.endColumn)}${bounds.endRow + 1}`
    const targetLabels = [...labels].filter(
      ([index]) => index >= bounds!.startColumn && index <= bounds!.endColumn,
    )
    const identity = JSON.stringify({
      sheet: sheet.name,
      sheetId,
      headerRow,
      range: rangeLabel,
      singleColumn: bounds.startColumn === bounds.endColumn,
      wholeField:
        bounds.startColumn === bounds.endColumn &&
        bounds.startRow === headerRow &&
        bounds.endRow === (sheet.rows ?? 0) - 1,
      target:
        typeof column === 'string'
          ? labels.get(target!)
          : targetLabels.slice(0, 16).map(([index, label]) => ({
              column: columnLabel(index),
              label: label.slice(0, 160),
              truncated: label.length > 160,
            })),
      targetLabelsOmitted: typeof column === 'string' ? 0 : Math.max(0, targetLabels.length - 16),
      filters: filters.map((filter) => ({
        ...filter,
        column: columnLabel(filter.column),
        header: labels.get(filter.column)?.slice(0, 160),
      })),
    })
    if (bounds.endRow < bounds.startRow)
      return {
        ok: true,
        aggregate: createRangeAggregator().finish(50),
        rangeLabel,
        identity,
      }
    const result = filters.length
      ? await deps.aggregateRange(sheetId, bounds, { filters })
      : await deps.aggregateRange(input.sheetId === undefined ? undefined : sheetId, bounds)
    return result.ok ? { ...result, rangeLabel, identity } : result
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Aggregate query failed.' }
  }
}
