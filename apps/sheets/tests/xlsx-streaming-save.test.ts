// Modified for Nawa: product branding and upgrade compatibility.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import JSZip from 'jszip'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { ArchiveEntry } from '@nawa/xlsx-gateway/gateway/xlsx-package-io'
import {
  assertManifestPreserved,
  saveWorkbookViaSidecar,
} from '@nawa/xlsx-gateway/gateway/xlsx-package-io'
import { XlsxSidecarClient } from '../src/main/xlsx-sidecar-client'
import { workbookRangeResultSchema } from '../src/shared/desktop-api'
import { buildEditFixture } from './fixture-builder'

describe('saveWorkbookViaSidecar', () => {
  let directory: string
  let client: XlsxSidecarClient

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'xlsx-streaming-save-'))
    client = new XlsxSidecarClient(sidecarBinaryPath())
  })

  afterAll(async () => {
    client.stop()
    await rm(directory, { recursive: true, force: true })
  })

  it('saves a cell edit while raw-copying every untouched entry byte-for-byte', async () => {
    const sourcePath = join(directory, 'source.xlsx')
    const targetPath = join(directory, 'saved.xlsx')
    const sourceBuffer = await buildEditFixture()
    await writeFile(sourcePath, sourceBuffer)

    const result = await saveWorkbookViaSidecar({
      client,
      sourcePath,
      targetPath,
      edits: [
        {
          sheetName: 'Data',
          row: 0,
          column: 0,
          writeValue: true,
          cell: { value: 'World' },
        },
      ],
    })

    expect(result.touchedEntries).toEqual(['xl/workbook.xml', 'xl/worksheets/sheet1.xml'])
    expect(result.removedEntries).toEqual([])
    expect(result.addedEntries).toEqual([])

    const sourceZip = await JSZip.loadAsync(sourceBuffer)
    const savedZip = await JSZip.loadAsync(await readFile(targetPath))
    expect(Object.keys(savedZip.files).sort()).toEqual(Object.keys(sourceZip.files).sort())

    const savedSheet = await savedZip.file('xl/worksheets/sheet1.xml')?.async('text')
    expect(savedSheet).toContain('<is><t xml:space="preserve">World</t></is>')
    const savedWorkbook = await savedZip.file('xl/workbook.xml')?.async('text')
    expect(savedWorkbook).toContain('fullCalcOnLoad="1"')

    for (const path of Object.keys(sourceZip.files)) {
      if (sourceZip.files[path]?.dir) continue
      if (path === 'xl/worksheets/sheet1.xml' || path === 'xl/workbook.xml') continue
      const [sourceBytes, savedBytes] = await Promise.all([
        sourceZip.file(path)?.async('nodebuffer'),
        savedZip.file(path)?.async('nodebuffer'),
      ])
      expect(savedBytes?.equals(sourceBytes ?? Buffer.of())).toBe(true)
    }
  })

  it('reopens username table filters with their criteria and can broaden them without losing data', async () => {
    const sourcePath = join(directory, 'username-source.xlsx')
    const targetPath = join(directory, 'username-filtered.xlsx')
    const zip = await JSZip.loadAsync(await buildEditFixture())
    zip.file(
      'xl/worksheets/sheet1.xml',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<dimension ref="A1:B4"/><sheetData>' +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Username</t></is></c><c r="B1" t="inlineStr"><is><t>Date</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>alice</t></is></c><c r="B2"><v>46000</v></c></row>' +
        '<row r="3"><c r="A3" t="inlineStr"><is><t>bob</t></is></c><c r="B3"><v>46001</v></c></row>' +
        '<row r="4"><c r="A4" t="inlineStr"><is><t>alice</t></is></c><c r="B4"><v>46002</v></c></row>' +
        '</sheetData></worksheet>',
    )
    await writeFile(sourcePath, await zip.generateAsync({ type: 'nodebuffer' }))
    const range = { startRow: 0, endRow: 3, startColumn: 0, endColumn: 1 }
    await saveWorkbookViaSidecar({
      client,
      sourcePath,
      targetPath,
      edits: [],
      tableAdditions: [
        {
          sheetName: 'Data',
          area: range,
          name: 'Users',
          columnNames: ['Username', 'Date'],
          bandedRows: true,
        },
      ],
      filterStates: [
        {
          sheetName: 'Data',
          filter: { range, columns: [{ colId: 0, values: ['alice'] }] },
          hiddenRows: [2],
          visibilityRange: range,
        },
      ],
    })

    const readSaved = async () => {
      const opened = (await client.open(targetPath)) as {
        sessionId: string
        sheets: { id: string; name: string }[]
      }
      try {
        const sheet = opened.sheets.find((candidate) => candidate.name === 'Data')!
        const read = async () =>
          workbookRangeResultSchema.parse(
            await client.readRange({ sessionId: opened.sessionId, sheetId: sheet.id, range }),
          )
        await expect.poll(async () => (await read()).indexingComplete).toBe(true)
        return await read()
      } finally {
        await client.close(opened.sessionId)
      }
    }
    const filtered = await readSaved()
    expect(filtered.autoFilter).toEqual(range)
    expect(filtered.autoFilterColumns).toEqual([{ colId: 0, values: ['alice'] }])
    expect(filtered.rows).toContainEqual(expect.objectContaining({ row: 2, hidden: true }))
    expect(filtered.cells.filter((cell) => cell.column === 0).map((cell) => cell.value)).toEqual([
      'Username',
      'alice',
      'bob',
      'alice',
    ])

    await saveWorkbookViaSidecar({
      client,
      sourcePath: targetPath,
      targetPath,
      edits: [],
      filterStates: [
        {
          sheetName: 'Data',
          filter: { range, columns: [{ colId: 0, values: ['alice', 'bob'] }] },
          hiddenRows: [],
          visibilityRange: range,
        },
      ],
    })
    const broadened = await readSaved()
    expect(broadened.autoFilterColumns).toEqual([{ colId: 0, values: ['alice', 'bob'] }])
    expect(broadened.rows.some((row) => row.hidden)).toBe(false)
    expect(broadened.cells).toEqual(filtered.cells)
  })

  it('reads, edits, and reopens mixed legacy and extended validations', async () => {
    const sourcePath = join(directory, 'extended-validation-source.xlsx')
    const targetPath = join(directory, 'extended-validation-saved.xlsx')
    const zip = await JSZip.loadAsync(await buildEditFixture())
    const sourceSheet = await zip.file('xl/worksheets/sheet1.xml')!.async('text')
    const unrelated = '<ext uri="nawa-test"><preserved/></ext>'
    zip.file(
      'xl/worksheets/sheet1.xml',
      sourceSheet.replace(
        '</worksheet>',
        '<dataValidations count="1"><dataValidation type="whole" sqref="B2:B5">' +
          '<formula1>1</formula1><formula2>9</formula2></dataValidation></dataValidations>' +
          '<extLst>' +
          unrelated +
          '<ext uri="{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}" ' +
          'xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main">' +
          '<x14:dataValidations xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main" count="1">' +
          '<x14:dataValidation type="list"><x14:formula1><xm:f>Data!$A$1:$A$2</xm:f></x14:formula1>' +
          '<xm:sqref>C2:C5</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst></worksheet>',
      ),
    )
    await writeFile(sourcePath, await zip.generateAsync({ type: 'nodebuffer' }))
    const readRules = async (path: string) => {
      const opened = (await client.open(path)) as {
        sessionId: string
        sheets: { id: string; name: string }[]
      }
      try {
        const read = async () =>
          workbookRangeResultSchema.parse(
            await client.readRange({
              sessionId: opened.sessionId,
              sheetId: opened.sheets.find((sheet) => sheet.name === 'Data')!.id,
              range: { startRow: 0, endRow: 4, startColumn: 0, endColumn: 2 },
            }),
          )
        await expect.poll(async () => (await read()).indexingComplete).toBe(true)
        return (await read()).dataValidations
      } finally {
        await client.close(opened.sessionId)
      }
    }
    const initial = await readRules(sourcePath)
    expect(initial).toHaveLength(2)
    expect(initial.find((rule) => rule.ruleType === 'list')).toMatchObject({
      formulas: ['Data!$A$1:$A$2'],
      ranges: [{ startRow: 1, endRow: 4, startColumn: 2, endColumn: 2 }],
    })
    await saveWorkbookViaSidecar({
      client,
      sourcePath,
      targetPath,
      edits: [],
      dvStates: [
        {
          sheetName: 'Data',
          rules: initial.map((rule) => ({
            ranges: rule.ranges,
            rule: {
              type: rule.ruleType,
              formula1: rule.ruleType === 'list' ? '=Data!$A$1:$A$3' : rule.formulas[0],
              formula2: rule.formulas[1],
              allowBlank: true,
            },
          })),
        },
      ],
    })
    const reopened = await readRules(targetPath)
    expect(reopened).toHaveLength(2)
    expect(reopened.find((rule) => rule.ruleType === 'list')).toMatchObject({
      formulas: ['Data!$A$1:$A$3'],
      ranges: initial.find((rule) => rule.ruleType === 'list')!.ranges,
      allowBlank: true,
    })
    expect(reopened.find((rule) => rule.ruleType === 'whole')?.formulas).toEqual(['1', '9'])
    const saved = await JSZip.loadAsync(await readFile(targetPath))
    expect(await saved.file('xl/worksheets/sheet1.xml')!.async('text')).toContain(unrelated)
    expect(await readFile(sourcePath)).toEqual(await zip.generateAsync({ type: 'nodebuffer' }))
  })

  it('reopens its own output: a second edit chains on the saved file', async () => {
    const firstPath = join(directory, 'chain-1.xlsx')
    const secondPath = join(directory, 'chain-2.xlsx')
    await writeFile(firstPath, await buildEditFixture())

    await saveWorkbookViaSidecar({
      client,
      sourcePath: firstPath,
      targetPath: secondPath,
      edits: [{ sheetName: 'Data', row: 4, column: 0, writeValue: true, cell: { value: 41 } }],
    })
    await saveWorkbookViaSidecar({
      client,
      sourcePath: secondPath,
      targetPath: secondPath,
      edits: [{ sheetName: 'Data', row: 5, column: 0, writeValue: true, cell: { value: 42 } }],
    })

    const savedZip = await JSZip.loadAsync(await readFile(secondPath))
    const sheet = await savedZip.file('xl/worksheets/sheet1.xml')?.async('text')
    expect(sheet).toContain('<c r="A5"><v>41</v></c>')
    expect(sheet).toContain('<c r="A6"><v>42</v></c>')
  })

  it('saves and edits an Excel template, then converts its package type back to a workbook', async () => {
    const sourcePath = join(directory, 'template-source.xlsx')
    const templatePath = join(directory, 'template.xltx')
    const workbookPath = join(directory, 'template-copy.xlsx')
    await writeFile(sourcePath, await buildEditFixture())
    const result = await saveWorkbookViaSidecar({
      client,
      sourcePath,
      targetPath: templatePath,
      edits: [],
    })
    expect(result.touchedEntries).toContain('[Content_Types].xml')
    const templateZip = await JSZip.loadAsync(await readFile(templatePath))
    expect(await templateZip.file('[Content_Types].xml')!.async('text')).toContain(
      'spreadsheetml.template.main+xml',
    )
    await saveWorkbookViaSidecar({
      client,
      sourcePath: templatePath,
      targetPath: workbookPath,
      edits: [
        {
          sheetName: 'Data',
          row: 0,
          column: 0,
          writeValue: true,
          cell: { value: 'Template edit' },
        },
      ],
    })
    const workbookZip = await JSZip.loadAsync(await readFile(workbookPath))
    expect(await workbookZip.file('[Content_Types].xml')!.async('text')).toContain(
      'spreadsheetml.sheet.main+xml',
    )
    expect(await workbookZip.file('xl/worksheets/sheet1.xml')!.async('text')).toContain(
      'Template edit',
    )
    const recoveryPath = join(directory, 'template-recovery.xlsx')
    await saveWorkbookViaSidecar({
      client,
      sourcePath: templatePath,
      targetPath: recoveryPath,
      edits: [],
      preservePackageType: true,
    })
    const recoveryZip = await JSZip.loadAsync(await readFile(recoveryPath))
    expect(await recoveryZip.file('[Content_Types].xml')!.async('text')).toContain(
      'spreadsheetml.template.main+xml',
    )
  })

  it('edits a macro-enabled template in place and saves a VBA-preserving workbook copy', async () => {
    const templatePath = join(directory, 'macro-template.xltm')
    const workbookPath = join(directory, 'macro-template-copy.xlsm')
    const original = await readFile(
      fileURLToPath(new URL('../../../test-files/xltm-chat/sample.xltm', import.meta.url)),
    )
    await writeFile(templatePath, original)
    const edit = {
      sheetName: 'Inventory',
      row: 0,
      column: 0,
      writeValue: true,
      cell: { value: 'Macro template edit' },
    }
    await saveWorkbookViaSidecar({
      client,
      sourcePath: templatePath,
      targetPath: templatePath,
      edits: [edit],
    })
    const template = await JSZip.loadAsync(await readFile(templatePath))
    expect(await template.file('[Content_Types].xml')!.async('text')).toContain(
      'application/vnd.ms-excel.template.macroEnabled.main+xml',
    )
    expect(await template.file('xl/vbaProject.bin')!.async('nodebuffer')).toEqual(
      await (await JSZip.loadAsync(original)).file('xl/vbaProject.bin')!.async('nodebuffer'),
    )
    await saveWorkbookViaSidecar({
      client,
      sourcePath: templatePath,
      targetPath: workbookPath,
      edits: [],
    })
    const workbook = await JSZip.loadAsync(await readFile(workbookPath))
    expect(await workbook.file('[Content_Types].xml')!.async('text')).toContain(
      'application/vnd.ms-excel.sheet.macroEnabled.main+xml',
    )
    expect(await workbook.file('xl/vbaProject.bin')!.async('nodebuffer')).toEqual(
      await template.file('xl/vbaProject.bin')!.async('nodebuffer'),
    )
    expect(await workbook.file('xl/worksheets/sheet1.xml')!.async('text')).toContain(
      'Macro template edit',
    )
  })

  it('saves a large constant fill without a per-cell edit payload', async () => {
    const sourcePath = join(directory, 'bulk-source.xlsx')
    const targetPath = join(directory, 'bulk-saved.xlsx')
    await writeFile(sourcePath, await buildEditFixture())

    await saveWorkbookViaSidecar({
      client,
      sourcePath,
      targetPath,
      edits: [],
      bulkConstantFills: [
        {
          sheetName: 'Data',
          startRow: 1,
          endRow: 9_999,
          startColumn: 1,
          endColumn: 1,
          value: 'merrick',
        },
      ],
    })

    const savedZip = await JSZip.loadAsync(await readFile(targetPath))
    const sheet = await savedZip.file('xl/worksheets/sheet1.xml')?.async('text')
    expect(sheet).toContain(
      '<c r="B2" t="inlineStr"><is><t xml:space="preserve">merrick</t></is></c>',
    )
    expect(sheet).toContain(
      '<c r="B10000" t="inlineStr"><is><t xml:space="preserve">merrick</t></is></c>',
    )
  })

  it('combines a column insertion, explicit header, and constant fill in final coordinates', async () => {
    const sourcePath = join(directory, 'insert-fill-source.xlsx')
    const targetPath = join(directory, 'insert-fill-saved.xlsx')
    await writeFile(sourcePath, await buildEditFixture())

    await saveWorkbookViaSidecar({
      client,
      sourcePath,
      targetPath,
      edits: [
        {
          sheetName: 'Data',
          row: 0,
          column: 1,
          writeValue: true,
          cell: { value: 'Owner' },
        },
      ],
      structuralOps: [
        {
          sheetName: 'Data',
          ops: [{ kind: 'insert-cols', index: 1, count: 1 }],
        },
      ],
      bulkConstantFills: [
        {
          sheetName: 'Data',
          startRow: 1,
          endRow: 9,
          startColumn: 1,
          endColumn: 1,
          value: 'merrick',
        },
      ],
    })

    const savedZip = await JSZip.loadAsync(await readFile(targetPath))
    const sheet = await savedZip.file('xl/worksheets/sheet1.xml')?.async('text')
    expect(sheet).toContain(
      '<c r="B1" t="inlineStr"><is><t xml:space="preserve">Owner</t></is></c>',
    )
    expect(sheet).toContain(
      '<c r="B2" t="inlineStr"><is><t xml:space="preserve">merrick</t></is></c>',
    )
    expect(sheet).toContain(
      '<c r="B10" t="inlineStr"><is><t xml:space="preserve">merrick</t></is></c>',
    )
    expect(sheet).toContain('<dimension ref="A1:D10"/>')
  })
})

