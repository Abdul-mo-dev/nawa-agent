import { expect, it } from 'vitest'
import { PDFDocument, PDFHexString, PDFName } from 'pdf-lib'
import { applySaveRequest, readStaticFormFills } from '../src/main/save-pdf'
import type { StaticFormFillRecord } from '../src/shared/ipc'

it('loads legacy PDF form metadata and keeps cleared values cleared after saving', async () => {
  const document = await PDFDocument.create()
  document.addPage([100, 100])
  const fills: StaticFormFillRecord[] = [
    { id: 'old-fill', kind: 'check', pageIndex: 0, rect: [1, 2, 3, 4] },
  ]
  document.catalog.set(
    PDFName.of('GenOfficeStaticFormFills'),
    PDFHexString.fromText(JSON.stringify(fills)),
  )
  const bytes = await document.save({ useObjectStreams: false })
  expect(await readStaticFormFills(bytes)).toEqual(fills)

  for (const staticFormFills of [fills, []]) {
    const saved = await applySaveRequest(bytes, {
      path: '/tmp/branding.pdf',
      markups: [],
      drawings: [],
      formValues: [],
      stamps: [],
      staticFormFills,
    })
    expect(await readStaticFormFills(saved.bytes)).toEqual(staticFormFills)
    const reopened = await PDFDocument.load(saved.bytes)
    expect(reopened.catalog.has(PDFName.of('GenOfficeStaticFormFills'))).toBe(false)
  }
})
