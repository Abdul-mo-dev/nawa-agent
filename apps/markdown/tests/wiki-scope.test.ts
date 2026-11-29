// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MARKDOWN_CHANNELS } from '../src/shared/ipc'
import { createWikiNote } from '../src/main/wiki-create'
import { registerWikiIpc, type WikiContext, type WikiIpcHost } from '../src/main/wiki-ipc'
import { nodeFs, resolveWikiLinks } from '../src/main/wiki-resolve'
import {
  readWikiText,
  safeWikiPath,
  wikiRootFor,
  MAX_WIKI_NOTE_BYTES,
} from '../src/main/wiki-paths'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})
async function scratch() {
  const dir = await mkdtemp(join(tmpdir(), 'nawa-wiki-scope-'))
  dirs.push(dir)
  return dir
}
function ipc(context: () => WikiContext) {
  const listeners = new Map<string, Parameters<WikiIpcHost['handle']>[1]>()
  const sender = { id: 123, isDestroyed: () => false }
  const grantImage = vi.fn()
  const openNote = vi.fn()
  registerWikiIpc({
    handle: (channel, fn) => {
      listeners.set(channel, fn)
    },
    context,
    grantImage,
    openNote,
  })
  return {
    grantImage,
    openNote,
    invoke: (channel: string, ...args: unknown[]) =>
      Promise.resolve().then(() => listeners.get(channel)!({ sender }, ...args)),
  }
}

describe('wiki filesystem boundaries', () => {
  it('uses the containing folder when a note is outside the configured notes folder', async () => {
    const root = await scratch(),
      other = await scratch()
    expect(wikiRootFor(join(root, 'A.md'), other)).toBe(root)
    expect(wikiRootFor(join(root, 'sub', 'A.md'), root)).toBe(root)
    expect(() => wikiRootFor(join(other, 'A.md'), root, root)).toThrow('outside')
  })

  it('refuses junction escapes, hardlinked notes and traversal', async () => {
    const root = await scratch(),
      outside = await scratch()
    await writeFile(join(outside, 'secret.md'), 'secret')
    await symlink(outside, join(root, 'escape'), process.platform === 'win32' ? 'junction' : 'dir')
    await link(join(outside, 'secret.md'), join(root, 'hard.md'))
    expect(await safeWikiPath(join(root, 'escape', 'secret.md'), root)).toBeNull()
    expect(await safeWikiPath(join(root, 'hard.md'), root)).toBeNull()
    const resolved = await resolveWikiLinks(
      ['hard'],
      { root, fromPath: join(root, 'A.md') },
      nodeFs(root),
    )
    expect(resolved.get('hard')?.found).toBe(false)
    expect(await safeWikiPath(join(outside, 'secret.md'), root)).toBeNull()
    await expect(readWikiText(join(root, 'escape', 'secret.md'), root)).rejects.toThrow()
    expect(await createWikiNote('escape/New', { root, fromDir: root })).toBeNull()
  })

  it('bounds note reads and strips a UTF-8 BOM', async () => {
    const root = await scratch()
    await writeFile(join(root, 'large.md'), Buffer.alloc(MAX_WIKI_NOTE_BYTES + 1, 65))
    await expect(readWikiText(join(root, 'large.md'), root)).rejects.toThrow('limit')
    await writeFile(join(root, 'A.md'), '\uFEFF# A')
    expect(await readWikiText(join(root, 'A.md'), root)).toBe('# A')
  })

  it('concurrent creation never overwrites a note and Windows reserved names stay usable', async () => {
    const root = await scratch()
    const results = await Promise.all(
      Array.from({ length: 16 }, () => createWikiNote('CON', { root, fromDir: root })),
    )
    expect(results.filter((r) => r?.created)).toHaveLength(1)
    expect(results.every((r) => r?.path === join(root, '_CON.md'))).toBe(true)
    await writeFile(join(root, '_CON.md'), 'keep me')
    await createWikiNote('CON', { root, fromDir: root })
    expect(await readFile(join(root, '_CON.md'), 'utf8')).toBe('keep me')
    await mkdir(join(root, 'occupied.md'))
    expect(await createWikiNote('occupied.md', { root, fromDir: root })).toBeNull()
  })
})

