// Nawa migration helpers. Legacy data is copied once, never deleted or overwritten.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

/** @param {string} current @param {readonly string[]} previous */
export function resolveNawaDataDirectory(current, previous) {
  if (existsSync(current) && readdirSync(current).length > 0) return current
  for (const legacy of previous) {
    if (legacy === current || !existsSync(legacy)) continue
    let staged
    try {
      if (readdirSync(legacy).length === 0) continue
      mkdirSync(dirname(current), { recursive: true })
      staged = mkdtempSync(join(dirname(current), '.nawa-migrate-'))
      cpSync(legacy, staged, { recursive: true, force: false, errorOnExist: true })
      writeFileSync(
        join(staged, '.nawa-migration-v1'),
        'Legacy data copied; do not import again.\n',
        { flag: 'wx', mode: 0o600 },
      )
      if (existsSync(current)) rmdirSync(current)
      renameSync(staged, current)
      return current
    } catch {
      if (staged) {
        try {
          rmSync(staged, { recursive: true, force: true })
        } catch {
          /* Best effort cleanup of our own staging directory. */
        }
      }
      // Keep using the readable legacy profile if a migration cannot complete.
      return legacy
    }
  }
  return current
}
