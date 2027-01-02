export interface RagBlock {
  text: string
  kind: 'paragraph' | 'table' | 'row' | 'code' | 'record' | 'outline' | 'notes'
  locator: string
  headings: string[]
  page?: number
  sheet?: string
  table?: string
  slide?: number
  rowStart?: number
  rowEnd?: number
  lineStart?: number
  lineEnd?: number
  /** Repeated in every fragment, e.g. table headers. Not an inferred fact. */
  context?: string
}
export interface RagDocument {
  /** Original decoded text for exact offset reads of source and delimited files. */
  sourceText?: string
  title: string
  format: string
  blocks: RagBlock[]
  warnings: string[]
  partial: boolean
  /** A later explicit indexing attempt should retry missing OCR or vision content. */
  retryExtraction?: boolean
}
