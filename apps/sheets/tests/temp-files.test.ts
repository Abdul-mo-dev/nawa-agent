// Modified for Nawa: product branding and upgrade compatibility.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  cleanupExpiredPastedFiles,
  createWorkbookScratchDirectory,
  cleanupAbandonedWorkbookScratch,
  cleanupWorkbookSnapshot,
  cleanupWorkbookScratchDirectory,
  cleanupImportTempDirectory,
  cleanupSessionResources,
  PASTED_FILE_TTL_MS,
} from '../src/main/temp-files'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'nawa-sheets-temp-test-'))
  roots.push(root)
  return root
}

describe('session temporary resources', () => {
  it('closes the sidecar before removing the snapshot and converted import directory', async () => {
    const root = await tempRoot()
    const snapshotDir = join(root, 'nawa-sheets-sessions')
    const importDir = join(root, 'nawa-imports', randomUUID())
    const snapshotPath = join(snapshotDir, `${randomUUID()}.xlsx`)
    await mkdir(importDir, { recursive: true })
    await mkdir(snapshotDir, { recursive: true })
    await writeFile(snapshotPath, 'snapshot')
    await writeFile(join(importDir, 'converted.xlsx'), 'converted')
    let closeObservedOpenFiles = false

    await cleanupSessionResources({
      tempRoot: root,
      snapshotPath,
      importTempDir: importDir,
      closeSidecar: async () => {
        closeObservedOpenFiles = existsSync(snapshotPath) && existsSync(importDir)
        throw new Error('sidecar already stopped')
      },
    })

    expect(closeObservedOpenFiles).toBe(true)
    expect(existsSync(snapshotPath)).toBe(false)
    expect(existsSync(importDir)).toBe(false)
  })

  it('never recursively deletes an unowned import path', async () => {
    const root = await tempRoot()
    const arbitrary = join(root, 'user-data')
    await mkdir(arbitrary, { recursive: true })
    await writeFile(join(arbitrary, 'keep.txt'), 'keep')

    await cleanupImportTempDirectory(root, arbitrary)

    expect(existsSync(join(arbitrary, 'keep.txt'))).toBe(true)
  })
})

describe('pasted-image TTL cleanup', () => {
  it('removes only expired app-owned files from the direct pasted temp directory', async () => {
    const root = await tempRoot()
    const pastedDir = join(root, 'nawa-pasted')
    const oldOwned = join(pastedDir, 'pasted-20260101-010203-1.png')
    const recentOwned = join(pastedDir, 'pasted-20260101-010203-2.jpeg')
    const arbitrary = join(pastedDir, 'vacation.png')
    const lookalikeDirectory = join(pastedDir, 'pasted-20260101-010203-3.png')
    const nestedOwned = join(lookalikeDirectory, 'pasted-20260101-010203-4.png')
    await mkdir(lookalikeDirectory, { recursive: true })
    await Promise.all([
      writeFile(oldOwned, 'old'),
      writeFile(recentOwned, 'recent'),
      writeFile(arbitrary, 'user'),
      writeFile(nestedOwned, 'nested'),
    ])
    const now = Date.now()
    const expired = new Date(now - PASTED_FILE_TTL_MS - 60_000)
    await Promise.all([
      utimes(oldOwned, expired, expired),
      utimes(arbitrary, expired, expired),
      utimes(nestedOwned, expired, expired),
    ])

    const removed = await cleanupExpiredPastedFiles(root, now)

    expect(removed).toEqual([oldOwned])
    expect(existsSync(oldOwned)).toBe(false)
    expect(existsSync(recentOwned)).toBe(true)
    expect(existsSync(arbitrary)).toBe(true)
    expect(existsSync(nestedOwned)).toBe(true)
  })
})

describe('private workbook working copies', () => {
  it('cleans a closed session private directory but refuses arbitrary sibling paths', async () => {
    const root = await tempRoot()
    const directory = await createWorkbookScratchDirectory(root)
    const snapshot = join(directory, `${randomUUID()}.xlsx`)
    await writeFile(snapshot, 'decrypted working bytes')
    await cleanupSessionResources({
      tempRoot: root,
      snapshotPath: snapshot,
      closeSidecar: async () => {},
    })
    expect(existsSync(directory)).toBe(false)
    const sibling = join(root, 'user-data')
    await mkdir(sibling)
    const userFile = join(sibling, `${randomUUID()}.xlsx`)
    await writeFile(userFile, 'keep')
    await cleanupWorkbookSnapshot(root, userFile)
    await cleanupWorkbookScratchDirectory(root, sibling)
    expect(existsSync(userFile)).toBe(true)
  })
  it('sweeps dead-process workspaces while keeping active processes and unrecognized directories', async () => {
    const root = await tempRoot()
    const live = await createWorkbookScratchDirectory(root)
    const dead = join(root, 'nawa-sheets-private', `2147483000-${randomUUID()}`)
    const unknown = join(root, 'nawa-sheets-private', 'user-folder')
    await mkdir(dead)
    await mkdir(unknown)
    const kill = vi.spyOn(process, 'kill').mockImplementation((pid) => {
      if (pid === 2147483000) throw Object.assign(new Error('no such process'), { code: 'ESRCH' })
      return true
    })
    try {
      await cleanupAbandonedWorkbookScratch(root)
    } finally {
      kill.mockRestore()
    }
    expect(existsSync(dead)).toBe(false)
    expect(existsSync(live)).toBe(true)
    expect(existsSync(unknown)).toBe(true)
  })
})
