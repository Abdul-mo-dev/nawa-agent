import { randomUUID } from 'node:crypto'
import { copyFile, lstat, mkdir, rm, readFile } from 'node:fs/promises'
import { basename, join, extname } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { parseFileToRag, type RagDocument } from '@nawa/file-parse'
import type { RagSettings } from '../../shared/rag-api'
import type { ExtractionDetails } from '../../shared/document-read'
import { regularFile, hashFile } from '../directory-actions/file-safety'
import { ocrImage, ocrPdfPages } from './ocr'
import { imageDescriber } from './vision'
import type { RagStore } from './store'

// Independent of embedding parameters. Change when the canonical parser changes.
const version = 'structured-document-v2'
export const extractionPolicy = (settings: RagSettings) =>
  settings.visionModel
    ? JSON.stringify([version, settings.visionModel, settings.visionPort])
    : version
const maxSize = 32 * 1024 * 1024
interface DocumentResult {
  document: RagDocument
  source: ExtractionDetails['source']
  hash: string
  cache?: { policy: string; body: Uint8Array }
}

function pack(document: RagDocument, policy: string) {
  let size = document.sourceText?.length ?? 0
  for (const b of document.blocks) {
    size +=
      b.text.length + b.locator.length + (b.context?.length ?? 0) + b.headings.join('').length + 100
    if (size > maxSize) return
  }
  const json = JSON.stringify(document)
  if (Buffer.byteLength(json) > maxSize) return
  return { policy, body: gzipSync(json, { level: 1 }) }
}

/** Only indexing persists documents, in the transaction publishing the corresponding vectors.
 * On-demand reads keep a small, bounded worker-local cache. No model calls during reads. */
export class DocumentExtractor {
  private recent = new Map<string, Uint8Array>()
  // One bounded decoded document for paginated reads. Compare the exact cache
  // bytes too, since a retry can improve OCR without changing the source hash.
  private decoded?: { key: string; bytes: Uint8Array; document: RagDocument }
  constructor(
    private store: RagStore,
    private staging: string,
  ) {}
  clear() {
    this.recent.clear()
    this.decoded = undefined
  }
  async extract(
    path: string,
    roots: string[],
    settings: RagSettings,
    signal: AbortSignal,
    mode: 'index' | 'read' | 'preview',
    expectedHash?: string,
    report: (message: string) => void = () => {},
    callerVerifiesRead = false,
  ): Promise<DocumentResult> {
    signal.throwIfAborted()
    await regularFile(roots, path)
    if ((await lstat(path)).size > 64 * 1024 * 1024)
      throw new Error('Extraction accepts files up to 64 MiB.')
    // DirectoryActionManager pins the run revision and hashes the live file after
    // each read. A cache miss still verifies the copied snapshot against that pin.
    const hash =
      mode === 'read' && callerVerifiesRead && expectedHash ? expectedHash : await hashFile(path)
    if (expectedHash && hash !== expectedHash)
      throw new Error('File changed before extraction. Retry the request.')
    const policy = mode === 'preview' ? version : extractionPolicy(settings)
    const key = JSON.stringify([path, hash, version])
    const stored = this.store.document(path, hash, policy)
    const session = mode === 'index' && settings.visionModel ? undefined : this.recent.get(key)
    const bytes = stored ?? session
    if (bytes) {
      try {
        const document =
          this.decoded?.key === key && Buffer.compare(this.decoded.bytes, bytes) === 0
            ? this.decoded.document
            : (JSON.parse(
                gunzipSync(bytes, { maxOutputLength: maxSize }).toString(),
              ) as RagDocument)
        if (
          document.title === basename(path) &&
          Array.isArray(document.blocks) &&
          !(mode === 'index' && document.retryExtraction)
        ) {
          if (mode === 'read') this.decoded = { key, bytes, document }
          return {
            document,
            source: stored ? 'index' : 'session',
            hash,
            cache: { policy, body: bytes },
          }
        }
      } catch {
        /* Rebuild a missing or unreadable derived document from the verified file. */
      }
    }
    const dir = join(this.staging, randomUUID())
    await mkdir(dir, { recursive: true })
    try {
      const snapshot = join(dir, basename(path))
      await copyFile(path, snapshot)
      if ((await hashFile(snapshot)) !== hash)
        throw new Error('File changed while copying the extraction snapshot.')
      signal.throwIfAborted()
      let plainFallback = false
      const document = await parseFileToRag(snapshot, {
        describe:
          mode === 'index'
            ? imageDescriber(settings, signal, () =>
                report('Describing an image with the local vision model…'),
              )
            : undefined,
        pdfPages: (data, pages) =>
          ocrPdfPages(data, pages, signal, (page) =>
            report('Recognizing scanned PDF page ' + page + '…'),
          ),
        image: (data) => {
          report('Recognizing image text…')
          return ocrImage(data, signal)
        },
      }).catch(async (error): Promise<RagDocument> => {
        // A malformed record should not prevent reading the actual saved source.
        // Never promote that plain-text fallback to a structured index or preview.
        const format = extname(snapshot).slice(1).toLowerCase()
        if (mode !== 'read' || !['csv', 'tsv', 'json', 'jsonl', 'ndjson', 'xml'].includes(format))
          throw error
        signal.throwIfAborted()
        const sourceText = new TextDecoder('utf-8', { fatal: true }).decode(
          await readFile(snapshot),
        )
        plainFallback = true
        return {
          title: basename(path),
          format,
          sourceText,
          partial: true,
          warnings: ['Structured parsing failed. Only the saved source text is available.'],
          blocks: [
            { text: sourceText, kind: 'paragraph', headings: [], locator: 'saved source text' },
          ],
        }
      })
      signal.throwIfAborted()
      await regularFile(roots, path)
      if ((await hashFile(path)) !== hash)
        throw new Error('Saved file changed during extraction. Retry the request.')
      const cachePolicy = mode === 'index' ? policy : version
      const cache = plainFallback ? undefined : pack(document, cachePolicy)
      if (cache && mode !== 'index' && !document.retryExtraction) {
        if (mode === 'read') this.decoded = { key, bytes: cache.body, document }
        this.recent.set(key, cache.body)
        while (
          this.recent.size > 8 ||
          [...this.recent.values()].reduce((n, b) => n + b.byteLength, 0) > maxSize
        )
          this.recent.delete(this.recent.keys().next().value!)
      }
      // A retry marker bypasses the unchanged-file shortcut and the stored document.
      // Completed oversize documents keep an empty body and their normal policy.
      if (mode === 'index' && (document.retryExtraction || !cache)) {
        return {
          document,
          hash,
          source: 'file',
          cache: {
            policy: document.retryExtraction ? 'retry-extraction' : policy,
            body: Buffer.alloc(0),
          },
        }
      }
      return { document, hash, source: 'file', cache }
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}
