import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { basename, extname, isAbsolute, resolve } from 'node:path'
import { imageSize } from 'image-size'
import {
  EDITOR_EXTENSIONS,
  OPENABLE_FILE_EXTENSIONS,
  PREVIEW_IMAGE_EXTENSIONS,
} from '@nawa/file-formats'
import { safeExternalUrl } from '@nawa/electron-utils/safe-external-url'
import type { ChatArtifactPreview } from '../shared/chat-artifacts'
import { authorizePath, safeName, samePath, within } from './directory-actions/file-safety'

export interface ArtifactAccess {
  base: string | null
  roots: readonly string[]
  /** Absent only for an agent turn in its recorded working directory. */
  files?: readonly string[]
}

const MAX_SOURCE = 512 * 1024
const MAX_IMAGE = 8 * 1024 * 1024
const MAX_OPEN = 64 * 1024 * 1024
const textFormats = new Set([...EDITOR_EXTENSIONS.markdown, 'csv', 'tsv', 'mdx', 'diff', 'patch'])
const rasterMime: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
}

export function chatExternalUrl(input: unknown): string {
  const url = safeExternalUrl(input)
  if (!url || url.length > 8192 || !/^https?:\/\//i.test(url) || /[\p{Cc}\s\\]/u.test(url))
    throw new Error('Unsupported external link.')
  const parsed = new URL(url)
  if (!parsed.hostname || parsed.username || parsed.password)
    throw new Error('Unsupported external link.')
  return parsed.href
}

function localReference(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 4096)
    throw new Error('Invalid artifact path.')
  // The renderer decodes Markdown escapes once. Re-decoding here would alias literal percent filenames.
  const path = value.replaceAll('\\', '/')
  const drive = /^[a-z]:\//i.test(path)
  const tail = drive ? path.slice(3) : path
  if (
    path.startsWith('//') ||
    (drive && process.platform !== 'win32') ||
    tail.includes(':') ||
    (process.platform === 'win32' && !drive && path.startsWith('/')) ||
    /\p{Cc}/u.test(path) ||
    tail
      .split('/')
      .some(
        (part) =>
          part &&
          part !== '.' &&
          (!safeName(part) || /^(?:conin\$|conout\$|(?:com|lpt)[¹²³])(?:\.|$)/i.test(part)),
      )
  )
    throw new Error('Choose a local file inside this conversation’s scope.')
  return path
}

/** Resolve the saved scope before touching disk; also supports recording a missing output. */
export function artifactPath(access: ArtifactAccess, value: unknown): string {
  const reference = localReference(value)
  let path = isAbsolute(reference)
    ? resolve(reference)
    : access.base
      ? resolve(access.base, reference)
      : undefined
  if (access.files) {
    if (!path || !access.files.some((file) => samePath(file, path!))) {
      // An individual selected file can live outside the opened folder. Its simple name
      // is sufficient only when it identifies exactly one selected or produced file.
      const matches = reference.includes('/')
        ? []
        : access.files.filter((file) =>
            process.platform === 'win32'
              ? basename(file).toLowerCase() === reference.toLowerCase()
              : basename(file) === reference,
          )
      if (matches.length !== 1) throw new Error('File is outside the saved selection.')
      path = matches[0]
    }
  }
  if (!path || !access.roots.some((root) => within(root, path)))
    throw new Error('File is outside this conversation’s scope.')
  // Reject network/device paths even if a remote folder was manually registered for Explorer.
  if (/^[\\/]{2}/.test(path)) throw new Error('Remote artifact paths are unavailable.')
  return path
}

export async function authorizedArtifact(access: ArtifactAccess, value: unknown): Promise<string> {
  const path = artifactPath(access, value)
  await authorizePath(access.roots, path)
  return path
}

export async function checkOpenable(path: string): Promise<void> {
  if (!OPENABLE_FILE_EXTENSIONS.includes(extname(path).slice(1).toLowerCase()))
    throw new Error('No Nawa editor supports this file type.')
  const info = await lstat(path)
  if (!info.isFile() || info.nlink !== 1 || info.size > MAX_OPEN)
    throw new Error('This file is unavailable or exceeds the 64 MiB limit.')
}

/** Check the opened handle and the directory entry before returning bytes, including after reads.
 * Reading at most the checked size also bounds memory if the file grows while it is open. */
async function readPreview(
  path: string,
  roots: readonly string[],
  limit: number,
): Promise<Buffer | null> {
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  const handle = await open(path, flags)
  try {
    const before = await handle.stat()
    if (!before.isFile() || before.nlink !== 1) throw new Error('Select a regular file.')
    if (before.size > limit) return null
    const bytes = Buffer.alloc(before.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) throw new Error('The file changed. Reload the preview.')
      offset += bytesRead
    }
    await authorizePath(roots, path)
    const after = await lstat(path)
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.ctimeMs !== after.ctimeMs ||
      before.mtimeMs !== after.mtimeMs
    )
      throw new Error('The file changed. Reload the preview.')
    return bytes
  } finally {
    await handle.close()
  }
}

export async function previewArtifact(
  path: string,
  roots: readonly string[],
): Promise<ChatArtifactPreview> {
  const ext = extname(path).slice(1).toLowerCase()
  const stat = await lstat(path)
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('Select a regular file.')
  const card = {
    name: basename(path),
    canOpen: stat.size <= MAX_OPEN && OPENABLE_FILE_EXTENSIONS.includes(ext),
  }
  const fallback = { ...card, kind: 'file' as const }
  if (PREVIEW_IMAGE_EXTENSIONS.includes(ext)) {
    const bytes = await readPreview(path, roots, MAX_IMAGE)
    if (!bytes) return fallback
    const info = imageSize(bytes)
    const expected = ext === 'jpeg' ? 'jpg' : ext === 'tif' ? 'tiff' : ext
    if (
      info.type !== expected ||
      !info.width ||
      !info.height ||
      info.width * info.height > 20_000_000
    )
      throw new Error('Invalid or oversized image.')
    if (rasterMime[ext])
      return {
        ...card,
        kind: 'image',
        dataUrl: `data:${rasterMime[ext]};base64,${bytes.toString('base64')}`,
      }
    // TIFF is an existing desktop preview format. Reuse the checked native image decoder.
    const { previewImageBuffers } = await import('./image-runtime')
    const { jpeg } = await previewImageBuffers(bytes)
    return { ...card, kind: 'image', dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}` }
  }
  const kind =
    ext === 'html' || ext === 'htm'
      ? 'html'
      : ext === 'svg'
        ? 'svg'
        : ext === 'mmd' || ext === 'mermaid'
          ? 'mermaid'
          : textFormats.has(ext)
            ? 'text'
            : 'file'
  if (kind === 'file') return fallback
  const bytes = await readPreview(path, roots, MAX_SOURCE)
  if (!bytes || bytes.includes(0)) return fallback
  try {
    const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return { ...card, kind, source }
  } catch {
    return fallback
  }
}
