import type { CellScalar } from '@nawa/xlsx-gateway/domain/workbook.types'

export interface AggregateFilter {
  /** Zero-based worksheet column, resolved from the live header or an explicit letter. */
  readonly column: number
  readonly op: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'is-empty' | 'not-empty'
  readonly type: 'text' | 'number' | 'date'
  readonly value?: CellScalar
}
const DAY_MS = 86_400_000

function decimal(value: CellScalar): { coefficient: bigint; scale: number } {
  if (typeof value !== 'string' && typeof value !== 'number')
    throw new Error('A numeric filter encountered a non-numeric value.')
  if (
    typeof value === 'number' &&
    (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
  )
    throw new Error(
      'A numeric value exceeds safe source precision; use an exact source representation.',
    )
  const text = String(value).trim()
  if (text.length > 512) throw new Error('Numeric filter precision exceeds the supported limit.')
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(text)
  if (!match || !(match[2] || match[3]))
    throw new Error(
      'A numeric filter encountered a non-numeric value; resolve its type before counting.',
    )
  const exponent = Number(match[4] ?? 0)
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1024)
    throw new Error('Numeric filter exponent exceeds the supported limit.')
  return {
    coefficient: BigInt((match[1] === '-' ? '-' : '') + ((match[2] ?? '') + (match[3] ?? ''))),
    scale: (match[3]?.length ?? 0) - exponent,
  }
}

function compareDecimals(
  left: ReturnType<typeof decimal>,
  right: ReturnType<typeof decimal>,
): number {
  const scale = Math.max(left.scale, right.scale)
  const a = left.coefficient * 10n ** BigInt(scale - left.scale)
  const b = right.coefficient * 10n ** BigInt(scale - right.scale)
  return a === b ? 0 : a < b ? -1 : 1
}

/** ISO calendar dates/timestamps only: display formats and host locale never choose the interpretation. */
export function dateSerial(value: CellScalar, date1904: boolean): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value < 0 || value >= (date1904 ? 2_957_004 : 2_958_466))
      throw new Error('Date serial is outside the supported Excel calendar.')
    return value
  }
  if (typeof value !== 'string')
    throw new Error('A date filter requires ISO dates or numeric Excel serials.')
  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(
      value.trim(),
    )
  if (!match)
    throw new Error(
      'A date filter encountered a non-ISO date. Read the actual field and resolve ambiguous dates before counting.',
    )
  const year = Number(match[1]),
    month = Number(match[2]),
    day = Number(match[3])
  const hours = Number(match[4] ?? 0),
    minutes = Number(match[5] ?? 0),
    seconds = Number(match[6] ?? 0)
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(hours, minutes, seconds, Number(match[7] ?? 0) * 1000)
  if (
    year < 1 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    hours > 23 ||
    minutes > 59 ||
    seconds > 59
  )
    throw new Error('Invalid ISO calendar date in an aggregate filter.')
  let stamp = date.getTime()
  const zone = match[8]
  if (zone && zone !== 'Z') {
    const zoneHours = Number(zone.slice(1, 3)),
      zoneMinutes = Number(zone.slice(4))
    if (zoneHours > 23 || zoneMinutes > 59) throw new Error('Invalid ISO date timezone.')
    stamp -= (zone[0] === '+' ? 1 : -1) * (zoneHours * 60 + zoneMinutes) * 60_000
  }
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31)
  return (stamp - epoch) / DAY_MS + (!date1904 && stamp >= Date.UTC(1900, 2, 1) ? 1 : 0)
}

export function aggregateFilterPredicate(
  filter: AggregateFilter,
  date1904: boolean,
): (value: CellScalar) => boolean {
  const scalar = (value: CellScalar): string | number => {
    if (filter.type === 'date') return dateSerial(value, date1904)
    return String(value)
  }
  if (filter.op === 'is-empty') return (value) => value === null || value === ''
  if (filter.op === 'not-empty') return (value) => value !== null && value !== ''
  if (filter.value === undefined || filter.value === null || filter.value === '')
    throw new Error(
      'Comparison filters require a non-empty value; use is-empty/not-empty for blanks.',
    )
  if (filter.op === 'contains' && filter.type !== 'text')
    throw new Error('contains requires a text filter.')
  const expected = scalar(filter.value)
  const exactExpected = filter.type === 'number' ? decimal(filter.value) : null
  return (value) => {
    if (value === null || value === '') return false
    const actual = scalar(value)
    const order = exactExpected
      ? compareDecimals(decimal(value), exactExpected)
      : actual === expected
        ? 0
        : actual < expected
          ? -1
          : 1
    switch (filter.op) {
      case 'eq':
        return order === 0
      case 'ne':
        return order !== 0
      case 'gt':
        return order > 0
      case 'gte':
        return order >= 0
      case 'lt':
        return order < 0
      case 'lte':
        return order <= 0
      case 'contains':
        return String(actual).includes(String(expected))
      default:
        throw new Error('Unknown aggregate comparison operator.')
    }
  }
}
