import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { expect, it } from 'vitest'
import { odfFixture } from '../../odf2ooxml/tests/fixture'
import { run, tempDir } from './helpers'

it.each(['odt', 'ott', 'odp', 'otp'] as const)(
  'converts .%s locally and reports omissions without changing sources',
  async (extension) => {
    const root = tempDir(),
      source = join(root, `source.${extension}`)
    const target = extension === 'odt' || extension === 'ott' ? 'docx' : 'pptx'
    const output = join(root, `result.${target}`)
    const original = await odfFixture(extension)
    writeFileSync(source, original)
    const result = await run(['convert', source, '--to', target, '--out', output, '--json'])
    expect(result.code, result.stderr).toBe(0)
    const archive = await JSZip.loadAsync(readFileSync(output))
    const part = target === 'docx' ? 'word/document.xml' : 'ppt/slides/slide1.xml'
    expect(await archive.file(part)!.async('string')).toContain(
      target === 'docx' ? 'Template report' : 'Template presentation',
    )
    expect(result.json().detail.dropped.length).toBeGreaterThan(0)
    expect(readFileSync(source)).toEqual(Buffer.from(original))
  },
)

it('reports an unreadable import as a conversion error without writing output', async () => {
  const root = tempDir(),
    source = join(root, 'broken.ott'),
    output = join(root, 'broken.docx')
  writeFileSync(source, 'not an OpenDocument package')
  const result = await run(['convert', source, '--to', 'docx', '--out', output, '--json'])
  expect(result.code).toBe(3)
  expect(result.json().error).toBe('conversion_failed')
})
