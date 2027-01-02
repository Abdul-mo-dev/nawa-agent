import type { RagBlock, RagDocument } from '@nawa/file-parse'
import type { DocumentLocation, ExtractionDetails } from '../../shared/document-read'
import type { WorkspaceFileText } from '../../shared/home-api'
import type { FileSearchHit } from '../../shared/file-search-api'
import { hashText } from './config'
import { terms } from './lexical'

const normal = (s: string) => s.normalize('NFKC').toLowerCase().trim()
// Older cached Markdown can contain null placeholders for skipped heading levels.
const headingsOf = (b: RagBlock) => b.headings.filter((h) => typeof h === 'string' && h.length)
function matches(b: RagBlock, format: string, location: DocumentLocation) {
  const headings = headingsOf(b)
  const { page, slide, sheet, section, table } = location
  if ((page !== undefined && b.page !== page) || (slide !== undefined && b.slide !== slide))
    return false
  if (sheet && normal(b.sheet ?? '') !== normal(sheet)) return false
  if (section) {
    const target = normal(section).split('>').map(normal)
    if (
      target.length === 1
        ? !headings.some((h) => normal(h) === target[0])
        : !target.every((h, i) => normal(headings[i] ?? '') === h)
    )
      return false
  }
  if (!table) return true
  if (b.kind !== 'row' && b.kind !== 'table') return false
  if (b.table) return normal(b.table) === normal(table)
  if (b.sheet)
    return headings.slice(headings.indexOf(b.sheet) + 1).some((h) => normal(h) === normal(table))
  return table === '1' && ['csv', 'tsv'].includes(format)
}

export function warningsFor(doc: RagDocument) {
  const warnings = doc.warnings.slice(0, 6).map((w) => w.slice(0, 400))
  if (doc.warnings.length > 6) warnings.push('Additional extraction warnings omitted.')
  return warnings
}
// A decoded document is immutable. Keep one location's offsets with it so
// consecutive pages can seek directly without retaining arbitrary queries.
type BlockRanges = { scope: string; ends: number[]; blocks: RagBlock[] }
const ranges = new WeakMap<RagDocument, BlockRanges>()
function rangesFor(doc: RagDocument, location?: DocumentLocation): BlockRanges {
  const scope = JSON.stringify(location ?? null)
  const cached = ranges.get(doc)
  if (cached?.scope === scope) return cached
  const blocks = location ? doc.blocks.filter((b) => matches(b, doc.format, location)) : doc.blocks
  let total = 0
  const ends = blocks.map((b, i) => (total += (i ? 2 : 0) + b.text.length))
  const result = { scope, blocks, ends }
  ranges.set(doc, result)
  return result
}
export function readDocument(
  doc: RagDocument,
  source: ExtractionDetails['source'],
  offset: number,
  maxChars: number,
  location?: DocumentLocation,
): WorkspaceFileText {
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isInteger(maxChars) ||
    maxChars < 1 ||
    maxChars > 12000
  )
    throw new Error('Invalid read range.')
  const partial = doc.partial,
    warnings = warningsFor(doc)
  if (!location && doc.sourceText !== undefined) {
    const text = doc.sourceText.slice(offset, offset + maxChars)
    return {
      ok: true,
      text,
      totalChars: doc.sourceText.length,
      offset,
      extraction: {
        locator: 'source characters ' + offset + '–' + (offset + text.length),
        partial,
        warnings,
        source,
      },
    }
  }
  const { blocks, ends } = rangesFor(doc, location)
  const total = ends.at(-1) ?? 0
  let text = '',
    first = '',
    last = ''
  let low = 0,
    high = ends.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (ends[mid]! <= offset) low = mid + 1
    else high = mid
  }
  for (let i = low; i < blocks.length; i++) {
    const start = i ? ends[i - 1]! : 0
    if (start >= offset + maxChars) break
    const b = blocks[i]!
    const piece = (i ? '\n\n' + b.text : b.text).slice(
      Math.max(0, offset - start),
      offset + maxChars - start,
    )
    if (!first) first = b.locator
    last = b.locator
    text += piece
  }
  if (!blocks.length)
    throw new Error(
      'No extracted content matches that location. Inspect the saved file for available sections, pages, sheets, slides or tables.',
    )
  const label = first === last ? first : first + ' – ' + last
  const scope = location
    ? Object.entries(location)
        .map(([k, v]) => k + ' ' + v)
        .join(', ') + ', '
    : ''
  return {
    ok: true,
    text,
    totalChars: total,
    offset,
    extraction: {
      locator: (scope + label + ', characters ' + offset + '–' + (offset + text.length)).slice(
        0,
        500,
      ),
      source,
      partial,
      warnings,
    },
  }
}

// Matching uses normalized UTF-16 offsets. Map back to the original grapheme
// when the apparent span misses the term (ligatures and combining marks).
function originalOffset(text: string, at: number, term: string): number {
  if (at < 0 || normal(text.slice(at, at + term.length)) === term) return at
  let pos = 0
  for (const { segment, index } of new Intl.Segmenter(undefined, {
    granularity: 'grapheme',
  }).segment(text)) {
    pos += segment.normalize('NFKC').toLowerCase().length
    if (pos > at) return index
  }
  return 0
}

/** Local candidate search for files with no usable vector generation. No embedding requests. */
export function directHit(
  path: string,
  sourceHash: string,
  doc: RagDocument,
  query: string,
  limit: number,
): { hit: FileSearchHit; score: number } | undefined {
  const phrase = normal(query),
    words = [...new Set(terms(query))].slice(0, 32)
  let best: { score: number; block: RagBlock; index: number; at: number; term: string } | undefined
  for (const [index, block] of doc.blocks.entries()) {
    const body = block.text.normalize('NFKC').toLowerCase(),
      full = normal(block.headings.join(' ') + ' ' + (block.context ?? ''))
    const exact = body.indexOf(phrase)
    let at = exact,
      term = phrase,
      score = exact >= 0 ? 2 : 0
    for (const word of words) {
      const position = body.indexOf(word)
      if (position >= 0) {
        if (at < 0) {
          at = position
          term = word
        }
        score += 1 / words.length
      } else if (full.includes(word)) score += 0.5 / words.length
    }
    if (score > 0 && (!best || score > best.score)) best = { score, block, index, at, term }
  }
  if (!best) return
  const { block, index, term } = best
  const at = originalOffset(block.text, best.at, term)
  const start = Math.max(0, at - Math.floor(limit / 3))
  const text = block.text.slice(start, start + limit)
  if (!text.trim()) return
  const locator = block.locator.slice(0, 400)
  const citation =
    'RAG:' +
    hashText(path).slice(0, 12) +
    ':' +
    sourceHash.slice(0, 12) +
    ':direct-' +
    index +
    '-' +
    start
  return {
    score: best.score,
    hit: {
      path,
      sourceHash,
      name: doc.title,
      excerpt: text,
      snippet: [{ text: text.slice(0, 400), hit: true }],
      chunks: [
        {
          citation,
          locator,
          text,
          truncated: text.length !== block.text.length,
          metadata: {
            headings: headingsOf(block)
              .slice(0, 8)
              .map((h) => h.slice(0, 120)),
            page: block.page,
            sheet: block.sheet,
            slide: block.slide,
            table: block.table,
            kind: block.kind,
            context: block.context?.slice(0, 240),
            source: 'direct',
          },
        },
      ],
    },
  }
}
