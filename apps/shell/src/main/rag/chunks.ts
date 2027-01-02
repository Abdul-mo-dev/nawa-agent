// Modified for Nawa: product branding and upgrade compatibility.
import type { RagBlock, RagDocument } from '@nawa/file-parse'
import type { RagSettings } from '../../shared/rag-api'
import { hashText } from './config'
import type { EmbeddingProvider } from './embedding'
import { boundary, suffixLength, topicChange } from './boundaries'
export interface RagChunk {
  ordinal: number
  text: string
  embeddingText: string
  hash: string
  locator: string
  metadata: Omit<RagBlock, 'text'> & {
    title: string
    format: string
    charStart?: number
    charEnd?: number
    parentOrdinal?: number
  }
}
const clip = (text: string, length: number): string =>
  Array.from(text.slice(0, length * 2))
    .slice(0, length)
    .join('')
function groupKey(block: RagBlock): string {
  return JSON.stringify([
    block.kind,
    block.headings,
    block.page,
    block.sheet,
    block.table,
    block.slide,
    block.context,
  ])
}
/** Pack adjacent same-section blocks, never across sheets/pages/slides or code/table boundaries. */
export function draftBlocks(doc: RagDocument, targetChars: number): RagBlock[] {
  const out: RagBlock[] = []
  let current: RagBlock | undefined
  for (const raw of doc.blocks) {
    if (!raw.text.trim()) continue
    const block = { ...raw, headings: raw.headings.filter(Boolean) }
    if (
      current &&
      groupKey(current) === groupKey(block) &&
      current.text.length + block.text.length + 2 <= targetChars &&
      !['outline', 'row', 'record'].includes(block.kind) &&
      !(block.kind === 'paragraph' && topicChange(current.text, block.text))
    ) {
      current.text += '\n\n' + block.text
      current.locator += `; ${block.locator}`
      if (block.rowEnd !== undefined) current.rowEnd = block.rowEnd
      if (block.lineEnd !== undefined) current.lineEnd = block.lineEnd
    } else {
      current = { ...block }
      out.push(current)
    }
  }
  return out
}
/** Final token measurement includes prefixes and structural context; no silent model truncation. */
export async function chunkDocument(
  doc: RagDocument,
  settings: RagSettings,
  countTokens: (text: string) => Promise<number>,
  signal?: AbortSignal,
  native?: EmbeddingProvider,
  previewLimit?: number,
): Promise<RagChunk[]> {
  const chunks: RagChunk[] = [],
    blocks = draftBlocks(doc, settings.chunkTokens * 3)
  const title = clip(doc.title, 120)
  let overhead: number | undefined
  for (let index = 0; index < blocks.length; index++) {
    let block = blocks[index]!
    signal?.throwIfAborted()
    const prefixFor = (b: RagBlock, limit = 160) =>
      settings.documentPrefix +
      `File: ${clip(title, limit)}\nFormat: ${doc.format}\nLocation: ${clip(b.locator, limit)}\nSection: ${clip(b.headings.join(' > '), limit)}\nType: ${b.kind}${b.context ? `\nContext: ${clip(b.context, limit)}` : ''}\n\n`
    // Only combine consecutive records when the complete batch fits, including its locator.
    if (block.kind === 'row' && block.rowStart !== undefined) {
      const first = block
      let end = index,
        size = first.text.length
      while (end + 1 < blocks.length) {
        const next = blocks[end + 1]!
        size += next.text.length + 2
        if (
          size > settings.chunkTokens * 3 ||
          next.rowStart !== blocks[end]!.rowEnd! + 1 ||
          groupKey(first) !== groupKey(next)
        )
          break
        end++
      }
      let low = index + 1,
        high = end,
        accepted = index
      while (low <= high) {
        const mid = Math.floor((low + high) / 2),
          last = blocks[mid]!
        const merged = {
          ...first,
          text: blocks
            .slice(index, mid + 1)
            .map((b) => b.text)
            .join('\n\n'),
          rowEnd: last.rowEnd,
          lineEnd: last.lineEnd,
          locator: first.locator + ' – ' + last.locator,
        }
        if (
          (await countTokens(prefixFor(merged) + merged.text)) <=
          Math.min(settings.chunkTokens, settings.maxInputTokens - 8)
        ) {
          block = merged
          accepted = mid
          low = mid + 1
        } else high = mid - 1
      }
      index = accepted
    }
    let prefix = prefixFor(block),
      headerTokens = await countTokens(prefix)
    for (const limit of [80, 40, 20, 10]) {
      if (headerTokens <= Math.min(settings.chunkTokens * 0.65, settings.maxInputTokens - 25)) break
      prefix = prefixFor(block, limit)
      headerTokens = await countTokens(prefix)
    }
    if (headerTokens >= settings.maxInputTokens - 24)
      throw new Error(
        'Structural context/prefix exceeds the embedding input limit. Increase max input tokens or shorten the document prefix.',
      )
    const target = Math.max(
      headerTokens + 24,
      Math.min(settings.chunkTokens, settings.maxInputTokens - 8),
    )
    const chars = Array.from(block.text)
    let start = 0
    while (start < chars.length) {
      signal?.throwIfAborted()
      let low = 1,
        high = Math.min(chars.length - start, Math.max(64, settings.maxInputTokens * 8)),
        take = high
      const textFor = (n: number) => chars.slice(start, start + n).join('')
      if ((await countTokens(prefix + textFor(high))) > target) {
        take = 0
        while (low <= high) {
          const mid = Math.floor((low + high) / 2)
          if ((await countTokens(prefix + textFor(mid))) <= target) {
            take = mid
            low = mid + 1
          } else high = mid - 1
        }
      }
      if (!take) throw new Error('Embedding input limit is too small for this document context.')
      if (start + take < chars.length) {
        take = await boundary(
          chars,
          start,
          take,
          block.kind === 'paragraph' || block.kind === 'notes',
          native,
        )
      }
      const text = textFor(take),
        embeddingText = prefix + text
      if ((await countTokens(embeddingText)) > settings.maxInputTokens)
        throw new Error('Chunk token validation failed; file was not committed.')
      const { text: _body, ...metadata } = block
      const fragmented = start > 0 || take < chars.length
      chunks.push({
        ordinal: chunks.length,
        text,
        embeddingText,
        hash: hashText(embeddingText),
        locator:
          block.locator + (fragmented ? `, text characters ${start + 1}–${start + take}` : ''),
        metadata: {
          ...metadata,
          locator: clip(metadata.locator, 1200),
          headings: metadata.headings.map((h) => clip(h, 500)),
          context: metadata.context ? clip(metadata.context, 2000) : undefined,
          title: clip(doc.title, 300),
          format: doc.format,
          ...(fragmented ? { charStart: start, charEnd: start + take } : {}),
        },
      })
      if (chunks.length > 50000)
        throw new Error(
          'File exceeds 50,000 chunks. Split it into smaller documents; no partial generation was committed.',
        )
      if (previewLimit && chunks.length >= previewLimit) return chunks
      if (start + take >= chars.length) break
      overhead ??= await countTokens('')
      const budget = Math.min(
        settings.overlapTokens,
        Math.floor(((await countTokens(text)) - overhead) / 2),
      )
      const overlap = await suffixLength(
        chars.slice(start, start + take),
        budget,
        countTokens,
        overhead,
      )
      start += Math.max(1, take - overlap)
    }
  }
  if (!chunks.length)
    throw new Error('No extractable nonempty text. The file was not marked Embedded.')
  linkSections(chunks)
  return chunks
}

/** Parent links reference real cited chunks in the same file generation. */
function linkSections(chunks: RagChunk[]) {
  const outlines = new Map<string, number>()
  const scope = (m: RagChunk['metadata']) =>
    JSON.stringify([m.sheet, m.slide, m.page, m.format === 'zip' ? m.headings[0] : undefined])
  for (const c of chunks) {
    if (c.metadata.kind === 'outline' && !outlines.has(scope(c.metadata)))
      outlines.set(scope(c.metadata), c.ordinal)
  }
  const stack: RagChunk[] = []
  for (const c of chunks) {
    const m = c.metadata
    if (m.kind === 'outline') continue
    while (stack.length) {
      const p = stack.at(-1)!.metadata
      if (scope(p) === scope(m) && p.headings.every((h, i) => h === m.headings[i])) break
      stack.pop()
    }
    const parent = m.kind === 'row' ? outlines.get(scope(m)) : undefined
    m.parentOrdinal = parent ?? stack.at(-1)?.ordinal
    if (
      m.kind === 'paragraph' &&
      (!stack.length || stack.at(-1)!.metadata.headings.length < m.headings.length)
    )
      stack.push(c)
  }
}