describe('wiki IPC scope and lifecycle', () => {
  it('opens only in-scope note files and passes the authoritative scope to navigation', async () => {
    const root = await scratch(),
      outside = await scratch(),
      fromPath = join(root, 'A.md')
    await writeFile(fromPath, '# A')
    await writeFile(join(root, 'B.md'), '# B')
    await writeFile(join(root, 'program.exe'), 'not a note')
    await writeFile(join(outside, 'C.md'), 'outside')
    const context = { root, fromPath, writable: true }
    const host = ipc(() => context)
    await host.invoke(MARKDOWN_CHANNELS.openWikiNote, join(root, 'B.md'))
    expect(host.openNote).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      join(root, 'B.md'),
      context,
    )
    await expect(
      host.invoke(MARKDOWN_CHANNELS.openWikiNote, join(outside, 'C.md')),
    ).rejects.toThrow('scope')
    await expect(
      host.invoke(MARKDOWN_CHANNELS.openWikiNote, join(root, 'program.exe')),
    ).rejects.toThrow('scope')
    expect(host.openNote).toHaveBeenCalledTimes(1)
  })
  it('rejects forged sources and grants only resolved in-scope images', async () => {
    const root = await scratch(),
      fromPath = join(root, 'A.md')
    await writeFile(fromPath, '# A')
    await writeFile(join(root, 'B.md'), '# B')
    await writeFile(join(root, 'pic.png'), 'image fixture')
    const host = ipc(() => ({ root, fromPath, writable: true }))
    await expect(
      host.invoke(MARKDOWN_CHANNELS.resolveWikiLinks, {
        fromPath: join(root, 'B.md'),
        targets: ['A'],
      }),
    ).rejects.toThrow('not this editor')
    const result = (await host.invoke(MARKDOWN_CHANNELS.resolveWikiLinks, {
      fromPath,
      targets: ['B', 'pic.png', '../outside'],
    })) as any
    expect(result.B.found).toBe(true)
    expect(result['../outside'].found).toBe(false)
    expect(host.grantImage).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      join(root, 'pic.png'),
    )
    await expect(host.invoke(MARKDOWN_CHANNELS.wikiBacklinks, join(root, 'B.md'))).rejects.toThrow(
      'not this editor',
    )
    await expect(
      host.invoke(MARKDOWN_CHANNELS.resolveWikiLinks, { fromPath, targets: Array(513).fill('A') }),
    ).rejects.toThrow('Invalid')
  })

  it('read-only and revoked contexts cannot create notes or discover a graph', async () => {
    const root = await scratch(),
      fromPath = join(root, 'A.md')
    await writeFile(fromPath, '# A')
    const host = ipc(() => ({ root, fromPath, writable: false }))
    expect(await host.invoke(MARKDOWN_CHANNELS.createWikiNote, { target: 'New' })).toEqual({
      ok: false,
    })
    const revoked = ipc(() => {
      throw new Error('Directory stage has no wiki scope')
    })
    await expect(revoked.invoke(MARKDOWN_CHANNELS.wikiGraph)).rejects.toThrow('no wiki scope')
  })

  it('does not return discovery results when the editor changes during a request', async () => {
    const root = await scratch(),
      fromPath = join(root, 'A.md')
    await writeFile(fromPath, '# A')
    let calls = 0
    const host = ipc(() => ({
      root,
      fromPath: calls++ === 0 ? fromPath : join(root, 'B.md'),
      writable: true,
    }))
    await expect(host.invoke(MARKDOWN_CHANNELS.listWikiNotes)).rejects.toThrow('changed')
  })
})
