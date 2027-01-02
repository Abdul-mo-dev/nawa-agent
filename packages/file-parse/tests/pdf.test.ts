import { describe, expect, it } from 'vitest'
import { parseFileToRag, parseFileToText } from '../src/index'
import { pdfToText } from '../src/pdf'
import { layoutBlocks } from '../src/pdf-layout'
import { buildPdfFixture, writeFixture } from './helpers/fixtures'

describe('parseFileToText: pdf', () => {
  it('extracts page text via pdfjs', async () => {
    const path = writeFixture('doc.pdf', buildPdfFixture('Hello PDF parsing'))
    const result = await parseFileToText(path)
    expect(result.ok).toBe(true)
    expect(result.kind).toBe('text')
    expect(result.text).toContain('Hello PDF parsing')
  })

  it('fails gracefully on a corrupt pdf', async () => {
    const path = writeFixture('broken.pdf', Buffer.from('%PDF-1.4 garbage'))
    const result = await parseFileToText(path)
    expect(result.ok).toBe(false)
    expect(result.error).toBeTruthy()
  })

  // pdf.js scans the first 1024 bytes for %PDF-, and real-world fetches often
  // leave junk in front of it (HTTP header remnants, a stray CRLF). Sniffing
  // only bytes 0..3 rejected those files outright.
  it('accepts a pdf whose header follows leading junk', async () => {
    const junk = Buffer.from('\r\n\r\nGARBAGE-HEADER\n', 'utf8')
    const path = writeFixture(
      'junk.pdf',
      Buffer.concat([junk, Buffer.from(buildPdfFixture('Hello junk'))]),
    )
    const result = await parseFileToText(path)
    expect(result.ok).toBe(true)
    expect(result.text).toContain('Hello junk')
  })
  it('indexes local OCR text on a page with no PDF text layer and preserves its page citation', async () => {
    const path = writeFixture('scan.pdf', buildPdfFixture(''))
    const result = await parseFileToRag(path, {
      pdfPages: async (_bytes, pages) => {
        expect(pages).toEqual([1])
        return new Map([[1, 'Recognized invoice number 12345']])
      },
    })
    expect(result.blocks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          page: 1,
          text: expect.stringContaining('Recognized invoice number 12345'),
        }),
      ]),
    )
    expect(result.warnings.join(' ')).toContain('Local OCR recovered text on pages: 1')
  })
})

describe('pdfToText: item spacing', () => {
  it('orders stable columns independently and preserves aligned numeric rows', () => {
    const lines = (right: string[]) =>
      right
        .flatMap((value, i) =>
          ['Left ' + i, value].map((str, j) => ({
            str,
            dir: 'ltr',
            height: 10,
            width: 50,
            transform: [10, 0, 0, 10, 20 + j * 120, 100 - i * 14],
          })),
        )
        .reverse()
    const columns = layoutBlocks(lines(['North', 'South', 'East']))!
    expect(columns.map((b) => b.text)).toEqual(['Left 0\nLeft 1\nLeft 2', 'North\nSouth\nEast'])
    const rows = layoutBlocks(lines(['Revenue', '120', '240']))!
    expect(rows[2]).toMatchObject({
      kind: 'row',
      text: 'Left 2 | 240',
      context: 'Possible headers: Left 0 | Revenue',
    })
    expect(layoutBlocks(lines(['a', 'b']))).toBeUndefined()
  })
  const fixtureWithStream = (stream: string): Uint8Array => {
    const placeholder = 'BT /F1 24 Tf 72 720 Td (PLACEHOLDER) Tj ET'
    const src = new TextDecoder().decode(buildPdfFixture('PLACEHOLDER'))
    return new TextEncoder().encode(
      src
        .replace(placeholder, stream)
        .replace(`/Length ${placeholder.length}`, `/Length ${stream.length}`),
    )
  }

  // pdf.js only inserts a fake space when the next run advances to the right;
  // a run drawn to the left of the previous one on the same baseline was glued.
  it('separates same-line runs that are not adjacent horizontally', async () => {
    const text = await pdfToText(
      fixtureWithStream(
        'BT /F1 24 Tf 300 720 Td (World) Tj ET BT /F1 24 Tf 72 720 Td (Hello) Tj ET',
      ),
    )
    expect(text).toBe('World Hello')
  })

  it('keeps adjacent runs glued and does not double existing spaces', async () => {
    const glued = await pdfToText(fixtureWithStream('BT /F1 24 Tf 72 720 Td [(Hel) (lo)] TJ ET'))
    expect(glued).toBe('Hello')
    const spaced = await pdfToText(
      fixtureWithStream(
        'BT /F1 24 Tf 72 720 Td (Hello) Tj ET BT /F1 24 Tf 300 720 Td (World) Tj ET',
      ),
    )
    expect(spaced).toBe('Hello World')
  })

  it('breaks the line when the baseline changes', async () => {
    const text = await pdfToText(
      fixtureWithStream(
        'BT /F1 24 Tf 72 720 Td (Hello) Tj ET BT /F1 24 Tf 72 690 Td (World) Tj ET',
      ),
    )
    expect(text).toBe('Hello\nWorld')
  })
})
