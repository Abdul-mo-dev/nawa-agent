// Modified for Nawa: adapted document comparison and mail-merge workflows.
import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { mergeDataFromRows, type MergeRecord } from '@nawa/docx-engine'
import { decodeCsvBuffer, parseCsv } from '@nawa/xlsx-gateway/gateway/csv-import'
import { readSheetRows } from '@nawa/xlsx-gateway/gateway/xlsx-gateway'

/**
 * The data source of a mail merge: the local spreadsheet the records come
 * from. The file is read here, in the main process, because that is where the
 * file system is; the renderer only ever sees the records.
 *
 * The parsing itself belongs to xlsx-gateway (the CSV reader Sheets opens a
 * .csv with, the workbook reader), and the record shape to the docx engine —
 * so a list that opens correctly in Sheets opens correctly here.
 * genoffice#2097.
 */

/** A data source the mail merge reads: the field names and the records. */
export interface MergeDataSource {
  /** absolute path of the file the records came from */
  path: string
  /** the file's name, for the UI */
  name: string
  /** the column names, in file order */
  fields: string[]
  /** one entry per record */
  records: MergeRecord[]
}

/** the file extensions a data source may have */
export const MERGE_DATA_SOURCE_EXTENSIONS = ['xlsx', 'csv'] as const

/**
 * Read a local .xlsx or .csv as a mail merge data source.
 *
 * The first sheet of a workbook and the first row of a CSV name the fields;
 * the rows below them are the records.
 */
export async function readMergeDataSource(path: string): Promise<MergeDataSource> {
  const extension = extname(path).toLowerCase()
  if ((await stat(path)).size > 32 * 1024 * 1024)
    throw new Error('Recipient list exceeds the 32 MiB limit.')
  const bytes = await readFile(path)
  if (bytes.byteLength > 32 * 1024 * 1024)
    throw new Error('Recipient list exceeds the 32 MiB limit.')
  const rows =
    extension === '.csv'
      ? parseCsv(decodeCsvBuffer(bytes))
      : extension === '.xlsx'
        ? await readSheetRows(bytes)
        : null
  if (!rows) throw new Error(`unsupported data source: ${extension || path}`)
  if (rows.length > 10_001 || rows.reduce((n, row) => n + row.length, 0) > 1_000_000) {
    throw new Error('Recipient list exceeds the 10,000-record or cell limit.')
  }
  const data = mergeDataFromRows(namedHeaders(rows))
  return {
    path,
    name: basename(path),
    fields: [...data.fields],
    records: [...data.records],
  }
}

/**
 * A header cell that is empty names no field, and two cells with the same
 * name would fight over one value: the second becomes "Name2", the way Word
 * names them.
 */
function namedHeaders(rows: readonly (readonly string[])[]): readonly (readonly string[])[] {
  const header = rows[0]
  if (!header) return []
  const used = new Set<string>()
  const names = header.map((raw, index) => {
    const base = raw.trim() || `Column${index + 1}`
    let name = base
    for (let count = 2; used.has(name); count++) name = `${base}${count}`
    used.add(name)
    return name
  })
  return [names, ...rows.slice(1)]
}
