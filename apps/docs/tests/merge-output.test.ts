// Modified for Nawa: adapted document comparison and mail-merge workflows.
import { describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { mergeOutputFileName, mergeOutputPath } from '../src/main/merge-output'

/**
 * Where a merged document is written: the name comes from the record, so the
 * main process keeps only its last part and gives two records of the same
 * name two different files. genoffice#2097.
 */

describe('mergeOutputFileName', () => {
  it('adds the docx extension', () => {
    expect(mergeOutputFileName('Ada')).toBe('Ada.docx')
  })

  it('keeps a name that already carries the extension', () => {
    expect(mergeOutputFileName('Ada.docx')).toBe('Ada.docx')
  })

  it('keeps only the last part of a name, so it cannot carry a folder', () => {
    expect(mergeOutputFileName('../../etc/passwd')).toBe('passwd.docx')
  })

  it('replaces the characters a file name cannot carry', () => {
    expect(mergeOutputFileName('a:b*c')).toBe('a_b_c.docx')
  })

  it('falls back to a usable name', () => {
    expect(mergeOutputFileName('   ')).toBe('document.docx')
  })
})

describe('mergeOutputPath', () => {
  it('gives two records of the same name two different files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'genoffice-merge-out-'))
    await writeFile(join(dir, 'Ada.docx'), 'first')
    const second = mergeOutputPath(dir, 'Ada')
    expect(basename(second)).toBe('Ada-2.docx')
  })

  it('keeps the file inside the folder the user chose', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'genoffice-merge-out-'))
    const path = mergeOutputPath(dir, '../escape')
    expect(path.startsWith(dir)).toBe(true)
  })
})

describe('mail merge export writes', () => {
  it('preserves a destination created after a browser save picker returns', async () => {
    const { writeMergeOutputs } = await import('../src/main/merge-output')
    const dir = await mkdtemp(join(tmpdir(), 'nawa-merge-single-'))
    const path = join(dir, 'Ada.docx')
    try {
      await expect(
        writeMergeOutputs(
          { mode: 'single', files: [{ name: 'Ada', data: new ArrayBuffer(1) }] },
          {
            createOnly: true,
            pickDirectory: async () => null,
            pickFile: async () => path,
            prepare: async () => {
              await writeFile(path, 'existing', { flag: 'wx' })
              return Buffer.from('letter')
            },
          },
        ),
      ).rejects.toThrow('The destination already exists')
      expect(await readFile(path, 'utf8')).toBe('existing')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('cancellation writes no files', async () => {
    const { writeMergeOutputs } = await import('../src/main/merge-output')
    let prepared = 0
    const result = await writeMergeOutputs(
      { mode: 'perRecord', files: [{ name: 'Ada', data: new ArrayBuffer(1) }] },
      {
        pickDirectory: async () => null,
        pickFile: async () => null,
        prepare: async () => {
          prepared++
          return Buffer.from('letter')
        },
      },
    )
    expect(result).toEqual({ ok: false, canceled: true })
    expect(prepared).toBe(0)
  })

  it('two concurrent exports preserve all recipients and existing documents', async () => {
    const { writeMergeOutputs } = await import('../src/main/merge-output')
    const { readFile, readdir } = await import('node:fs/promises')
    const dir = await mkdtemp(join(tmpdir(), 'nawa-merge-race-'))
    await writeFile(join(dir, 'Ada.docx'), 'existing')
    const host = {
      pickDirectory: async () => dir,
      pickFile: async () => null,
      prepare: async (data: ArrayBuffer) => Buffer.from(data),
    }
    const request = (text: string) => ({
      mode: 'perRecord' as const,
      files: [{ name: 'Ada', data: new TextEncoder().encode(text).buffer as ArrayBuffer }],
    })
    const results = await Promise.all([
      writeMergeOutputs(request('first'), host),
      writeMergeOutputs(request('second'), host),
    ])
    expect(results.every((r) => r.ok && r.count === 1)).toBe(true)
    const files = await readdir(dir)
    expect(files).toHaveLength(3)
    expect(await readFile(join(dir, 'Ada.docx'), 'utf8')).toBe('existing')
    expect((await Promise.all(files.map((f) => readFile(join(dir, f), 'utf8')))).sort()).toEqual([
      'existing',
      'first',
      'second',
    ])
  })

  it('materializes the entire batch before writing its first output', async () => {
    const { writeMergeOutputs } = await import('../src/main/merge-output')
    const { readdir } = await import('node:fs/promises')
    const dir = await mkdtemp(join(tmpdir(), 'nawa-merge-validate-'))
    let prepared = 0
    await expect(
      writeMergeOutputs(
        {
          mode: 'perRecord',
          files: [
            { name: 'one', data: new ArrayBuffer(1) },
            { name: 'two', data: new ArrayBuffer(1) },
          ],
        },
        {
          pickDirectory: async () => dir,
          pickFile: async () => null,
          prepare: async () => {
            if (++prepared === 2) throw new Error('invalid document')
            return Buffer.from('first')
          },
        },
      ),
    ).rejects.toThrow('invalid document')
    expect(await readdir(dir)).toEqual([])
  })

  it.each(['CON', 'aux.txt', 'LPT9', 'nul.docx'])(
    'makes Windows reserved name %s usable',
    (name) => {
      expect(mergeOutputFileName(name)).toMatch(/^_/)
    },
  )
})
