import { pathKey } from '../../shared/resource-paths'

/** Recognize the machine-readable fields of a successful saved-sheet inspection. */
export function worksheetCounts(output: string, path: string, requestedRanges: readonly string[]) {
  const lines = output.split('\n')
  function field(line: string | undefined, prefix: string) {
    if (!line?.startsWith(prefix)) return null
    try {
      return JSON.parse(line.slice(prefix.length)) as Record<string, unknown> | null
    } catch {
      return null
    }
  }
  const source = field(lines[0], 'Aggregate source: ')
  const counts = field(lines[1], 'Worksheet counts: ')
  const citation = field(lines.at(-1), 'Source citation: ')
  if (
    !source ||
    !counts ||
    !citation ||
    typeof citation.path !== 'string' ||
    pathKey(citation.path) !== pathKey(path) ||
    typeof citation.sourceHash !== 'string' ||
    !/^[a-f\d]{64}$/i.test(citation.sourceHash) ||
    typeof citation.id !== 'string' ||
    !/^RAG:[\da-f-]+$/i.test(citation.id) ||
    source.singleColumn !== true ||
    typeof source.range !== 'string' ||
    typeof source.sheet !== 'string' ||
    (source.wholeField !== true && !requestedRanges.includes(source.range.toLowerCase()))
  )
    return null
  const label =
    typeof source.target === 'string'
      ? source.target
      : Array.isArray(source.target)
        ? source.target[0]?.label
        : undefined
  if (
    (typeof label !== 'string' || !label.trim()) &&
    !requestedRanges.includes(source.range.toLowerCase())
  )
    return null
  const n = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  if (
    !n(counts.cells) ||
    !n(counts.nonEmpty) ||
    counts.nonEmpty > counts.cells ||
    (counts.distinct !== null && (!n(counts.distinct) || counts.distinct > counts.nonEmpty)) ||
    (counts.scannedRows !== undefined &&
      (!n(counts.scannedRows) ||
        counts.matchedRows !== counts.cells ||
        counts.scannedRows < counts.cells))
  )
    return null
  const row = {
    sheet: source.sheet,
    range: source.range,
    field: label || source.range,
    matchedCells: counts.cells,
    nonblank: counts.nonEmpty,
    ...(counts.distinct === null ? {} : { distinct: counts.distinct }),
  }
  return {
    id: citation.id.slice(4),
    operation: 'worksheet-count',
    sources: [{ path, hash: citation.sourceHash }],
    citations: [citation],
    rows: [row],
    columns: Object.keys(row).map((name) => ({ name })),
    totalResultRows: 1,
    displayedRows: 1,
    outputTruncated: false,
    inputSampled: false,
    population: { grain: 'Structural worksheet cells' },
    request: { filters: source.filters },
    warnings:
      counts.distinct === null
        ? ['Distinct tracking limit reached. The exact distinct count is unavailable.']
        : [],
  }
}
