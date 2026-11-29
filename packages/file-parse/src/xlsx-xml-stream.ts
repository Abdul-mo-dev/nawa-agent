// Modified for Nawa: parse complete workbook XML elements without materializing whole-part DOMs.
import type JSZip from 'jszip'
import { SaxesParser } from 'saxes'

export interface XlsxXmlNode {
  readonly name: string
  readonly value: Record<string, unknown>
}
type Element = { name: string; value: Record<string, unknown> }
interface ZipStream {
  on(event: 'data', callback: (chunk: Uint8Array) => void): ZipStream
  on(event: 'end', callback: () => void): ZipStream
  on(event: 'error', callback: (error: Error) => void): ZipStream
  pause(): void
  resume(): void
}
const localName = (name: string) => name.slice(name.indexOf(':') + 1)

/** Consume one decompressed chunk at a time. Pausing in finally also stops an early character-budget read. */
async function* zipChunks(zip: JSZip, path: string): AsyncGenerator<Uint8Array> {
  const file = zip.file(path)
  if (!file) return
  const stream = (
    file as unknown as { internalStream(type: 'uint8array'): ZipStream }
  ).internalStream('uint8array')
  const chunks: Uint8Array[] = []
  let ended = false
  let failed: Error | undefined
  let wake: (() => void) | undefined
  stream.on('data', (chunk) => {
    stream.pause()
    chunks.push(chunk)
    wake?.()
  })
  stream.on('end', () => {
    ended = true
    wake?.()
  })
  stream.on('error', (error) => {
    failed = error
    wake?.()
  })
  try {
    for (;;) {
      if (failed) throw failed
      if (chunks.length) {
        yield chunks.shift()!
        continue
      }
      if (ended) return
      await new Promise<void>((resolve) => {
        wake = resolve
        stream.resume()
      })
      wake = undefined
    }
  } finally {
    stream.pause()
  }
}

/** Only selected direct-parent elements become objects; CDATA, comments, entities and chunk boundaries remain XML-aware. */
export async function* xlsxXmlNodes(
  zip: JSZip,
  path: string,
  selected: Readonly<Record<string, string>>,
  maxBytes = Infinity,
): AsyncGenerator<XlsxXmlNode> {
  if (!zip.file(path)) return
  const parser = new SaxesParser({ xmlns: false })
  const decoder = new TextDecoder()
  const ancestors: string[] = []
  const subtree: Element[] = []
  const ready: XlsxXmlNode[] = []
  let nodes = 0
  let textChars = 0
  parser.on('doctype', () => {
    throw new Error('Workbook XML DTD declarations are not supported.')
  })
  parser.on('opentag', (tag) => {
    const name = localName(tag.name)
    const parent = ancestors.at(-1)
    ancestors.push(name)
    if (ancestors.length > 128) throw new Error('Workbook XML nesting exceeds the limit.')
    if (
      !subtree.length &&
      !(Object.hasOwn(selected, name) && (selected[name] === '*' || selected[name] === parent))
    )
      return
    if (!subtree.length) {
      nodes = 0
      textChars = 0
    }
    if (++nodes > 1_000_000) throw new Error('Workbook XML element exceeds the node limit.')
    const value: Record<string, unknown> = Object.create(null)
    for (const [key, content] of Object.entries(tag.attributes)) value[`@_${key}`] = content.trim()
    const previous = subtree.at(-1)?.value
    if (previous) {
      const old = previous[name]
      if (old === undefined) previous[name] = value
      else if (Array.isArray(old)) old.push(value)
      else previous[name] = [old, value]
    }
    subtree.push({ name, value })
  })
  const text = (value: string) => {
    const node = subtree.at(-1)?.value
    if (node) {
      textChars += value.length
      if (textChars > 16 * 1024 * 1024)
        throw new Error('Workbook XML element exceeds the text limit.')
      node['#text'] = String(node['#text'] ?? '') + value
    }
  }
  parser.on('text', text)
  parser.on('cdata', text)
  parser.on('closetag', () => {
    ancestors.pop()
    if (!subtree.length) return
    const node = subtree.pop()!
    if (!subtree.length) ready.push(node)
  })
  let consumed = 0
  let lastYield = Date.now()
  for await (const chunk of zipChunks(zip, path)) {
    const remaining = maxBytes - consumed
    if (remaining <= 0) return
    const part = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk
    consumed += part.length
    parser.write(decoder.decode(part, { stream: true }))
    for (const node of ready.splice(0)) yield node
    if (consumed >= maxBytes) return // An incomplete last element is intentionally discarded.
    if (Date.now() - lastYield >= 8) {
      // Highly compressible parts may queue many output chunks in one inflate turn.
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      lastYield = Date.now()
    }
  }
  parser.write(decoder.decode()).close()
  for (const node of ready) yield node
}
