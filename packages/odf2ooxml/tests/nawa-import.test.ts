import { odfLengthToEmu } from '../src/units'
import JSZip from 'jszip'
import { expect, it } from 'vitest'
import { convertOdpToPptx, convertOdtToDocx } from '../src'
import { odfFixture } from './fixture'

it('normalizes namespace aliases and preserves mixed inline content', async () => {
  const zip = await JSZip.loadAsync(await odfFixture('ott'))
  const xml = (await zip.file('content.xml')!.async('string'))
    .replace(/(<\/?| )office:/g, '$1o:')
    .replaceAll('xmlns:office=', 'xmlns:o=')
    .replace(/(<\/?| )text:/g, '$1t:')
    .replaceAll('xmlns:text=', 'xmlns:t=')
  zip.file('content.xml', xml)
  const output = await convertOdtToDocx(await zip.generateAsync({ type: 'uint8array' }))
  const doc = await JSZip.loadAsync(output.docx)
  const text = await doc.file('word/document.xml')!.async('string')
  expect(text).toContain('Template report')
  expect(text).toContain('Bold content')
  expect(output.dropped).toContainEqual({ what: 'footnotes', count: 1 })
})

it('retains text from common presentation shapes and reports simplified geometry', async () => {
  const result = await convertOdpToPptx(await odfFixture('otp'))
  const zip = await JSZip.loadAsync(result.pptx)
  const slide = await zip.file('ppt/slides/slide1.xml')!.async('string')
  expect(slide).toContain('Template presentation')
  expect(slide).toContain('Shape text preserved')
  expect(result.dropped).toContainEqual({ what: 'shape-formatting', count: 1 })
  expect(result.dropped).toContainEqual({ what: 'notes', count: 1 })
})

it('expands repeated document table rows without dropping their text', async () => {
  const bytes = await odfFixture(
    'odt',
    '<table:table><table:table-column/><table:table-row table:number-rows-repeated="3"><table:table-cell><text:p>Repeated row</text:p></table:table-cell></table:table-row></table:table>',
  )
  const result = await convertOdtToDocx(bytes)
  const zip = await JSZip.loadAsync(result.docx)
  expect(
    (await zip.file('word/document.xml')!.async('string')).match(/Repeated row/g),
  ).toHaveLength(3)
})

it.each([
  '<table:table><table:table-column/><table:table-row><table:table-cell table:number-rows-spanned="999999999"><text:p>x</text:p></table:table-cell></table:table-row></table:table>',
  '<table:table><table:table-row table:number-rows-repeated="999999999"/></table:table>',
  '<text:p><text:s text:c="999999999"/></text:p>',
  '<text:p><text:s text:c="-1"/></text:p>',
])('refuses dimension/text expansion beyond its budget', async (body) => {
  await expect(convertOdtToDocx(await odfFixture('odt', body))).rejects.toThrow('unreadable')
})

it.each([
  '<text:p>unclosed',
  '<!DOCTYPE x [<!ENTITY a "secret">]><text:p>&a;</text:p>',
  '<text:section>'.repeat(70) + '</text:section>'.repeat(70),
])('refuses malformed, entity-bearing or over-deep XML', async (body) => {
  await expect(convertOdtToDocx(await odfFixture('odt', body))).rejects.toThrow('unreadable')
})

it('refuses overflowing coordinates while retaining normal unit conversions', () => {
  expect(odfLengthToEmu('9'.repeat(308) + 'in')).toBeNull()
  expect(odfLengthToEmu('999999999999cm')).toBeNull()
  expect(odfLengthToEmu('2.5cm')).toBe(900000)
})
