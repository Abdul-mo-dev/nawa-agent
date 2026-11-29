import { expect, it } from 'vitest'
import { projectFileCellImages } from '../src/renderer/cell-image-preview'
import {
  createEditJournal,
  recordCellImageAdd,
  recordNotePicture,
  recordSheetDuplicate,
  recordStructuralOp,
  toSaveCellImageAdds,
} from '../src/renderer/edit-journal'

it('moves file pictures through row insertion and drops a deleted picture', () => {
  const journal = createEditJournal()
  recordStructuralOp(journal, 's', { kind: 'insert-rows', index: 2, count: 3 })
  const file = [
    { id: 'one', row: 4, column: 2 },
    { id: 'two', row: 0, column: 0 },
  ]
  expect(projectFileCellImages(file, journal, 's')).toEqual([
    { id: 'one', row: 7, column: 2 },
    file[1],
  ])
  recordStructuralOp(journal, 's', { kind: 'remove-rows', index: 7, count: 1 })
  expect(projectFileCellImages(file, journal, 's')).toEqual([file[1]])
})

it('keeps pending cell and note pictures with a duplicated sheet', () => {
  const journal = createEditJournal()
  recordCellImageAdd(journal, {
    sheetId: 's',
    row: 4,
    column: 2,
    mediaType: 'image/png',
    dataUrl: 'data:image/png;base64,AAAA',
  })
  recordNotePicture(journal, {
    sheetId: 's',
    row: 5,
    column: 1,
    picture: {
      mediaType: 'image/png',
      dataUrl: 'data:image/png;base64,AAAA',
      widthPx: 2,
      heightPx: 1,
      name: 'photo.png',
    },
  })
  recordSheetDuplicate(journal, 'copy', 'Copy', 's')
  recordStructuralOp(journal, 'copy', { kind: 'insert-cols', index: 1, count: 2 })
  expect(toSaveCellImageAdds(journal).find((entry) => entry.sheetId === 'copy')).toMatchObject({
    row: 4,
    column: 4,
  })
  expect(journal.notePictures.find((entry) => entry.sheetId === 'copy')).toMatchObject({
    row: 5,
    column: 3,
  })
  expect(journal.notePictures.find((entry) => entry.sheetId === 's')).toMatchObject({
    row: 5,
    column: 1,
  })
})
