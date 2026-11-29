import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { buildBlankDocx } from '@nawa/docx-engine'
import { conversionSupported, APP_ROUTES } from '../src/conversion-routes'
import { headlessModuleFor, HEADLESS_TARGETS } from '@nawa/electron-utils/headless-export'
import { run, tempDir } from './helpers'
import { book } from './xlsx-helpers'

describe('conversion routes agree with exporters', () => {
  it('every advertised app route reaches an exporter that accepts its target', () => {
    for (const [extension, targets] of Object.entries(APP_ROUTES)) {
      const module = headlessModuleFor(`fixture.${extension}`)
      expect(module, extension).not.toBeNull()
      for (const target of targets) expect(HEADLESS_TARGETS[module!], extension).toContain(target)
    }
  })
  it.each(['docm', 'dotx', 'dotm'])(
    'converts %s to Markdown without modifying the source',
    async (ext) => {
      const dir = tempDir(),
        source = join(dir, `input.${ext}`),
        output = join(dir, 'out.md')
      const zip = await JSZip.loadAsync(await buildBlankDocx())
      const types = await zip.file('[Content_Types].xml')!.async('string')
      const type =
        ext === 'docm'
          ? 'application/vnd.ms-word.document.macroEnabled.main+xml'
          : ext === 'dotm'
            ? 'application/vnd.ms-word.template.macroEnabledTemplate.main+xml'
            : 'application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml'
      zip.file(
        '[Content_Types].xml',
        types.replace(
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
          type,
        ),
      )
      writeFileSync(source, await zip.generateAsync({ type: 'nodebuffer' }))
      const before = readFileSync(source)
      expect((await run(['convert', source, '--to', 'md', '--out', output])).code).toBe(0)
      expect(readFileSync(source)).toEqual(before)
      expect(readFileSync(output, 'utf8')).toBeDefined()
    },
  )
  it.each(['xltx', 'xltm'])('converts %s to CSV through the workbook engine', async (ext) => {
    const dir = tempDir(),
      xlsx = await book(dir, [
        ['Username', 'Value'],
        ['alice', 12.5],
      ])
    const zip = await JSZip.loadAsync(readFileSync(xlsx))
    const types = await zip.file('[Content_Types].xml')!.async('string')
    const type =
      ext === 'xltm'
        ? 'application/vnd.ms-excel.template.macroEnabled.main+xml'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml'
    zip.file(
      '[Content_Types].xml',
      types.replace(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
        type,
      ),
    )
    const source = join(dir, `input.${ext}`),
      output = join(dir, 'out.csv')
    writeFileSync(source, await zip.generateAsync({ type: 'nodebuffer' }))
    expect((await run(['convert', source, '--to', 'csv', '--out', output])).code).toBe(0)
    expect(readFileSync(output, 'utf8')).toContain('alice,12.5')
  })
  it('converts TSV as delimited data and registers its PDF route', async () => {
    const dir = tempDir(),
      source = join(dir, 'input.tsv'),
      output = join(dir, 'out.xlsx')
    writeFileSync(source, 'Username\tValue\nalice\t12.5\n')
    expect((await run(['convert', source, '--to', 'xlsx', '--out', output])).code).toBe(0)
    expect(conversionSupported('.TSV', '.PDF')).toBe(true)
    const zip = await JSZip.loadAsync(readFileSync(output))
    expect(await zip.file('xl/worksheets/sheet1.xml')!.async('string')).toContain('12.5')
  })
})
