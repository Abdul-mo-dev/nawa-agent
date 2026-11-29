import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileActionContext } from '../src/renderer/file-actions'

const actions = vi.hoisted(() => ({ generation: 1, build: vi.fn() }))
vi.mock('../src/renderer/file-actions', () => ({
  buildDocBytes: actions.build,
  currentDocGeneration: () => actions.generation,
}))
import { buildMailMergeFiles } from '../src/renderer/mail-merge/output'

const ctx = {
  editor: {
    getJSON: () => ({
      type: 'doc',
      content: [{ type: 'docParagraph', content: [{ type: 'text', text: 'Hello' }] }],
    }),
  },
  doc: { fileName: 'template.docx' },
} as unknown as FileActionContext
const request = {
  mode: 'perRecord' as const,
  fields: ['Name'],
  records: [{ Name: 'Ada' }, { Name: 'Grace' }],
  namePattern: '',
}

beforeEach(() => {
  actions.generation = 1
  actions.build.mockReset()
})

describe('mail merge document lifecycle', () => {
  it('aborts if the document changes during serialization', async () => {
    actions.build.mockImplementation(async () => {
      actions.generation++
      return new Uint8Array([1])
    })
    await expect(buildMailMergeFiles(ctx, request)).rejects.toThrow()
    expect(actions.build).toHaveBeenCalledTimes(1)
  })

  it('does not silently skip a recipient whose serialization fails', async () => {
    actions.build.mockResolvedValueOnce(new Uint8Array([1])).mockResolvedValueOnce(null)
    await expect(buildMailMergeFiles(ctx, request)).rejects.toThrow()
  })

  it('returns a document for every recipient without changing the template', async () => {
    actions.build.mockResolvedValue(new Uint8Array([1]))
    const before = ctx.editor!.getJSON()
    const files = await buildMailMergeFiles(ctx, request)
    expect(files.map((file) => file.name)).toEqual(['Ada.docx', 'Grace.docx'])
    expect(ctx.editor!.getJSON()).toEqual(before)
  })
})
