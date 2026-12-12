import { link, mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  captureReadScope,
  createScopedReadTools,
  scopedReadApproval,
} from '../src/main/general-agent/approval-policy'
import { decodeAgentApprovalMode } from '../src/shared/general-agent-policy'

const temporary: string[] = []
afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'nawa-read-policy-'))
  temporary.push(directory)
  const root = join(directory, 'project')
  await mkdir(root)
  const scope = await captureReadScope(root)
  const tools = createScopedReadTools(scope)
  return { directory, root, scope, tools }
}

const request = (name: string, input: Record<string, unknown>) => ({ id: 'call', name, input })
const active = () => new AbortController().signal

describe('task-scoped read approvals', () => {
  it('defaults to asking and rejects unrecognized policies', () => {
    expect(decodeAgentApprovalMode(undefined)).toBe('ask')
    expect(decodeAgentApprovalMode('scoped-read')).toBe('scoped-read')
    expect(() => decodeAgentApprovalMode('all')).toThrow(/policy/i)
  })

  it('approves only the guarded named tools, preserving manual approval for native and MCP tools', async () => {
    const { root, scope } = await fixture()
    await writeFile(join(root, 'notes.txt'), 'Approved task notes')
    expect(
      await scopedReadApproval(scope, request('read_in_scope', { path: 'notes.txt' })),
    ).toMatchObject({
      mode: 'scoped-read',
      root: scope.root,
      targets: [join(scope.root, 'notes.txt')],
    })
    for (const name of [
      'read',
      'ls',
      'powershell',
      'bash',
      'write',
      'mcp_call_tool',
      'mcp_read_in_scope',
      'connections_send_mail',
      'connections_draft_mail',
      'connections_upload_file',
      'connections_send_message',
      'connections_read_mail',
    ])
      expect(await scopedReadApproval(scope, request(name, { path: 'notes.txt' }))).toBeUndefined()
    expect(
      await scopedReadApproval(
        scope,
        request('read_in_scope', { path: 'notes.txt', command: 'write' }),
      ),
    ).toBeUndefined()
  })

  it('pages actual text and does not need a second approval for its guarded execution', async () => {
    const { root, scope, tools } = await fixture()
    await writeFile(join(root, 'notes.txt'), 'first second third')
    const first = request('read_in_scope', { path: 'notes.txt', limit: 6 })
    expect(await scopedReadApproval(scope, first)).toBeDefined()
    expect(JSON.parse(await tools.execute(first, active()))).toMatchObject({
      text: 'first ',
      offset: 0,
      nextOffset: 6,
      totalCharacters: 18,
    })
    expect(
      JSON.parse(
        await tools.execute(request('read_in_scope', { path: 'notes.txt', offset: 6 }), active()),
      ),
    ).toMatchObject({ text: 'second third', offset: 6, nextOffset: null })
  })

  it('refuses traversal, outside absolute paths, remote paths, and alternate streams', async () => {
    const { directory, scope, tools } = await fixture()
    const secret = join(directory, 'outside.txt')
    await writeFile(secret, 'outside data')
    for (const path of [
      '../outside.txt',
      'nested/../../outside.txt',
      secret,
      '//server/share/file',
      'notes.txt:stream',
    ]) {
      const read = request('read_in_scope', { path })
      expect(await scopedReadApproval(scope, read)).toBeUndefined()
      await expect(tools.execute(read, active())).rejects.toThrow()
    }
  })

  it('rejects hard links and directory junctions at the execution boundary', async () => {
    const { directory, root, scope, tools } = await fixture()
    await writeFile(join(directory, 'outside.txt'), 'outside data')
    await link(join(directory, 'outside.txt'), join(root, 'linked.txt'))
    const external = join(directory, 'external')
    await mkdir(external)
    await writeFile(join(external, 'secret.txt'), 'outside directory data')
    await symlink(external, join(root, 'alias'), process.platform === 'win32' ? 'junction' : 'dir')
    for (const path of ['linked.txt', 'alias/secret.txt']) {
      const read = request('read_in_scope', { path })
      expect(await scopedReadApproval(scope, read)).toBeUndefined()
      await expect(tools.execute(read, active())).rejects.toThrow(/link|alias|supported/i)
    }
  })

  it('revalidates a directory swapped for a junction after approval', async () => {
    const { directory, root, scope, tools } = await fixture()
    const nested = join(root, 'nested')
    await mkdir(nested)
    await writeFile(join(nested, 'notes.txt'), 'inside data')
    const read = request('read_in_scope', { path: 'nested/notes.txt' })
    expect(await scopedReadApproval(scope, read)).toBeDefined()
    await rename(nested, join(root, 'old-nested'))
    const outside = join(directory, 'outside')
    await mkdir(outside)
    await writeFile(join(outside, 'notes.txt'), 'outside data')
    await symlink(outside, nested, process.platform === 'win32' ? 'junction' : 'dir')
    await expect(tools.execute(read, active())).rejects.toThrow(/link|alias|supported/i)
  })

  it('does not grant a replacement directory the old root permission', async () => {
    const { directory, root, scope, tools } = await fixture()
    await writeFile(join(root, 'notes.txt'), 'old root')
    const read = request('read_in_scope', { path: 'notes.txt' })
    expect(await scopedReadApproval(scope, read)).toBeDefined()
    await rename(root, join(directory, 'original'))
    await mkdir(root)
    await writeFile(join(root, 'notes.txt'), 'new root')
    expect(await scopedReadApproval(scope, read)).toBeUndefined()
    await expect(tools.execute(read, active())).rejects.toThrow(/directory changed/i)
  })

  it('limits text reads and rejects binary or invalid UTF-8 files', async () => {
    const { root, scope, tools } = await fixture()
    await writeFile(join(root, 'large.txt'), Buffer.alloc(2 * 1024 * 1024 + 1, 65))
    await writeFile(join(root, 'binary.bin'), Buffer.from([65, 0, 66]))
    await writeFile(join(root, 'invalid.txt'), Buffer.from([0xc3, 0x28]))
    const large = request('read_in_scope', { path: 'large.txt' })
    expect(await scopedReadApproval(scope, large)).toBeUndefined()
    await expect(tools.execute(large, active())).rejects.toThrow(/2 MiB/i)
    for (const path of ['binary.bin', 'invalid.txt'])
      await expect(tools.execute(request('read_in_scope', { path }), active())).rejects.toThrow(
        /UTF-8/,
      )
    await expect(
      tools.execute(request('read_in_scope', { path: 'invalid.txt', limit: 100000 }), active()),
    ).rejects.toThrow(/integer/i)
  })

  it('paginates directory names, omits hard links, and never lists outside the scope', async () => {
    const { directory, root, tools } = await fixture()
    await writeFile(join(root, 'a.txt'), 'a')
    await writeFile(join(root, 'b.txt'), 'b')
    await mkdir(join(root, 'nested'))
    await writeFile(join(directory, 'outside.txt'), 'outside')
    await link(join(directory, 'outside.txt'), join(root, 'linked.txt'))
    let offset = 0
    const names: string[] = []
    for (let page = 0; page < 5; page++) {
      const output = JSON.parse(
        await tools.execute(request('list_in_scope', { offset, limit: 1 }), active()),
      )
      names.push(...output.entries.map((entry: { name: string }) => entry.name))
      if (output.nextOffset === null) break
      offset = output.nextOffset
    }
    expect(names.sort()).toEqual(['a.txt', 'b.txt', 'nested'])
    await expect(
      tools.execute(request('list_in_scope', { path: '..' }), active()),
    ).rejects.toThrow()
  })

  it('stops cancelled and closed task scopes', async () => {
    const { root, tools } = await fixture()
    await writeFile(join(root, 'notes.txt'), 'text')
    await expect(
      tools.execute(request('read_in_scope', { path: 'notes.txt' }), AbortSignal.abort()),
    ).rejects.toThrow()
    await tools.close()
    await expect(tools.execute(request('list_in_scope', {}), active())).rejects.toThrow(/expired/i)
  })
})
