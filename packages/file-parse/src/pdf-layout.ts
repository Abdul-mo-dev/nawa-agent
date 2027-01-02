import type { RagBlock } from './rag-types'

interface Run {
  str: string
  transform: number[]
  width: number
  height: number
  dir: string
}
interface Cell {
  x: number
  end: number
  text: string
}
interface Line {
  y: number
  size: number
  cells: Cell[]
}

/** Only override pdf.js order when multiple baselines show the same gutters.
 * Rotated and RTL pages keep the original text order. */
export function layoutBlocks(items: Run[]): RagBlock[] | undefined {
  const runs = items.filter((item) => item.str.trim())
  if (runs.some((r) => r.dir !== 'ltr' || r.transform[1] || r.transform[2] || r.transform[0]! <= 0))
    return
  runs.sort((a, b) => b.transform[5]! - a.transform[5]! || a.transform[4]! - b.transform[4]!)
  const lines: Line[] = []
  for (const r of runs) {
    const x = r.transform[4]!,
      y = r.transform[5]!,
      size = r.height || r.transform[0]!
    let line = lines.at(-1)
    if (!line || line.y - y > 0.4 * Math.min(size, line.size)) {
      line = { y, size, cells: [] }
      lines.push(line)
    }
    line.cells.push({ x, end: x + r.width, text: r.str })
  }
  for (const line of lines) {
    const cells: Cell[] = []
    for (const c of line.cells.sort((a, b) => a.x - b.x)) {
      const last = cells.at(-1)
      if (!last || c.x - last.end > line.size * 1.5) cells.push(c)
      else {
        last.text += (c.x - last.end > line.size * 0.2 ? ' ' : '') + c.text
        last.end = Math.max(last.end, c.end)
      }
    }
    line.cells = cells
  }
  const blocks: RagBlock[] = []
  let detected = false
  for (let i = 0; i < lines.length;) {
    const first = lines[i]!,
      width = first.cells.length
    let end = i + 1
    while (width >= 2 && end < lines.length) {
      const next = lines[end]!
      if (
        next.cells.length !== width ||
        lines[end - 1]!.y - next.y > first.size * 3 ||
        !next.cells.every(
          (c, j) =>
            Math.min(Math.abs(c.x - first.cells[j]!.x), Math.abs(c.end - first.cells[j]!.end)) <
            first.size * 1.5,
        )
      )
        break
      end++
    }
    if (end - i < 3) {
      blocks.push({
        kind: 'paragraph',
        text: first.cells.map((c) => c.text).join(' '),
        headings: [],
        locator: 'line ' + (i + 1),
      })
      i++
      continue
    }
    detected = true
    const band = lines.slice(i, end)
    const numeric = band
      .slice(1)
      .filter((line) => line.cells.some((c) => /^[\s$€£¥(+-]*\d[\d.,% )]*$/.test(c.text))).length
    if (width === 2 && numeric < (band.length - 1) / 2) {
      for (let j = 0; j < 2; j++)
        blocks.push({
          kind: 'paragraph',
          text: band.map((l) => l.cells[j]!.text).join('\n'),
          headings: ['Column ' + (j + 1)],
          locator: 'column ' + (j + 1) + ', lines ' + (i + 1) + '–' + end,
        })
    } else {
      const context = 'Possible headers: ' + first.cells.map((c) => c.text).join(' | ')
      for (const [j, line] of band.entries())
        blocks.push({
          kind: 'row',
          text: line.cells.map((c) => c.text).join(' | '),
          headings: ['Aligned rows at line ' + (i + 1)],
          locator: 'line ' + (i + j + 1),
          rowStart: j + 1,
          rowEnd: j + 1,
          context,
        })
    }
    i = end
  }
  return detected ? blocks : undefined
}
