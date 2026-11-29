// Modified for Nawa: product branding and upgrade compatibility.
import test from 'node:test'
import assert from 'node:assert/strict'
import { encodeWire, decodeWire } from '../server/wire.mjs'
import { validateRpc } from '../server/policy.mjs'
import path from 'node:path'

test('binary IPC roundtrips nested buffers, slices and typed arrays', () => {
  const source = {
    buffer: new Uint8Array([1, 2, 3]).buffer,
    nested: [new Uint16Array([1234, 65535]), Buffer.from([0, 255])],
    slice: new Uint8Array([1, 2, 3, 4]).subarray(1, 3),
  }
  const result = decodeWire(JSON.parse(JSON.stringify(encodeWire(source))))
  assert.deepEqual([...new Uint8Array(result.buffer)], [1, 2, 3])
  assert.deepEqual([...result.nested[0]], [1234, 65535])
  assert.deepEqual([...result.nested[1]], [0, 255])
  assert.deepEqual([...result.slice], [2, 3])
})

test('wire rejects prototype injection, invalid base64 and malformed typed lengths', () => {
  for (const bad of [
    JSON.parse('{"__proto__":{"polluted":true}}'),
    { $nawaBytes: 'AA==', type: 'Uint16Array' },
    { $nawaBytes: 'NOT BASE64', type: 'Uint8Array' },
    { $nawaBytes: '', type: 'Function' },
  ])
    assert.throws(() => decodeWire(bad))
  assert.equal({}.polluted, undefined)
})

const workspace = {
  async resolve() {
    return path.resolve('safe')
  },
  get() {
    return { readOnly: false }
  },
  async fromAbsolute(_mount, value) {
    if (!value.startsWith(path.resolve('safe') + path.sep))
      throw Object.assign(new Error('outside'), { status: 403 })
  },
}

test('browser can probe skill availability without exposing the desktop skill store', async () => {
  const tab = { kind: 'markdown', mount: 'one' }
  await validateRpc(workspace, tab, 'chat-skills:available', [])
  for (const channel of [
    'chat-skills:list',
    'chat-skills:resolve',
    'chat-skills:import',
    'chat-skills:remove',
  ]) {
    await assert.rejects(validateRpc(workspace, tab, channel, []), { status: 403 })
  }
})

test('RPC policy isolates editor scopes and denies OS, AI, clipboard and arbitrary channels', async () => {
  const tab = { kind: 'docs', mount: 'one' }
  for (const channel of [
    'slides:save',
    'app:delete-everything',
    'ai:chat',
    'shell:open-external',
    'docs:print',
    'docs:export-html',
    'docs:create-document',
    'files:read',
    'docs:copy-image-to-clipboard',
  ])
    await assert.rejects(validateRpc(workspace, tab, channel, []), { status: 403 }, channel)
  await validateRpc(workspace, tab, 'app:get-language', [])
  await validateRpc(workspace, tab, 'docs:consume-headless-export', [])
  await validateRpc(workspace, tab, 'docs:consume-new-blank', [])
  await validateRpc(workspace, { ...tab, kind: 'sheets' }, 'sheets:consume-new-blank', [])
})

test('RPC policy rejects unsafe filenames and mounted-path escapes', async () => {
  const tab = { kind: 'docs', mount: 'one' }
  await assert.rejects(
    validateRpc(workspace, tab, 'docs:save-as', ['../outside.docx', new ArrayBuffer(0)]),
    { status: 400 },
  )
  await assert.rejects(
    validateRpc(workspace, tab, 'docs:save', [path.resolve('outside/a.docx'), new ArrayBuffer(0)]),
    { status: 403 },
  )
  await validateRpc(workspace, tab, 'docs:save', [path.resolve('safe/a.docx'), new ArrayBuffer(0)])
})

test('direct automation save targets and relative filesystem DTO paths are rejected', async () => {
  const tab = { kind: 'docs', mount: 'one' }
  await assert.rejects(validateRpc(workspace, tab, 'docs:save-to', []), { status: 403 })
  await assert.rejects(
    validateRpc(workspace, { ...tab, kind: 'sheets' }, 'workbook:save', [
      { targetPath: path.resolve('safe/copy.xlsx'), mode: 'save-as' },
    ]),
    { status: 403 },
  )
  await assert.rejects(
    validateRpc(workspace, { ...tab, kind: 'pdf' }, 'pdf:save', [{ path: 'relative.pdf' }]),
    { status: 400 },
  )
})

test('scalar open paths and workbook merge arrays cannot bypass mount boundaries', async () => {
  await assert.rejects(
    validateRpc(workspace, { kind: 'docs', mount: 'one' }, 'docs:open-path', ['../../secret.docx']),
    { status: 400 },
  )
  await assert.rejects(
    validateRpc(workspace, { kind: 'docs', mount: 'one' }, 'docs:save-as', [
      'copy.docx',
      new ArrayBuffer(0),
      '../secret.docx',
    ]),
    { status: 400 },
  )
  await assert.rejects(
    validateRpc(workspace, { kind: 'sheets', mount: 'one' }, 'workbook:open-for-merge', [
      [path.resolve('outside/book.xlsx')],
    ]),
    { status: 403 },
  )
  await validateRpc(workspace, { kind: 'sheets', mount: 'one' }, 'workbook:open-for-merge', [
    [path.resolve('safe/book.xlsx')],
  ])
})

