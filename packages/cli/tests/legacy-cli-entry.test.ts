import { expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { legacyCliEntry } from '../build.mjs'

it('runs commands through the old bundle name with exact arguments and exit status', () => {
  const directory = mkdtempSync(join(tmpdir(), 'nawa-legacy-entry-'))
  try {
    writeFileSync(
      join(directory, 'nawa.cjs'),
      'exports.runCli = async args => { process.stdout.write(JSON.stringify(args)); return 17; };',
    )
    const legacy = join(directory, 'genoffice.cjs')
    writeFileSync(legacy, legacyCliEntry())
    const args = ['info', 'a document with spaces.docx', 'literal %PATH% $(command)']
    const result = spawnSync(process.execPath, [legacy, ...args], {
      encoding: 'utf8',
      shell: false,
    })
    expect(result.status).toBe(17)
    expect(JSON.parse(result.stdout)).toEqual(args)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
