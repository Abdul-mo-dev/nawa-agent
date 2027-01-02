import JSZip from 'jszip'
import { expect, it, vi } from 'vitest'
import { parseFileToRag } from '../src/index'
import {
  buildDocxFixture,
  buildPptxFixture,
  buildXlsxFixture,
  TINY_PNG_BASE64,
  writeFixture,
} from './helpers/fixtures'

it('reads macro-enabled and template OOXML variants with the same structural parser', async () => {
  const presentation = async () => {
    const zip = await JSZip.loadAsync(await buildPptxFixture())
    zip.file(
      'ppt/presentation.xml',
      '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>',
    )
    zip.file(
      'ppt/_rels/presentation.xml.rels',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>',
    )
    return zip.generateAsync({ type: 'uint8array' })
  }
  for (const [extensions, build] of [
    [['docm', 'dotx', 'dotm'], buildDocxFixture],
    [['xltx', 'xltm'], buildXlsxFixture],
    [['pptm', 'ppsx', 'ppsm'], presentation],
  ] as const) {
    const bytes = await build()
    for (const extension of extensions) {
      const result = await parseFileToRag(writeFixture(`variant.${extension}`, bytes))
      expect(result.format).toBe(extension)
      expect(result.blocks.length).toBeGreaterThan(0)
    }
  }
})

it('joins sparse chart caches by index, follows SmartArt edges and skips orphan graphics', async () => {
  const zip = await JSZip.loadAsync(await buildDocxFixture())
  zip.file(
    'word/_rels/document.xml.rels',
    `<Relationships>
    <Relationship Id="c1" Type="urn:office/chart" Target="charts/chart1.xml"/>
    <Relationship Id="d1" Type="urn:office/diagramData" Target="diagrams/data1.xml"/>
    </Relationships>`,
  )
  zip.file(
    'word/charts/chart1.xml',
    `<chart><ser><tx><v>Income</v></tx>
    <cat><pt idx="0"><v>Jan</v></pt><pt idx="2"><v>Mar</v></pt></cat>
    <val><pt idx="2"><v>27</v></pt></val></ser></chart>`,
  )
  zip.file(
    'word/diagrams/data1.xml',
    `<dataModel><pt modelId="a"><t>Review</t></pt>
    <pt modelId="b"><t>Publish</t></pt><cxn srcId="a" destId="b"/></dataModel>`,
  )
  zip.file('word/diagrams/data2.xml', '<dataModel><pt modelId="z"><t>Orphan</t></pt></dataModel>')
  const path = writeFixture('graphics.docx', await zip.generateAsync({ type: 'uint8array' }))
  const { blocks } = await parseFileToRag(path)
  expect(blocks.some((b) => b.text === 'Mar | 27' && b.headings.includes('Income'))).toBe(true)
  expect(blocks.some((b) => b.text.includes('Review → Publish'))).toBe(true)
  expect(blocks.some((b) => b.text.includes('Orphan'))).toBe(false)
})

it('indexes OCR text from referenced Office images without indexing orphan archive entries', async () => {
  const zip = await JSZip.loadAsync(await buildDocxFixture())
  zip.file('word/media/image1.png', Buffer.from(TINY_PNG_BASE64, 'base64'))
  zip.file('word/media/orphan.png', Buffer.from(TINY_PNG_BASE64, 'base64'))
  zip.file(
    'word/_rels/document.xml.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>' +
      '</Relationships>',
  )
  const path = writeFixture('image-report.docx', await zip.generateAsync({ type: 'uint8array' }))
  const recognize = vi.fn(async () => 'Recognized image reference 12345')
  const result = await parseFileToRag(path, { image: recognize })
  expect(recognize).toHaveBeenCalledOnce()
  expect(result.blocks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        text: 'Recognized image reference 12345',
        locator: expect.stringContaining('word/media/image1.png'),
      }),
    ]),
  )
  expect(result.blocks.some((block) => block.locator.includes('orphan.png'))).toBe(false)
  const describe = vi.fn(async () => 'An ascending green line')
  const enhanced = await parseFileToRag(path, { image: recognize, describe })
  expect(describe).toHaveBeenCalledOnce()
  expect(
    enhanced.blocks.some(
      (b) => b.text.includes('AI-generated') && b.text.includes('ascending green'),
    ),
  ).toBe(true)
  const plain = writeFixture('chart.png', Buffer.from(TINY_PNG_BASE64, 'base64'))
  const described = await parseFileToRag(plain, { image: async () => null, describe })
  expect(described.blocks[0]?.locator).toBe('local vision model')
  expect(described.partial).toBe(true)
  expect(result.partial).toBe(true)
})
