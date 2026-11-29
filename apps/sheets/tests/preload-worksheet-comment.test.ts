import { describe, expect, it } from 'vitest'
import { parseWorksheetComment } from '../src/preload/worksheet-comment'

describe('worksheet comments across the preload boundary', () => {
  it('keeps a picture-only note and drops internal media paths', () => {
    expect(
      parseWorksheetComment({
        row: 5,
        column: 3,
        author: '',
        text: '',
        image: { id: 'note-picture-1', mediaPath: 'private/path' },
      }),
    ).toEqual({ row: 5, column: 3, author: '', text: '', image: { id: 'note-picture-1' } })
  })
  it('keeps the root identity, resolved state and replies of a thread', () => {
    const root = {
      id: 'one',
      personId: 'p1',
      author: 'Ada',
      dT: '2026-10-31T00:00:00Z',
      text: 'Review',
    }
    const input = {
      row: 0,
      column: 0,
      author: 'Ada',
      text: 'Review',
      thread: { ...root, done: true, replies: [{ ...root, id: 'two', text: 'Done' }] },
    }
    expect(parseWorksheetComment(input)).toEqual(input)
  })
  it('rejects malformed note media', () => {
    expect(() =>
      parseWorksheetComment({ row: 0, column: 0, author: '', text: '', image: { id: 5 } }),
    ).toThrow('Invalid note picture')
  })
})
