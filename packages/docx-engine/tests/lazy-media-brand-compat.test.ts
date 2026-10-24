import { expect, it } from 'vitest'
import { lazyMediaHashOf, parseLazyMediaUrl } from '../src/lazy-media'

it('keeps media in previously saved recovery snapshots readable', () => {
  const hash = 'a'.repeat(64)
  expect(lazyMediaHashOf(new TextEncoder().encode(`GENOFFICE-LAZY-MEDIA\n${hash}\n`))).toBe(hash)
  expect(parseLazyMediaUrl(`genoffice-docx-media://${hash}/word/media/image1.png`)).toEqual({
    hash,
    partPath: 'word/media/image1.png',
  })
})
