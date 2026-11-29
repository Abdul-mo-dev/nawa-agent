import { journalCellContentAt, swapPosition, toSwapSpans, type EditJournal } from './edit-journal'
// Modified for Nawa: adapted document comparison and mail-merge workflows.
/**
 * Double-click preview for pictures embedded in cells. Univer's own
 * double-click starts editing the host cell; when the pointer lands on a
 * cell whose content is a picture, the viewer opens instead and the edit
 * is swallowed.
 */
import { isGridKeyTarget } from './clear-selection-keyboard'
import type { PictureAnchor } from './picture-paste'

export interface CellImagePreviewHost {
  /// True while a cell editor is open; double-clicks must keep editing.
  isCellEditing(): boolean
  /// The grid cell under a viewport point, or null off the sheet canvas.
  cellAtPoint(clientX: number, clientY: number): PictureAnchor | null
  /// Opens the viewer when the cell holds a picture; false passes the
  /// double-click through to Univer.
  openPreview(row: number, column: number): boolean
}

export function installCellImagePreview(
  gridHost: HTMLElement,
  host: CellImagePreviewHost,
): () => void {
  const onDoubleClick = (event: MouseEvent): void => {
    if (event.defaultPrevented || event.button !== 0) return
    if (host.isCellEditing() || !isGridKeyTarget(event.target)) return
    const cell = host.cellAtPoint(event.clientX, event.clientY)
    if (!cell || !host.openPreview(cell.row, cell.column)) return
    // The viewer took the gesture; Univer must not start editing the cell.
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  gridHost.addEventListener('dblclick', onDoubleClick, true)
  return () => gridHost.removeEventListener('dblclick', onDoubleClick, true)
}

/** File pictures follow structural edits; value edits replace the picture. */
export function projectFileCellImages<T extends { row: number; column: number }>(
  images: readonly T[],
  journal: EditJournal,
  sheetId: string,
): T[] {
  const projected: T[] = []
  for (const image of images) {
    let row = image.row,
      column = image.column,
      removed = false
    for (const op of journal.structuralOps.get(sheetId) ?? []) {
      if (!('index' in op)) continue
      const cols = op.kind === 'insert-cols' || op.kind === 'remove-cols'
      let value = cols ? column : row
      if (op.kind === 'move-rows') value = swapPosition(value, toSwapSpans(op))
      else if (op.kind === 'remove-rows' || op.kind === 'remove-cols') {
        if (value >= op.index && value < op.index + op.count) {
          removed = true
          break
        }
        if (value >= op.index + op.count) value -= op.count
      } else if (value >= op.index) value += op.count
      if (cols) column = value
      else row = value
    }
    if (removed) continue
    const content = journalCellContentAt(journal, sheetId, row, column)
    if (content.found && (content.value !== '#VALUE!' || content.formula)) continue
    projected.push({ ...image, row, column })
  }
  return projected
}
