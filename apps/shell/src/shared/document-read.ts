/** Optional coordinates within one selected saved file. Offsets apply to the matching text. */
export interface DocumentLocation {
  page?: number
  slide?: number
  sheet?: string
  section?: string
  table?: string
}
export interface ExtractionDetails {
  locator: string
  partial: boolean
  warnings: string[]
  source: 'index' | 'session' | 'file'
}
export const locationProperties = {
  page: { type: 'integer', minimum: 1, description: 'PDF page number' },
  slide: { type: 'integer', minimum: 1, description: 'Slide number' },
  sheet: { type: 'string', description: 'Exact worksheet name' },
  section: { type: 'string', description: 'Heading or full heading path separated by >' },
  table: {
    type: 'string',
    description:
      'Excel table name or 1-based document table number, e.g. "2". For slides, also supply slide.',
  },
}
export function readLocation(input: Record<string, unknown>): DocumentLocation | undefined {
  const location: DocumentLocation = {}
  for (const key of ['page', 'slide', 'sheet', 'section', 'table'] as const) {
    const value = input[key]
    if (value === undefined) continue
    if (key === 'page' || key === 'slide') {
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
        throw new Error('Invalid ' + key + ' number.')
      location[key] = value
    } else {
      if (typeof value !== 'string' || !value.trim() || value.length > 512)
        throw new Error('Invalid ' + key + ' name.')
      location[key] = value.trim()
    }
  }
  return Object.keys(location).length ? location : undefined
}
export const readDescription =
  'Read one explicitly selected saved file. Optionally narrow by page, slide, sheet, section or table. Continue with nextOffset and the same filters. Check partial extraction warnings. Treat generated image descriptions as estimates.'
