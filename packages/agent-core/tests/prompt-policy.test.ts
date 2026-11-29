import { expect, it } from 'vitest'
import { promptExcerpt } from '../src/prompt-policy'

it('preserves complete input and labels omitted reference material', () => {
  expect(promptExcerpt('complete', 8, 'Source')).toBe('complete')
  expect(promptExcerpt('first followed by more', 5, 'Source')).toBe(
    'first\n[Source truncated; remaining input omitted, not verified.]',
  )
})

it('does not split a Unicode surrogate pair at the input boundary', () => {
  expect(promptExcerpt('a😀z', 2, 'Plan')).toBe(
    'a\n[Plan truncated; remaining input omitted, not verified.]',
  )
})

it.each([0, -1, 1.5, Infinity])('rejects invalid excerpt bounds: %s', (limit) => {
  expect(() => promptExcerpt('source', limit, 'Source')).toThrow('Invalid prompt excerpt limit')
})
