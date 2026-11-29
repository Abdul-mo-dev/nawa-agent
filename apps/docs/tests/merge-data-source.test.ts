import JSZip from 'jszip'
// Modified for Nawa: adapted document comparison and mail-merge workflows.
import { describe, expect, it } from 'vitest'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { csvToXlsxBuffer } from '@nawa/xlsx-gateway/gateway/csv-import'
import { readMergeDataSource } from '../src/main/merge-data-source'

/**
 * The data source of the mail merge: a local .xlsx or .csv read as a field
 * list plus records. genoffice#2097.
 */

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'genoffice-merge-'))
}

describe('readMergeDataSource', () => {
  it('reads a CSV with a UTF-8 BOM and quoted fields', async () => {
    const dir = await tempDir()
    const path = join(dir, 'recipients.csv')
    await writeFile(
      path,
      '﻿Name,Note\r\n"Ada Lovelace","a, b"\r\n"Grace Hopper","line1\nline2"\r\n',
      'utf8',
    )
    const source = await readMergeDataSource(path)
    expect(source.name).toBe('recipients.csv')
    expect(source.fields).toEqual(['Name', 'Note'])
    expect(source.records).toEqual([
      { Name: 'Ada Lovelace', Note: 'a, b' },
      { Name: 'Grace Hopper', Note: 'line1\nline2' },
    ])
  })

  it('reads the first sheet of an xlsx', async () => {
    const dir = await tempDir()
    const path = join(dir, 'recipients.xlsx')
    await writeFile(path, await csvToXlsxBuffer('First Name,Age\nAda,36\nGrace,45\n'))
    const source = await readMergeDataSource(path)
    expect(source.name).toBe('recipients.xlsx')
    expect(source.fields).toEqual(['First Name', 'Age'])
    expect(source.records).toEqual([
      { 'First Name': 'Ada', Age: '36' },
      { 'First Name': 'Grace', Age: '45' },
    ])
  })

  it('names an empty header column and separates a repeated one', async () => {
    const dir = await tempDir()
    const path = join(dir, 'recipients.csv')
    await writeFile(path, 'Name,,Name\nAda,x,y\n', 'utf8')
    const source = await readMergeDataSource(path)
    expect(source.fields).toEqual(['Name', 'Column2', 'Name2'])
    expect(source.records).toEqual([{ Name: 'Ada', Column2: 'x', Name2: 'y' }])
  })

  it('refuses a format it cannot read', async () => {
    const dir = await tempDir()
    const path = join(dir, 'recipients.txt')
    await writeFile(path, 'Name\nAda\n', 'utf8')
    await expect(readMergeDataSource(path)).rejects.toThrow(/unsupported data source/)
  })
})

it('keeps precision, date styles and globally unique headers', async () => {
  const dir = await tempDir(),
    path = join(dir, 'dated.xlsx')
  const zip = await JSZip.loadAsync(
    await csvToXlsxBuffer('Name,Name2,Name,Date,ID\nAda,a,b,0,00123456789012345678\n'),
  )
  const sheetPath = 'xl/worksheets/sheet1.xml'
  const sheet = await zip.file(sheetPath)!.async('string')
  zip.file(
    sheetPath,
    sheet.replace(/<c\b[^>]*r="D2"[\s\S]*?<\/c>/, '<c r="D2" s="1"><v>1462.5</v></c>'),
  )
  zip.file(
    'xl/styles.xml',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="2"><xf/><xf numFmtId="14"/></cellXfs></styleSheet>',
  )
  const workbook = await zip.file('xl/workbook.xml')!.async('string')
  zip.file(
    'xl/workbook.xml',
    workbook.replace(/(<workbook[^>]*>)/, '$1<workbookPr date1904="true"/>'),
  )
  await writeFile(path, await zip.generateAsync({ type: 'nodebuffer' }))
  const source = await readMergeDataSource(path)
  expect(source.fields).toEqual(['Name', 'Name2', 'Name3', 'Date', 'ID'])
  expect(source.records[0]).toMatchObject({
    Date: '1908-01-02 12:00:00',
    ID: '00123456789012345678',
  })
})

it('treats special property names as recipient data', async () => {
  const dir = await tempDir(),
    path = join(dir, 'special.csv')
  await writeFile(path, '__proto__,constructor,toString\nAda,Grace,Lin\n')
  const { records } = await readMergeDataSource(path)
  expect(Object.getPrototypeOf(records[0])).toBe(null)
  expect(records[0]!['__proto__']).toBe('Ada')
  expect(records[0]!['constructor']).toBe('Grace')
})
