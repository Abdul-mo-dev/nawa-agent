import { isArrayBuffer } from 'node:util/types'
// Modified for Nawa: adapted document comparison and mail-merge workflows.
import { lstatSync } from 'node:fs'
import { open, unlink } from 'node:fs/promises'
import { atomicWriteFile, writeNewFile } from './atomic-write'
import type { MergeOutputRequest, MergeOutputResponse } from '../shared/ipc'
import { join } from 'node:path'

/**
 * Where a merged document is written.
 *
 * The renderer picks the name (it comes from the record), so the main process
 * keeps only its last part: a name must not carry a folder into the directory
 * the user chose, and two records of the same name must not overwrite each
 * other. genoffice#2097.
 */

/** the name a merged document is written under, as a .docx file name */
export function mergeOutputFileName(name: string): string {
  const base = name
    .split(/[\\/]/)
    .pop()!
    .split('')
    .map((char) => (char.charCodeAt(0) < 32 ? '_' : char))
    .join('')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim()
  const trimmed = base.replace(/[. ]+$/, '').slice(0, 180)
  let safe = trimmed === '' ? 'document' : trimmed
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(safe)) safe = `_${safe}`
  return safe.toLowerCase().endsWith('.docx') ? safe : `${safe}.docx`
}

/** a free path inside dir for that name: name.docx, name-2.docx, name-3.docx… */
export function mergeOutputPath(dir: string, name: string): string {
  const fileName = mergeOutputFileName(name)
  const dot = fileName.lastIndexOf('.')
  const base = dot > 0 ? fileName.slice(0, dot) : fileName
  const ext = dot > 0 ? fileName.slice(dot) : ''
  let candidate = join(dir, fileName)
  for (let i = 2; mergeEntryExists(candidate); i += 1) {
    candidate = join(dir, `${base}-${i}${ext}`)
  }
  return candidate
}

export interface MergeOutputHost {
  createOnly?: boolean
  pickFile(name: string): Promise<string | null>
  pickDirectory(): Promise<string | null>
  prepare(data: ArrayBuffer): Promise<Buffer>
}

/** Dialog-selected exports; per-record output never overwrites an existing file. */
export async function writeMergeOutputs(
  request: MergeOutputRequest,
  host: MergeOutputHost,
): Promise<MergeOutputResponse> {
  const files = request?.files
  if (!Array.isArray(files) || files.length === 0) throw new Error('No merged documents to write.')
  if (
    !['single', 'perRecord'].includes(request.mode) ||
    (request.mode === 'single' && files.length !== 1)
  )
    throw new Error('Invalid mail-merge output mode.')
  let bytes = 0
  for (const file of files) {
    if (typeof file?.name !== 'string' || !isArrayBuffer(file.data))
      throw new Error('Invalid merged document.')
    bytes += file.data.byteLength
  }
  if (files.length > 10_000 || bytes > 128 * 1024 * 1024)
    throw new Error('Mail-merge output exceeds the batch limit.')
  if (request.mode === 'single') {
    const file = files[0]!
    const selected = await host.pickFile(mergeOutputFileName(file.name))
    if (!selected) return { ok: false, canceled: true }
    const path = /\.docx$/i.test(selected) ? selected : `${selected}.docx`
    const data = await host.prepare(file.data)
    if (data.byteLength > 128 * 1024 * 1024)
      throw new Error('Mail-merge output exceeds the batch limit.')
    const write = host.createOnly ? writeNewFile : atomicWriteFile
    await write(path, data)
    return { ok: true, path, count: 1 }
  }
  const folder = await host.pickDirectory()
  if (!folder) return { ok: false, canceled: true }
  // Validate/materialize every document before creating the first output.
  const prepared = []
  let preparedBytes = 0
  for (const file of files) {
    const data = await host.prepare(file.data)
    preparedBytes += data.byteLength
    if (preparedBytes > 128 * 1024 * 1024)
      throw new Error('Mail-merge output exceeds the batch limit.')
    prepared.push({ name: file.name, data })
  }
  let count = 0
  try {
    for (const file of prepared) {
      for (;;) {
        const path = mergeOutputPath(folder, file.name)
        let created = false
        try {
          // Exclusive create closes the exists-check/write race with other exports.
          const handle = await open(path, 'wx')
          created = true
          try {
            await handle.writeFile(file.data)
          } finally {
            await handle.close()
          }
          count++
          break
        } catch (error) {
          if (!created && (error as NodeJS.ErrnoException).code === 'EEXIST') continue
          if (created) await unlink(path).catch(() => undefined)
          throw error
        }
      }
    }
  } catch (error) {
    return {
      ok: false,
      folder,
      count,
      error: `${count} document(s) written before export failed: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  return { ok: true, folder, count }
}

function mergeEntryExists(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return false
    throw error
  }
}
