import { mkdtemp, mkdir, writeFile, readFile, rm, link, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterEach, describe, expect, it } from 'vitest'
import { ChatSkillsStore, SKILL_IMPORT_LIMITS } from '../src/main/chat-skills-store'

const roots: string[] = []
const markdown =
  '---\nname: Word style\ndescription: Format Word and DOCX headings\n---\nKeep headings short.\n'
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'nawa-chat-skills-'))
  roots.push(root)
  const profile = join(root, 'profile')
  await mkdir(profile)
  return { root, store: new ChatSkillsStore(profile) }
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

describe('explicitly imported chat skills', () => {
  it('imports Markdown, lists metadata, resolves only selected bodies and removes the owned copy', async () => {
    const { root, store } = await fixture()
    const source = join(root, 'style.md')
    await writeFile(source, markdown)
    expect(await store.list()).toEqual([])
    const imported = await store.importMarkdown(source)
    expect(imported).toMatchObject({ id: 'Word style', name: 'Word style', relevant: true })
    expect(await store.list()).toEqual([imported])
    expect(await store.resolve([imported.id])).toEqual([
      { name: 'Word style', body: 'Keep headings short.\n' },
    ])
    await store.remove(imported.id)
    expect(await store.list()).toEqual([])
    expect(await readFile(source, 'utf8')).toBe(markdown)
  })

  it('copies folder resources and allows only one concurrent import to claim a name', async () => {
    const { root, store } = await fixture()
    const folder = join(root, 'Style')
    await mkdir(join(folder, 'references'), { recursive: true })
    await writeFile(join(folder, 'SKILL.md'), markdown)
    await writeFile(join(folder, 'references', 'guide.txt'), 'Reference data')
    await writeFile(join(folder, '.metadata'), 'Preserved resource metadata')
    const result = await Promise.allSettled([
      store.importFolder(folder),
      store.importFolder(folder),
    ])
    expect(result.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await readFile(join(store.root, 'Style', 'references', 'guide.txt'), 'utf8')).toBe(
      'Reference data',
    )
    expect(await readFile(join(store.root, 'Style', '.metadata'), 'utf8')).toBe(
      'Preserved resource metadata',
    )
    expect(await readFile(join(store.root, 'Style', 'SKILL.md'), 'utf8')).toBe(markdown)
  })

  it('imports a ZIP with one wrapper folder and refuses unsafe names, symlinks and inflation beyond the cap', async () => {
    const { root, store } = await fixture()
    const zip = new JSZip()
      .file('ZipStyle/SKILL.md', markdown)
      .file('ZipStyle/references/a.txt', 'Table')
    const file = join(root, 'bundle.zip')
    await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }))
    expect((await store.importZip(file)).id).toBe('ZipStyle')
    for (const bad of [
      new JSZip().file('../SKILL.md', markdown),
      new JSZip().file('SKILL.md', markdown).file('CON.txt', 'reserved'),
      new JSZip()
        .file('SKILL.md', markdown)
        .file('shortcut', 'outside', { unixPermissions: 0o120777 }),
      new JSZip()
        .file('SKILL.md', markdown)
        .file('large', 'x'.repeat(SKILL_IMPORT_LIMITS.bytes + 1)),
    ]) {
      await writeFile(
        join(root, 'bad.zip'),
        await bad.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', platform: 'UNIX' }),
      )
      await expect(store.importZip(join(root, 'bad.zip'))).rejects.toThrow()
    }
    expect(await store.list()).toHaveLength(1)
  })

  it('rejects linked source files, junction folders and forged read/remove names', async () => {
    const { root, store } = await fixture()
    const source = join(root, 'source.md')
    await writeFile(source, markdown)
    await link(source, join(root, 'linked.md'))
    await expect(store.importMarkdown(join(root, 'linked.md'))).rejects.toThrow('unsafe')
    const folder = join(root, 'source-folder')
    await mkdir(folder)
    await writeFile(join(folder, 'SKILL.md'), markdown)
    const junction = join(root, 'junction')
    await symlink(folder, junction, process.platform === 'win32' ? 'junction' : 'dir')
    await expect(store.importFolder(junction)).rejects.toThrow('symlink')
    for (const id of ['../source', '..', 'C:\\secret', 'CON', 'a/b', 'trailing.']) {
      await expect(store.resolve([id])).rejects.toThrow()
      await expect(store.remove(id)).rejects.toThrow()
    }
  })

  it('does not attach a vanished or oversized body or silently drop invalid selections', async () => {
    const { root, store } = await fixture()
    const file = join(root, 'style.md')
    await writeFile(file, markdown)
    const imported = await store.importMarkdown(file)
    await writeFile(join(store.root, imported.id, 'SKILL.md'), markdown + 'x'.repeat(32_001))
    await expect(store.resolve([imported.id])).rejects.toThrow('size')
    await expect(store.resolve(['missing'])).rejects.toThrow()
    await expect(store.resolve(Array(5).fill(imported.id))).rejects.toThrow('selected')
    await expect(store.resolve([imported.id, imported.id])).rejects.toThrow('selected')
  })
})