test('image pickers that create Markdown/HTML assets respect read-only mounts', async () => {
  const readOnlyWorkspace = {
    ...workspace,
    get() {
      return { readOnly: true }
    },
  }
  for (const kind of ['markdown', 'html']) {
    await assert.rejects(
      validateRpc(readOnlyWorkspace, { kind, mount: 'one' }, `${kind}:pick-image`, []),
      { status: 403 },
    )
    await validateRpc(workspace, { kind, mount: 'one' }, `${kind}:pick-image`, [])
  }
  // Word embeds the picked bytes in memory; it does not create a sibling file.
  await validateRpc(readOnlyWorkspace, { kind: 'docs', mount: 'one' }, 'docs:pick-image', [])
})

test('reviewed upstream read channels remain available with path and scope checks', async () => {
  const sheets = { kind: 'sheets', mount: 'one' }
  await validateRpc(workspace, sheets, 'workbook:find-cells', [{ sessionId: 'session' }])
  await validateRpc(workspace, sheets, 'workbook:read-row-outline', [{ sessionId: 'session' }])
  await validateRpc(workspace, sheets, 'workbook:reopen', [path.resolve('safe/book.xlsx')])
  await assert.rejects(
    validateRpc(workspace, sheets, 'workbook:reopen', [path.resolve('outside/book.xlsx')]),
    { status: 403 },
  )
  await validateRpc(workspace, { kind: 'docs', mount: 'one' }, 'docs:confirm-document-replace', [])
  await validateRpc(workspace, { kind: 'docs', mount: 'one' }, 'app:get-document-theme', [])
  await validateRpc(workspace, { kind: 'pdf', mount: 'one' }, 'pdf:list-digital-signatures', [
    path.resolve('safe/report.pdf'),
  ])
  await assert.rejects(
    validateRpc(workspace, { kind: 'pdf', mount: 'one' }, 'pdf:list-digital-signatures', [
      path.resolve('outside/report.pdf'),
    ]),
    { status: 403 },
  )
})

test('mail merge uses the mounted picker and checks write access', async () => {
  const tab = { kind: 'docs', mount: 'one' }
  const readOnly = { ...workspace, get: () => ({ readOnly: true }) }
  await validateRpc(readOnly, tab, 'docs:merge-data-source', [])
  await assert.rejects(
    validateRpc(readOnly, tab, 'docs:merge-output', [{ mode: 'single', files: [] }]),
    { status: 403 },
  )
  await validateRpc(workspace, tab, 'docs:merge-output', [{ mode: 'single', files: [] }])
  await assert.rejects(validateRpc(workspace, { ...tab, kind: 'html' }, 'docs:merge-output', []), {
    status: 403,
  })
})

test('wiki operations validate mount liveness, source paths and write access', async () => {
  const tab = { kind: 'markdown', mount: 'one' }
  const readOnly = { ...workspace, get: () => ({ readOnly: true }) }
  await validateRpc(readOnly, tab, 'markdown:wiki-graph', [])
  await assert.rejects(
    validateRpc(readOnly, tab, 'markdown:create-wiki-note', [{ target: 'New' }]),
    { status: 403 },
  )
  await validateRpc(workspace, tab, 'markdown:create-wiki-note', [{ target: 'New' }])
  await assert.rejects(
    validateRpc(workspace, tab, 'markdown:resolve-wiki-links', [
      { fromPath: path.resolve('outside/A.md'), targets: ['A'] },
    ]),
    { status: 403 },
  )
  await assert.rejects(
    validateRpc(workspace, tab, 'markdown:remember-wiki-fragment', [
      path.resolve('outside/A.md'),
      'Heading',
    ]),
    { status: 403 },
  )
  const drifted = {
    ...workspace,
    resolve: async () => {
      throw Object.assign(new Error('mount changed'), { status: 403 })
    },
  }
  for (const channel of ['markdown:wiki-graph', 'markdown:wiki-tags', 'markdown:list-wiki-notes']) {
    await assert.rejects(validateRpc(drifted, tab, channel, []), { status: 403 })
    await assert.rejects(validateRpc(workspace, { ...tab, kind: 'docs' }, channel, []), {
      status: 403,
    })
  }
})

test('workbook password prompts and controls cannot cross the browser RPC bridge', async () => {
  for (const channel of [
    'workbook:set-password',
    'workbook:password-prompt',
    'workbook:password-reply',
  ]) {
    await assert.rejects(validateRpc(workspace, { kind: 'sheets', mount: 'one' }, channel, []), {
      status: 403,
    })
  }
})

test('desktop knowledge libraries remain inaccessible through browser RPC', async () => {
  for (const kind of ['docs', 'sheets', 'markdown']) {
    for (const channel of ['kb:list', 'kb:query', 'kb:create']) {
      await assert.rejects(validateRpc(workspace, { kind, mount: 'one' }, channel, []), {
        status: 403,
      })
    }
  }
})

test('automatic menu probes do not grant desktop clipboard access', async () => {
  await assert.rejects(
    validateRpc(workspace, { kind: 'slides', mount: 'one' }, 'slides:clipboard-probe', []),
    { status: 403 },
  )
})
