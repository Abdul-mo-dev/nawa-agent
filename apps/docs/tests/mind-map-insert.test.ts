import { beforeEach, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/core'
import { insertMindMapPicture } from '../src/renderer/ai/mind-map-insert'

const rasterize = vi.hoisted(() => vi.fn())
const generation = vi.hoisted(() => ({ current: 1 }))
vi.mock('@nawa/ui', () => ({ rasterizeMindMapSvg: rasterize }))
vi.mock('../src/renderer/file-actions', () => ({ currentDocGeneration: () => generation.current }))

let release: (value: { dataUrl: string }) => void
beforeEach(() => {
  generation.current = 1
  rasterize.mockReset().mockImplementation(
    () =>
      new Promise((done) => {
        release = done
      }),
  )
})
function fixture() {
  const command = { focus: vi.fn(), insertContentAt: vi.fn(), run: vi.fn(() => true) }
  command.focus.mockReturnValue(command)
  command.insertContentAt.mockReturnValue(command)
  const editor = {
    state: { doc: {}, selection: { from: 2, to: 8 } },
    isDestroyed: false,
    isEditable: true,
    chain: vi.fn(() => command),
  }
  return { editor, command, typed: editor as unknown as Editor }
}
const finish = () => release({ dataUrl: 'data:image/png;base64,AAAA' })
const size = { width: 1000, height: 300 }

it('inserts after the captured selection, retaining source text and using the normal picture save model', async () => {
  const { editor, command, typed } = fixture()
  const result = insertMindMapPicture(typed, '<svg/>', size, () => true)
  editor.state.selection = { from: 22, to: 28 }
  finish()
  await result
  expect(command.insertContentAt).toHaveBeenCalledWith(
    8,
    expect.objectContaining({
      type: 'docProtected',
      attrs: expect.objectContaining({
        genImage: expect.objectContaining({ mime: 'image/png', widthPx: 620, heightPx: 186 }),
      }),
    }),
  )
})

for (const change of ['document', 'generation', 'editable', 'destroyed', 'authority'] as const) {
  it(`refuses insertion when ${change} changes during image preparation`, async () => {
    const { editor, command, typed } = fixture()
    let allowed = true
    const result = insertMindMapPicture(typed, '<svg/>', size, () => allowed)
    const assertion = expect(result).rejects.toThrow('Document changed')
    if (change === 'document') editor.state.doc = {}
    if (change === 'generation') generation.current++
    if (change === 'editable') editor.isEditable = false
    if (change === 'destroyed') editor.isDestroyed = true
    if (change === 'authority') allowed = false
    finish()
    await assertion
    expect(command.run).not.toHaveBeenCalled()
  })
}
