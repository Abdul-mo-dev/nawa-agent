import { attr, children, descendants, innerText, officeText, type XmlNode } from './rag-xml'
import type { RagBlock } from './rag-types'

/** Read diagram labels and actual source/destination edges, without guessing spatial meaning. */
export function diagramText(root: XmlNode) {
  const labels = new Map<string, string>()
  for (const pt of descendants(root, 'pt')) {
    const label = officeText(pt)
    if (label && attr(pt, 'modelId')) labels.set(attr(pt, 'modelId'), label)
  }
  const lines = [...labels.values()]
  for (const edge of descendants(root, 'cxn')) {
    const from = labels.get(attr(edge, 'srcId')),
      to = labels.get(attr(edge, 'destId'))
    if (from && to) lines.push(from + ' → ' + to)
  }
  return lines.join('\n')
}

function points(node: XmlNode | undefined) {
  const result = new Map<string, string>()
  if (node)
    for (const pt of descendants(node, 'pt')) {
      const v = children(pt, 'v')[0]
      if (v && attr(pt, 'idx')) result.set(attr(pt, 'idx'), innerText(v))
    }
  return result
}

/** Series caches can be sparse. Join by point index, never by position in the XML. */
export function chartRows(root: XmlNode): RagBlock[] {
  const title = descendants(root, 'title')[0]
  const heading = (title && officeText(title)) || 'Chart'
  const blocks: RagBlock[] = []
  for (const [i, series] of descendants(root, 'ser').entries()) {
    const label = children(series, 'tx')[0]
    const name = (label && descendants(label, 'v').map(innerText).join(' ')) || 'Series ' + (i + 1)
    const x = points(children(series, 'cat')[0] ?? children(series, 'xVal')[0])
    const y = points(children(series, 'val')[0] ?? children(series, 'yVal')[0])
    for (const [index, value] of y) {
      blocks.push({
        kind: 'row',
        headings: [heading, name],
        context: 'Saved chart data: category or X | value or Y',
        text: (x.get(index) ?? '[missing category]') + ' | ' + value,
        locator: 'series ' + (i + 1) + ', point index ' + index,
      })
    }
  }
  return blocks
}
