// Modified for Nawa: adapted document comparison and mail-merge workflows.
import { mergeOutputFileName, type MergeRecord } from '@nawa/docx-engine'
import type { MergeOutputMode } from '../../shared/ipc'
import { buildDocBytes, currentDocGeneration, type FileActionContext } from '../file-actions'
import type { PmNode } from '../editor/convert'
import { mergeAllRecords, substituteMergeFields } from './template'
import { t } from '../i18n/locale'

/**
 * The output half of the mail merge: the documents the merge writes.
 *
 * The letters are the template with one record's values in it, serialized the
 * way the document itself is serialized — so a merged letter keeps the
 * template's styles, sections, headers and pictures, and carries no field
 * code any more. genoffice#2097.
 */

/** what the user asked the merge to write */
export interface MailMergeRequest {
  /** one document for all the records, or one document per record */
  mode: MergeOutputMode
  /** the records to merge */
  records: readonly MergeRecord[]
  /** the column names of the data source */
  fields: readonly string[]
  /** the field the file names come from; empty takes the first field */
  namePattern: string
}

/** one merged document, ready to be written */
export interface MailMergeFile {
  /** the file name, without a folder */
  name: string
  /** the .docx bytes */
  bytes: Uint8Array
}

/** the answer to a merge: what was written, or what went wrong */
export interface MailMergeResponse {
  ok: boolean
  /** how many documents were written */
  count?: number
  /** the file that was written (one document for all the records) */
  path?: string
  /** the folder the documents went into (one document per record) */
  folder?: string
  /** the user closed the dialog without choosing */
  canceled?: boolean
  error?: string
}

/**
 * The documents a merge writes.
 *
 * One document per record is the letter case: every record gets its own
 * letter, named after the record. One document for all the records is the
 * directory case: the letters follow each other, each on its own page.
 */
export async function buildMailMergeFiles(
  ctx: FileActionContext,
  request: MailMergeRequest,
): Promise<MailMergeFile[]> {
  const editor = ctx.editor
  if (!editor || request.records.length === 0) return []
  if (request.records.length > 10_000) throw new Error(t('appMergeOutputTooLarge'))
  const generation = currentDocGeneration()
  const assertCurrent = () => {
    if (currentDocGeneration() !== generation) throw new Error(t('appMergeDocumentChanged'))
  }
  let totalBytes = 0
  const accept = (bytes: Uint8Array | null): Uint8Array => {
    assertCurrent()
    if (!bytes) throw new Error(t('appMergeDocumentChanged'))
    totalBytes += bytes.byteLength
    if (totalBytes > 128 * 1024 * 1024) throw new Error(t('appMergeOutputTooLarge'))
    return bytes
  }
  const template = editor.getJSON() as PmNode
  if (request.mode === 'single') {
    const nodes = (node: PmNode): number =>
      1 + (node.content ?? []).reduce((count, child) => count + nodes(child), 0)
    if (nodes(template) * request.records.length > 1_000_000)
      throw new Error(t('appMergeOutputTooLarge'))
  }
  if (request.mode === 'perRecord') {
    const files: MailMergeFile[] = []
    for (const record of request.records) {
      assertCurrent()
      const bytes = accept(await buildDocBytes(ctx, substituteMergeFields(template, record)))
      files.push({
        name: `${mergeOutputFileName(request.namePattern, record, request.fields)}.docx`,
        bytes,
      })
    }
    return files
  }
  const bytes = accept(await buildDocBytes(ctx, mergeAllRecords(template, request.records)))
  return [{ name: mergedDocumentName(ctx), bytes }]
}

/** the name of the document that holds every letter */
function mergedDocumentName(ctx: FileActionContext): string {
  const base = (ctx.doc?.fileName ?? 'document').replace(/\.docx$/i, '')
  return `${mergeOutputFileName(base, {}, [])}-merged.docx`
}
