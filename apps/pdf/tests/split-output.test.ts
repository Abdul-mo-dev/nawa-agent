import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { publishSplit } from '../src/main/split-output'

it('isolates repeat splits and preserves existing numbered files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nawa-split-'))
  try {
    const old = join(dir, 'Report-1.pdf')
    await writeFile(old, 'original')
    const a = await publishSplit(dir, 'Report', [Buffer.from('first')])
    const b = await publishSplit(dir, 'Report', [Buffer.from('second')])
    expect(a.savedDir).not.toBe(b.savedDir)
    expect(await readFile(old, 'utf8')).toBe('original')
    expect(await readFile(a.completed[0]!, 'utf8')).toBe('first')
    expect(await readFile(b.completed[0]!, 'utf8')).toBe('second')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('reports completed parts when a later write fails', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nawa-split-'))
  try {
    const result = await publishSplit(dir, 'Report', [Buffer.from('first'), null as never])
    expect(result.ok).toBe(false)
    expect(result.completed).toEqual([join(result.savedDir, 'Report-1.pdf')])
    expect(await readFile(result.completed[0]!, 'utf8')).toBe('first')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
