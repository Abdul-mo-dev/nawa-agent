import { afterEach, beforeEach, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, writeFile, symlink, link, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  authorizedArtifact,
  chatExternalUrl,
  checkOpenable,
  previewArtifact,
} from '../src/main/chat-artifacts'
import { GeneralAgentStore } from '../src/main/general-agent/store'

const { HistoryStore } = createRequire(import.meta.url)('../src/main/history/history-worker.cjs')
let scratch: string, root: string
beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'nawa-artifacts-'))
  root = join(scratch, 'selected')
  await mkdir(root)
})
afterEach(async () => {
  await rm(scratch, { recursive: true, force: true })
})

it('resolves only matching selections or uniquely named files under an active root', async () => {
  const other = join(root, 'nested')
  await mkdir(other)
  const file = join(other, 'figure.txt')
  const sibling = join(root, 'unselected.txt')
  await writeFile(sibling, 'unselected')
  await writeFile(file, 'selected')
  const scope = { base: root, roots: [root], files: [file] }
  expect(await authorizedArtifact(scope, 'nested/figure.txt')).toBe(file)
  expect(await authorizedArtifact(scope, 'figure.txt')).toBe(file)
  expect(await authorizedArtifact(scope, file)).toBe(file)
  await expect(authorizedArtifact(scope, sibling)).rejects.toThrow()
  await expect(authorizedArtifact({ ...scope, roots: [] }, file)).rejects.toThrow()
  await expect(
    authorizedArtifact(
      { ...scope, files: [file, join(root, 'another', 'figure.txt')] },
      'figure.txt',
    ),
  ).rejects.toThrow()
  const literal = join(root, '%20.txt')
  await writeFile(literal, '')
  expect(await authorizedArtifact({ base: root, roots: [root] }, '%20.txt')).toBe(literal)
})

it('rejects traversal, links, other roots, URL schemes, device and network references', async () => {
  const outside = join(scratch, 'outside.txt')
  const inside = join(root, 'inside.txt')
  await writeFile(outside, 'private')
  await writeFile(inside, 'inside')
  const grant = { base: root, roots: [root] }
  for (const reference of [
    outside,
    '../outside.txt',
    'a/../inside.txt',
    'file:///C:/a',
    'https://example.org',
    '//host/share/a.txt',
    '\\\\host\\share\\pic.png',
    'C:drive.txt',
    'a.txt:stream',
    'NUL.txt',
    'COM¹.txt',
    'CONOUT$',
    'bad\u0000.txt',
  ]) {
    await expect(authorizedArtifact(grant, reference)).rejects.toThrow()
  }
  // Windows developer mode may be unavailable. Hard links require no elevation.
  if (process.platform !== 'win32') {
    await symlink(outside, join(root, 'aliased.txt'))
    await expect(authorizedArtifact(grant, 'aliased.txt')).rejects.toThrow()
  }
  await link(outside, join(root, 'duplicate.txt'))
  await expect(authorizedArtifact(grant, 'duplicate.txt')).rejects.toThrow()
})

it('produces bounded inert preview data and lets only Nawa-supported files open', async () => {
  const save = async (name: string, data: Buffer | string) => {
    const path = join(root, name)
    await writeFile(path, data)
    return path
  }
  for (const [name, kind] of [
    ['page.html', 'html'],
    ['plot.svg', 'svg'],
    ['diagram.mmd', 'mermaid'],
    ['data.json', 'text'],
    ['style.css', 'text'],
  ]) {
    const file = await save(name, 'example')
    expect(await previewArtifact(file, [root])).toMatchObject({ name, kind, source: 'example' })
  }
  const png = await save(
    'figure.png',
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9D6S8AAAAASUVORK5CYII=',
      'base64',
    ),
  )
  expect(await previewArtifact(png, [root])).toMatchObject({
    kind: 'image',
    dataUrl: expect.stringMatching(/^data:image\/png;base64,/),
  })
  await checkOpenable(png)
  const large = await save('long.html', Buffer.alloc(512 * 1024 + 1))
  expect(await previewArtifact(large, [root])).toEqual({
    name: 'long.html',
    kind: 'file',
    canOpen: true,
  })
  const fake = await save('fake.png', '<svg />')
  await expect(previewArtifact(fake, [root])).rejects.toThrow()
  const exe = await save('program.exe', 'file')
  await expect(checkOpenable(exe)).rejects.toThrow('No Nawa editor')
  expect(await previewArtifact(exe, [root])).toEqual({
    name: 'program.exe',
    kind: 'file',
    canOpen: false,
  })
})

it('permits explicit HTTP(S) navigation and rejects unusual protocols and credentials', () => {
  expect(chatExternalUrl('https://example.org/chart?q=1')).toBe('https://example.org/chart?q=1')
  for (const url of [
    'file:///tmp/sample',
    'data:text/html,foo',
    'https://name:key@example.com',
    '//example.com',
    'https:example.com',
    'http://example.com\n/unsafe',
    'javascript:alert(1)',
  ])
    expect(() => chatExternalUrl(url)).toThrow()
})

it('binds agent links to the original recorded turn after changing folders and rejects other chats', () => {
  const store = new GeneralAgentStore(join(scratch, 'pi'))
  try {
    const chat = store.create()
    store.setFolder(chat, root)
    store.start(chat, 'render a chart', 'model')
    const id = store.history(chat).entries[0].id
    store.finish(chat, undefined, 'completed')
    store.setFolder(chat, scratch)
    expect(store.artifactFolder(chat, id)).toBe(root)
    expect(() => store.artifactFolder(store.create(), id)).toThrow()
    const legacy = store.append(chat, 'user', 'old question')
    expect(() => store.artifactFolder(chat, legacy)).toThrow()
  } finally {
    store.close()
  }
})

it('derives a workspace grant from the exact request selection and committed outputs only', () => {
  const store = new HistoryStore(':memory:')
  try {
    const record = store.create({ folder: root, folderName: 'work' })
    const selected = join(root, 'selected.md'),
      created = join(root, 'result.md'),
      other = join(root, 'other.md')
    const user = (id: string, file: string) => ({
      id: 'user-' + id,
      role: 'user',
      text: 'generate',
      scope: { opened: root, files: [file], directories: [root] },
      request: { id, phase: 'user', outcome: 'completed' },
    })
    const output = (id: string, op: string, file: string) => ({
      id: op + '-' + id,
      role: 'assistant',
      text: 'receipt',
      request: {
        id,
        phase: 'receipt',
        outcome: 'completed',
        action: { operation: op, path: file },
      },
    })
    const answer = (id: string) => ({
      id: 'answer-' + id,
      role: 'assistant',
      text: other,
      request: { id, phase: 'final', outcome: 'completed' },
    })
    store.save({
      ...record,
      messages: [
        user('a', selected),
        output('a', 'create', created),
        output('a', 'copy', other),
        output('a', 'delete', other),
        answer('a'),
        user('b', other),
        answer('b'),
      ],
    })
    expect(store.artifactSelection(record.id, 'answer-a')).toEqual({
      base: root,
      files: [selected, created],
    })
    expect(store.artifactSelection(record.id, 'answer-b')).toEqual({ base: root, files: [other] })
    expect(() => store.artifactSelection(record.id, 'user-a')).toThrow()
  } finally {
    store.close()
  }
})
