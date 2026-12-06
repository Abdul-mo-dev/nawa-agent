import { format, type Lang } from '@nawa/i18n'
import { pathKey } from '../../shared/resource-paths'
import { analyticsResultStrings } from '../../shared/i18n/strings-analytics-result'

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
const text = (value: unknown, max = 1000): string | null => {
  const raw = typeof value === 'string' ? value : JSON.stringify(value)
  return typeof raw === 'string' && raw.length <= max
    ? raw.replace(/[\\`*[\]<>|]/g, '\\$&').replace(/\r?\n/g, ' / ')
    : null
}
const integer = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const statisticFields: Record<string, readonly string[]> = {
  describe: [
    'method',
    'unit',
    'count',
    'missing',
    'minimum',
    'maximum',
    'sum',
    'mean',
    'q1',
    'median',
    'q3',
    'quantileDefinition',
    'populationVariance',
    'sampleVariance',
    'populationStdDev',
    'sampleStdDev',
    'precision',
    'nullPolicy',
  ],
  correlation: [
    'method',
    'coefficient',
    'pairedRows',
    'excludedMissingPairs',
    'precision',
    'interpretation',
  ],
  'compare-periods': [
    'method',
    'unit',
    'group',
    'currentPeriod',
    'previousPeriod',
    'current',
    'previous',
    'change',
    'changePercent',
    'currentMissingValues',
    'previousMissingValues',
    'reconciled',
    'interpretation',
  ],
}

/** A bounded mechanical rendering of actual native results, never of the model's proposed numbers. */
export function analyticalResultSummary(value: unknown, lang: Lang): string | null {
  const result = record(value)
  if (
    !result ||
    typeof result.id !== 'string' ||
    !/^[a-zA-Z0-9_:-]+$/.test(result.id) ||
    !Array.isArray(result.sources) ||
    !result.sources.length ||
    result.sources.length > 6 ||
    !Array.isArray(result.rows) ||
    !Array.isArray(result.columns) ||
    !integer(result.totalResultRows) ||
    !integer(result.displayedRows) ||
    result.displayedRows > result.totalResultRows ||
    result.rows.length !== result.displayedRows ||
    result.inputSampled !== false ||
    !Array.isArray(result.citations)
  )
    return null
  const copy = analyticsResultStrings[lang]
  const sources: string[] = []
  for (const [index, raw] of result.sources.entries()) {
    const source = record(raw)
    if (
      !source ||
      typeof source.path !== 'string' ||
      typeof source.hash !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(source.hash)
    )
      return null
    const citation = result.citations
      .map(record)
      .find(
        (c) =>
          c &&
          c.id ===
            (result.operation === 'worksheet-count'
              ? 'RAG:' + result.id
              : 'RAG:' + result.id + ':' + (index + 1)) &&
          typeof c.path === 'string' &&
          pathKey(c.path) === pathKey(source.path as string) &&
          c.sourceHash === source.hash,
      )
    const label = text(source.path.replace(/^.*[/\\]/, ''))
    if (!citation || !label) return null
    sources.push(`[${label}](${citation.id})`)
  }
  const columns = result.columns.map(record)
  const rows = result.rows.slice(0, 20).map(record)
  if (rows.some((row) => !row)) return null
  const summary = record(result.summary)
  const request = record(result.request)
  const declared = new Map<string, Record<string, unknown>>()
  for (const column of columns) {
    if (!column || typeof column.name !== 'string') return null
    const key = typeof column.id === 'string' ? column.id : column.name
    if (declared.has(key)) return null
    declared.set(key, column)
  }
  const keys = [...new Set([...declared.keys(), ...rows.flatMap((row) => Object.keys(row!))])]
  if (keys.length > 12 || (rows.length && !keys.length)) return null
  const lines = [`${copy.title} — ${sources.join(', ')}`, '']
  if (result.operation === 'statistics') {
    const method = request?.method
    if (typeof method !== 'string' || !Object.hasOwn(statisticFields, method) || !summary)
      return null
    for (const key of statisticFields[method]!) {
      if (!Object.hasOwn(summary, key)) return null
      const statistic = summary[key]
      const quantity = record(statistic)
      const fraction = record(quantity?.exactRational)
      const value =
        quantity && fraction
          ? text(
              String(quantity.value) +
                ' (' +
                String(fraction.numerator) +
                '/' +
                String(fraction.denominator) +
                ')',
            )
          : text(statistic)
      if (value === null) return null
      lines.push(`- ${key}: ${value}`)
    }
    lines.push('')
  }
  if (rows.length) {
    const headers = keys.map((key) => {
      const column = declared.get(key)
      const unit = typeof column?.unit === 'string' && column.unit ? ` (${column.unit})` : ''
      return text((column?.name ?? key) + unit)
    })
    if (headers.some((header) => header === null)) return null
    lines.push(`| ${headers.join(' | ')} |`, `| ${keys.map(() => '---').join(' | ')} |`)
    for (const row of rows) {
      const values = keys.map((key) => (Object.hasOwn(row!, key) ? text(row![key]) : '—'))
      if (values.some((value) => value === null)) return null
      lines.push(`| ${values.join(' | ')} |`)
    }
  } else if (result.operation !== 'statistics') lines.push(copy.empty)
  for (const c of columns) {
    if (c?.operation !== 'count' && c?.operation !== 'count-distinct') continue
    const label = text(c.name),
      field = text(c.sourceColumn ?? '')
    if (label === null || field === null) return null
    const description =
      c.operation === 'count-distinct' ? copy.distinct : field ? copy.nonblank : copy.rowCount
    lines.push(format(description, { label, field }))
  }
  lines.push('')
  if (rows.length < result.totalResultRows || result.outputTruncated === true)
    lines.push(
      format(summary?.totalResultRowsExact === false ? copy.lowerBound : copy.partial, {
        shown: rows.length,
        total: result.totalResultRows,
        omitted: result.totalResultRows - rows.length,
      }),
    )
  if (result.operation === 'worksheet-count') lines.push(copy.rangePolicy)
  const population = record(result.population)
  if (integer(population?.matchedRows))
    lines.push(format(copy.records, { n: population.matchedRows }))
  if (/one source data record|structural/i.test(JSON.stringify(population)))
    lines.push(copy.structural)
  if (Array.isArray(request?.filters) && request.filters.length) {
    const filters = text(request.filters, 2000)
    if (filters === null) return null
    lines.push(`${copy.filters}: ${filters}`)
  }
  if (!Array.isArray(result.warnings) || result.warnings.length > 8) return null
  if (result.warnings.length) {
    lines.push('', `${copy.warnings}:`)
    for (const warning of result.warnings) {
      if (typeof warning !== 'string') return null
      const escaped = text(warning)
      if (escaped === null) return null
      lines.push(`- ${escaped}`)
    }
  }
  lines.push('', `${copy.receipt}: ${result.id}`)
  const rendered = lines.join('\n')
  return rendered.length <= 16000 ? rendered : null
}
