import { afterEach, describe, expect, it } from 'vitest'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveNawaDataDirectory } from '../src/brand-paths.mjs'

const temporary: string[] = []
afterEach(() => {
  for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'nawa-brand-'))
  temporary.push(root)
  const legacy = join(root, '.genoffice'),
    current = join(root, '.nawa')
  mkdirSync(legacy)
  writeFileSync(join(legacy, 'auth.json'), '{"api_key":"fixture"}', { mode: 0o600 })
  return { legacy, current }
}

describe('Nawa profile migration', () => {
  it('copies existing state and leaves the original profile intact', () => {
    const { legacy, current } = fixture()
    expect(resolveNawaDataDirectory(current, [legacy])).toBe(current)
    expect(readFileSync(join(current, 'auth.json'), 'utf8')).toBe(
      readFileSync(join(legacy, 'auth.json'), 'utf8'),
    )
    expect(existsSync(join(legacy, 'auth.json'))).toBe(true)
  })
  it('preserves a current profile instead of merging older settings into it', () => {
    const { legacy, current } = fixture()
    mkdirSync(current)
    writeFileSync(join(current, 'preferences.json'), '{"current":true}')
    expect(resolveNawaDataDirectory(current, [legacy])).toBe(current)
    expect(existsSync(join(current, 'auth.json'))).toBe(false)
  })
  it('does not resurrect an old credential after sign-out', () => {
    const { legacy, current } = fixture()
    resolveNawaDataDirectory(current, [legacy])
    unlinkSync(join(current, 'auth.json'))
    resolveNawaDataDirectory(current, [legacy])
    expect(existsSync(join(current, 'auth.json'))).toBe(false)
  })
})
