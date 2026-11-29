import type { RangeBounds } from '@nawa/xlsx-gateway/domain/cell-address'
import type { CellScalar } from '@nawa/xlsx-gateway/domain/workbook.types'

interface ConstantFill {
  readonly startRow: number
  readonly endRow: number
  readonly startColumn: number
  readonly endColumn: number
  readonly value: CellScalar
}

interface ClippedFill extends ConstantFill {
  readonly priority: number
}

export interface FillSegment {
  readonly startColumn: number
  readonly endColumn: number
  readonly value: CellScalar
  readonly priority: number
}

interface FillBand {
  readonly startRow: number
  endRow: number
  readonly segments: FillSegment[]
}

interface SweepEvents {
  readonly add: number[]
  readonly remove: number[]
}

function sweepEvent(events: Map<number, SweepEvents>, position: number): SweepEvents {
  let event = events.get(position)
  if (!event) {
    event = { add: [], remove: [] }
    events.set(position, event)
  }
  return event
}

function heapPush(heap: number[], value: number, fills: readonly ClippedFill[]): void {
  heap.push(value)
  let index = heap.length - 1
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2)
    if (fills[heap[parent]!]!.priority >= fills[value]!.priority) break
    heap[index] = heap[parent]!
    index = parent
  }
  heap[index] = value
}

function heapPop(heap: number[], fills: readonly ClippedFill[]): void {
  const tail = heap.pop()
  if (tail === undefined || heap.length === 0) return
  let index = 0
  while (true) {
    const left = index * 2 + 1
    if (left >= heap.length) break
    const right = left + 1
    const child =
      right < heap.length && fills[heap[right]!]!.priority > fills[heap[left]!]!.priority
        ? right
        : left
    if (fills[heap[child]!]!.priority <= fills[tail]!.priority) break
    heap[index] = heap[child]!
    index = child
  }
  heap[index] = tail
}

function winningColumnSegments(
  fills: readonly ClippedFill[],
  rowActive: ReadonlySet<number>,
): FillSegment[] {
  const events = new Map<number, SweepEvents>()
  for (const fillIndex of rowActive) {
    const fill = fills[fillIndex]!
    sweepEvent(events, fill.startColumn).add.push(fillIndex)
    sweepEvent(events, fill.endColumn + 1).remove.push(fillIndex)
  }
  const points = [...events.keys()].sort((left, right) => left - right)
  const columnActive = new Set<number>()
  const heap: number[] = []
  const segments: FillSegment[] = []
  for (let at = 0; at + 1 < points.length; at += 1) {
    const point = points[at]!
    const event = events.get(point)!
    for (const fillIndex of event.remove) columnActive.delete(fillIndex)
    for (const fillIndex of event.add) {
      columnActive.add(fillIndex)
      heapPush(heap, fillIndex, fills)
    }
    while (heap[0] !== undefined && !columnActive.has(heap[0])) heapPop(heap, fills)
    const winnerIndex = heap[0]
    const nextPoint = points[at + 1]!
    if (winnerIndex === undefined || nextPoint <= point) continue
    const winner = fills[winnerIndex]!
    const previous = segments[segments.length - 1]
    if (previous?.priority === winner.priority && previous.endColumn + 1 === point) {
      segments[segments.length - 1] = { ...previous, endColumn: nextPoint - 1 }
    } else {
      segments.push({
        startColumn: point,
        endColumn: nextPoint - 1,
        value: winner.value,
        priority: winner.priority,
      })
    }
  }
  return segments
}

function sameFillSegments(left: readonly FillSegment[], right: readonly FillSegment[]): boolean {
  return (
    left.length === right.length &&
    left.every(
      (segment, index) =>
        segment.startColumn === right[index]?.startColumn &&
        segment.endColumn === right[index]?.endColumn &&
        segment.priority === right[index]?.priority,
    )
  )
}

export function buildFillBands(fills: readonly ConstantFill[], bounds: RangeBounds): FillBand[] {
  const clipped: ClippedFill[] = []
  fills.forEach((fill, priority) => {
    const startRow = Math.max(fill.startRow, bounds.startRow)
    const endRow = Math.min(fill.endRow, bounds.endRow)
    const startColumn = Math.max(fill.startColumn, bounds.startColumn)
    const endColumn = Math.min(fill.endColumn, bounds.endColumn)
    if (startRow > endRow || startColumn > endColumn) return
    clipped.push({
      startRow,
      endRow,
      startColumn,
      endColumn,
      value: fill.value,
      priority,
    })
  })
  if (clipped.length === 0) return []

  const events = new Map<number, SweepEvents>()
  clipped.forEach((fill, fillIndex) => {
    sweepEvent(events, fill.startRow).add.push(fillIndex)
    sweepEvent(events, fill.endRow + 1).remove.push(fillIndex)
  })
  const points = [...events.keys()].sort((left, right) => left - right)
  const rowActive = new Set<number>()
  const bands: FillBand[] = []
  for (let at = 0; at + 1 < points.length; at += 1) {
    const point = points[at]!
    const event = events.get(point)!
    for (const fillIndex of event.remove) rowActive.delete(fillIndex)
    for (const fillIndex of event.add) rowActive.add(fillIndex)
    if (rowActive.size === 0) continue
    const segments = winningColumnSegments(clipped, rowActive)
    if (segments.length === 0) continue
    const endRow = points[at + 1]! - 1
    const previous = bands[bands.length - 1]
    if (
      previous &&
      previous.endRow + 1 === point &&
      sameFillSegments(previous.segments, segments)
    ) {
      previous.endRow = endRow
    } else {
      bands.push({ startRow: point, endRow, segments })
    }
  }
  return bands
}

export function fillSegmentAt(
  bands: readonly FillBand[],
  row: number,
  column: number,
): FillSegment | undefined {
  let low = 0
  let high = bands.length - 1
  let band: FillBand | undefined
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    const candidate = bands[middle]!
    if (row < candidate.startRow) high = middle - 1
    else if (row > candidate.endRow) low = middle + 1
    else {
      band = candidate
      break
    }
  }
  if (!band) return undefined
  low = 0
  high = band.segments.length - 1
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    const segment = band.segments[middle]!
    if (column < segment.startColumn) high = middle - 1
    else if (column > segment.endColumn) low = middle + 1
    else return segment
  }
  return undefined
}

export function filledAreaInRange(bands: readonly FillBand[], bounds: RangeBounds): number {
  let area = 0
  for (const band of bands) {
    const startRow = Math.max(bounds.startRow, band.startRow)
    const endRow = Math.min(bounds.endRow, band.endRow)
    if (startRow > endRow) continue
    const rowCount = endRow - startRow + 1
    for (const segment of band.segments) {
      const startColumn = Math.max(bounds.startColumn, segment.startColumn)
      const endColumn = Math.min(bounds.endColumn, segment.endColumn)
      if (startColumn <= endColumn) area += rowCount * (endColumn - startColumn + 1)
    }
  }
  return area
}
