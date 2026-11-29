import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { licenseText } from './license-text.mjs'

test('missing saxes license text uses the pinned upstream notices and rejects version drift', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nawa-license-'))
  try {
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'saxes', version: '6.0.0' }))
    const text = licenseText('saxes', root)
    assert.match(text, /Copyright \(c\) Contributors/)
    assert.match(text, /Isaac Z\. Schlueter/)
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'saxes', version: '6.0.1' }))
    assert.throws(() => licenseText('saxes', root), /Review the missing license text/)
    await writeFile(join(root, 'LICENSE'), 'Published license')
    assert.equal(licenseText('saxes', root), 'Published license')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
