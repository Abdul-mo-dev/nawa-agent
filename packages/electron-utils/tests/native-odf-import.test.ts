import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import JSZip from 'jszip'
import { odfFixture } from '../../odf2ooxml/tests/fixture'
import { importLegacyOffice } from '../src/legacy-office'

it.each(['odt', 'ott', 'odp', 'otp'] as const)(
  'imports .%s without a converter executable, source writes or temporary output',
  async (extension) => {
    const root = await mkdtemp(join(tmpdir(), 'nawa-native-odf-'))
    try {
      const source = join(root, `source.${extension.toUpperCase()}`)
      const target = extension === 'odt' || extension === 'ott' ? 'docx' : 'pptx'
      const sibling = join(root, `source.${target}`)
      const bytes = await odfFixture(extension)
      await writeFile(source, bytes)
      await writeFile(sibling, 'Existing sibling')
      const result = await importLegacyOffice(source, {
        executablePath: join(root, 'missing-converter'),
        tempRoot: root,
      })
      expect(result.suggestSaveAs).toBe(sibling)
      expect(result.sourceHash).toBe(createHash('sha256').update(bytes).digest('hex'))
      expect(result.dropped?.length).toBeGreaterThan(0)
      expect(await readFile(source)).toEqual(Buffer.from(bytes))
      expect(await readFile(sibling, 'utf8')).toBe('Existing sibling')
      expect(await readdir(root)).toHaveLength(2)
      const zip = await JSZip.loadAsync(result.bytes)
      expect(
        zip.file(target === 'docx' ? 'word/document.xml' : 'ppt/presentation.xml'),
      ).not.toBeNull()
      await expect(
        importLegacyOffice(source, { signal: AbortSignal.abort() }),
      ).rejects.toMatchObject({ code: 'failed' })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
)