describe('assertManifestPreserved', () => {
  const entry = (name: string, crc32 = 1, size = 10): ArchiveEntry => ({
    name,
    crc32,
    compressedSize: size,
    uncompressedSize: size,
  })
  const plan = (
    replaced: string[] = [],
    added: string[] = [],
    removedEntries: string[] = [],
  ): Parameters<typeof assertManifestPreserved>[0] => ({
    replaced: new Map(replaced.map((name) => [name, ''])),
    added: new Map(added.map((name) => [name, ''])),
    removedEntries,
  })

  it('accepts identical untouched entries and declared changes', () => {
    expect(() =>
      assertManifestPreserved(
        plan(['b.xml'], ['c.xml'], ['d.xml']),
        [entry('a.xml'), entry('b.xml'), entry('d.xml')],
        [entry('a.xml'), entry('b.xml', 99, 12), entry('c.xml', 7)],
      ),
    ).not.toThrow()
  })

  it('rejects an undeclared content change', () => {
    expect(() => assertManifestPreserved(plan(), [entry('a.xml', 1)], [entry('a.xml', 2)])).toThrow(
      'unexpectedly modify a.xml',
    )
  })

  it('rejects dropped, surviving-despite-removal, and surprise entries', () => {
    expect(() => assertManifestPreserved(plan(), [entry('a.xml')], [])).toThrow('drop a.xml')
    expect(() =>
      assertManifestPreserved(plan([], [], ['a.xml']), [entry('a.xml')], [entry('a.xml')]),
    ).toThrow('should have removed a.xml')
    expect(() =>
      assertManifestPreserved(plan(), [entry('a.xml')], [entry('a.xml'), entry('extra.xml')]),
    ).toThrow('unexpectedly create extra.xml')
  })

  it('rejects a missing declared addition', () => {
    expect(() =>
      assertManifestPreserved(plan([], ['new.xml']), [entry('a.xml')], [entry('a.xml')]),
    ).toThrow('should have created new.xml')
  })
})

function sidecarBinaryPath(): string {
  const executable = process.platform === 'win32' ? 'xlsx-sidecar.exe' : 'xlsx-sidecar'
  return fileURLToPath(
    new URL(`../native/xlsx-engine/target/release/${executable}`, import.meta.url),
  )
}
