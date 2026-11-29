import { expect, it } from 'vitest'
import {
  aggregateFilterPredicate,
  dateSerial,
  type AggregateFilter,
} from '../src/renderer/ai/aggregate-filters'

const predicate = (
  op: AggregateFilter['op'],
  value?: AggregateFilter['value'],
  type: AggregateFilter['type'] = 'text',
) =>
  aggregateFilterPredicate(
    { column: 0, op, type, ...(value === undefined ? {} : { value }) },
    false,
  )

it('uses typed numeric comparisons instead of lexicographic text ordering', () => {
  expect(predicate('gt', '9', 'number')('10')).toBe(true)
  expect(predicate('lte', 10, 'number')(10)).toBe(true)
  expect(predicate('lt', 10, 'number')(11)).toBe(false)
  expect(() => predicate('gte', 1, 'number')('unknown')).toThrow('non-numeric')
  expect(predicate('gt', '9007199254740992', 'number')('9007199254740993')).toBe(true)
  expect(predicate('lt', '0.123456789123456789', 'number')('0.123456789123456788')).toBe(true)
  expect(predicate('eq', '1000', 'number')('1e3')).toBe(true)
  expect(() => predicate('gte', '1e999999', 'number')).toThrow('exponent')
  expect(() => predicate('eq', '9007199254740993', 'number')(Number('9007199254740993'))).toThrow(
    'precision',
  )
})

it('supports text equality, inequality, contains and explicit blank policies', () => {
  expect(predicate('eq', 'Ready')('Ready')).toBe(true)
  expect(predicate('ne', 'Ready')('Pending')).toBe(true)
  expect(predicate('contains', 'sku')('sku-123')).toBe(true)
  expect(predicate('eq', 'ready')('Ready')).toBe(false)
  expect(predicate('ne', 'Ready')(null)).toBe(false)
  expect(predicate('is-empty')(null)).toBe(true)
  expect(predicate('is-empty')('')).toBe(true)
  expect(predicate('not-empty')(0)).toBe(true)
  expect(predicate('not-empty')(false)).toBe(true)
  expect(() => predicate('eq')).toThrow('non-empty value')
  expect(() => predicate('contains', 1, 'number')).toThrow('text filter')
})

it.each([false, true])(
  'compares ISO text, timestamps and Excel serial dates with the %s epoch',
  (date1904) => {
    const start = aggregateFilterPredicate(
      { column: 2, op: 'gte', type: 'date', value: '2041-11-01' },
      date1904,
    )
    const end = aggregateFilterPredicate(
      { column: 2, op: 'lt', type: 'date', value: '2041-12-01' },
      date1904,
    )
    for (const date of ['2041-11-01', '2041-11-30T23:59:59.999', '2041-11-15T00:00:00Z']) {
      expect(start(date) && end(date)).toBe(true)
      expect(start(dateSerial(date, date1904)) && end(dateSerial(date, date1904))).toBe(true)
    }
    expect(end('2041-12-01')).toBe(false)
    expect(start('2041-10-31')).toBe(false)
    expect(dateSerial('2041-11-01T01:00:00+01:00', date1904)).toBe(
      dateSerial('2041-11-01T00:00:00Z', date1904),
    )
  },
)

it('preserves Excel epoch boundaries and the 1900 leap-day offset', () => {
  expect(dateSerial('1900-01-01', false)).toBe(1)
  expect(dateSerial('1900-02-28', false)).toBe(59)
  expect(dateSerial('1900-03-01', false)).toBe(61)
  expect(dateSerial('1904-01-01', true)).toBe(0)
  expect(dateSerial('2041-11-01', false) - dateSerial('2041-11-01', true)).toBe(1462)
})

it.each([
  '2041-02-29',
  '2041-13-01',
  '2041-11-31',
  '11/12/2041',
  'text',
  '2041-11-01T24:00:00',
  '2041-11-01T01:00:00+99:00',
])('rejects invalid or ambiguous dates %s instead of reporting a false zero', (value) => {
  expect(() => predicate('gte', '2041-11-01', 'date')(value)).toThrow()
})
