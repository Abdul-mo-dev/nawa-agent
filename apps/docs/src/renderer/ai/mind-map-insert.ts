import type { Editor } from '@tiptap/core'
import { rasterizeMindMapSvg } from '@nawa/ui'
import { currentDocGeneration } from '../file-actions'

/** Keep asynchronous image preparation from inserting into a changed or newly opened file. */
export async function insertMindMapPicture(
  editor: Editor,
  svg: string,
  size: { width: number; height: number },
  canInsert: () => boolean,
): Promise<void> {
  const doc = editor.state.doc
  const generation = currentDocGeneration()
  const { to } = editor.state.selection
  if (editor.isDestroyed || !editor.isEditable || !canInsert())
    throw new Error('Document unavailable')
  const { dataUrl } = await rasterizeMindMapSvg(svg, size)
  if (
    editor.isDestroyed ||
    !editor.isEditable ||
    editor.state.doc !== doc ||
    currentDocGeneration() !== generation ||
    !canInsert()
  )
    throw new Error('Document changed during image preparation')
  const scale = Math.min(1, 620 / size.width)
  const widthPx = Math.max(1, Math.round(size.width * scale))
  const heightPx = Math.max(1, Math.round(size.height * scale))
  const inserted = editor
    .chain()
    .focus()
    .insertContentAt(to, {
      type: 'docProtected',
      attrs: {
        docxIndex: null,
        blockType: 'image',
        label: 'Mind map',
        imageDataUrl: dataUrl,
        imageWidthPx: widthPx,
        imageHeightPx: heightPx,
        genImage: {
          base64: dataUrl.slice(dataUrl.indexOf(',') + 1),
          mime: 'image/png',
          widthPx,
          heightPx,
          altText: 'Mind map',
        },
      },
    })
    .run()
  if (!inserted) throw new Error('Could not insert map picture')
}
