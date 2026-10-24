import { expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { editorExtensions } from '../src/renderer/editor/extensions'
import {
  buildCoverNodes,
  COVER_PRESETS,
  COVER_START_MARK,
  coverPageRange,
  insertCoverPage,
  removeCoverPage,
} from '../src/renderer/editor/cover-pages'

it.each(['remove', 'replace'] as const)('can %s a cover saved before the rebrand', (action) => {
  const legacy = buildCoverNodes(COVER_PRESETS[0]).map((node) => ({
    ...node,
    attrs: {
      ...node.attrs,
      hiddenBookmarks: (node.attrs?.hiddenBookmarks as string[] | undefined)?.map((name) =>
        name.replace('_Nawa', '_GenOffice'),
      ),
    },
  }))
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: {
      type: 'doc',
      content: [
        ...legacy,
        { type: 'docParagraph', content: [{ type: 'text', text: 'Existing content' }] },
      ],
    },
  })
  try {
    expect(coverPageRange(editor.state.doc)).not.toBeNull()
    if (action === 'remove') {
      expect(removeCoverPage(editor)).toBe(true)
      expect(coverPageRange(editor.state.doc)).toBeNull()
      expect(editor.state.doc.textContent).toBe('Existing content')
    } else {
      insertCoverPage(editor, COVER_PRESETS[1])
      const serialized = JSON.stringify(editor.getJSON())
      expect(serialized).not.toContain('_GenOfficeCoverPage')
      expect(serialized.split(`"${COVER_START_MARK}"`)).toHaveLength(2)
      expect(editor.state.doc.lastChild?.textContent).toBe('Existing content')
    }
  } finally {
    editor.destroy()
  }
})
