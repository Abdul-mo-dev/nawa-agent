// Modified for Nawa: streamed XML fidelity, namespace/chunk handling and refusal limits.
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { xlsxXmlNodes } from '../src/xlsx-xml-stream'

async function nodes(xml: string, path = 'sheet.xml') {
  const zip = new JSZip()
  zip.file(path, xml)
  const reopened = await JSZip.loadAsync(
    await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }),
  )
  const values = []
  for await (const node of xlsxXmlNodes(reopened, path, { row: 'sheetData' })) values.push(node)
  return values
}
describe('streamed workbook XML', () => {
  it('keeps hostile element names as local data without changing object prototypes', async () => {
    const result = await nodes(
      '<worksheet><sheetData><row><__proto__><polluted>yes</polluted></__proto__><c><v>safe</v></c></row></sheetData></worksheet>',
    )
    expect(Object.getPrototypeOf(result[0]!.value)).toBeNull()
    expect(Object.hasOwn(result[0]!.value, '__proto__')).toBe(true)
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined()
  })
  it('preserves CDATA, entities, Unicode and whitespace while ignoring fake rows in comments', async () => {
    const text = ' 日本語 & العربية '.repeat(2_000)
    const result = await nodes(
      `<x:worksheet xmlns:x="urn:test"><x:sheetData><!-- <x:row><x:c><x:v>fake</x:v></x:c></x:row> --><x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t><![CDATA[${text}</x:row><x:row>]]></x:t></x:is></x:c><x:c r="B1"><x:v>A&amp;B</x:v></x:c></x:row><x:row r="2"/></x:sheetData></x:worksheet>`,
    )
    expect(result).toHaveLength(2)
    const cells = result[0]!.value.c as {
      is?: { t: { '#text': string } }
      v?: { '#text': string }
    }[]
    expect(cells[0]!.is!.t['#text']).toBe(text + '</x:row><x:row>')
    expect(cells[1]!.v!['#text']).toBe('A&B')
    expect(result[1]!.value['@_r']).toBe('2')
  })
  it('discards an incomplete final row under a byte budget', async () => {
    const xml =
      '<worksheet><sheetData><row r="1"><c><v>first</v></c></row><row r="2"><c><v>' +
      'long'.repeat(20_000) +
      '</v></c></row></sheetData></worksheet>'
    const zip = new JSZip()
    zip.file('sheet.xml', xml)
    const result = []
    for await (const node of xlsxXmlNodes(zip, 'sheet.xml', { row: 'sheetData' }, 1_024))
      result.push(node)
    expect(result).toHaveLength(1)
    expect(result[0]!.value['@_r']).toBe('1')
  })
  it('handles missing optional parts and rejects malformed XML, DTDs and excessive nesting', async () => {
    const result = []
    for await (const node of xlsxXmlNodes(new JSZip(), 'missing.xml', { row: 'sheetData' }))
      result.push(node)
    expect(result).toEqual([])
    await expect(nodes('<worksheet><sheetData><row></sheetData>')).rejects.toThrow()
    await expect(nodes('<!DOCTYPE worksheet [<!ENTITY a "value">]><worksheet/>')).rejects.toThrow(
      /DTD/,
    )
    await expect(nodes('<n>'.repeat(129) + '</n>'.repeat(129))).rejects.toThrow(/nesting/)
  })
})
