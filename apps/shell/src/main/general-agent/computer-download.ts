import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import JSZip from 'jszip'
import { assertZipInflatesWithinLimits } from '@nawa/zip-gate'
import { configError } from './mcp-config'

export interface Archive {
  url?: string
  bytes: number
  digest: string
}

/** Sources are release pins in Nawa code or the packaged app manifest. Never accept a renderer URL. */
export async function verifiedDownload(
  label: string,
  release: Archive,
  abort: AbortSignal,
  bundled?: string,
) {
  const { bytes, digest, url } = release
  if (
    !Number.isSafeInteger(bytes) ||
    bytes <= 0 ||
    bytes > 256 * 1024 * 1024 ||
    typeof digest !== 'string' ||
    !/^[0-9a-f]{64}$/.test(digest)
  )
    throw configError('Invalid ' + label + ' release metadata.')
  const signal = AbortSignal.any([abort, AbortSignal.timeout(240000)])
  const invalid = () => configError(label + ' integrity check failed. Nothing was installed.')
  let data: Buffer
  if (url === undefined && bundled) {
    if ((await stat(bundled)).size !== bytes) throw invalid()
    data = await readFile(bundled, { signal })
  } else {
    if (typeof url !== 'string' || !url.startsWith('https://')) throw invalid()
    const response = await fetch(url, { signal }).catch(() => undefined)
    if (!response?.ok || !response.body || !response.url.startsWith('https://'))
      throw configError(label + ' download failed. Check the connection and try again.')
    const reader = response.body.getReader()
    data = Buffer.alloc(bytes)
    let offset = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (offset + value.length > bytes) throw invalid()
        data.set(value, offset)
        offset += value.length
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
    if (offset !== bytes) throw invalid()
  }
  if (data.length !== bytes || createHash('sha256').update(data).digest('hex') !== digest)
    throw invalid()
  signal.throwIfAborted()
  return data
}
export async function verifiedArchive(
  label: string,
  release: Archive,
  abort: AbortSignal,
  bundled?: string,
) {
  const data = await verifiedDownload(label, release, abort, bundled)
  await assertZipInflatesWithinLimits(data, {
    maxParts: 4096,
    maxPartBytes: 200 * 1024 * 1024,
    maxTotalBytes: 300 * 1024 * 1024,
  })
  return JSZip.loadAsync(data)
}

/** Extract only the selected release files under a new package directory. */
export async function unpackFiles(
  zip: JSZip,
  target: string,
  prefix: string,
  accept: (name: string) => boolean,
  signal: AbortSignal,
) {
  const entries = Object.values(zip.files).filter(
    (item) => !item.dir && item.name.startsWith(prefix) && accept(item.name.slice(prefix.length)),
  )
  for (let index = 0; index < entries.length; index += 16) {
    signal.throwIfAborted()
    const tasks = entries.slice(index, index + 16).map(async (item) => {
      const name = item.name.slice(prefix.length)
      if (
        item.unsafeOriginalName !== item.name ||
        name
          .split('/')
          .some((part) => !part || part === '.' || part === '..' || /[\\:\0]/.test(part))
      )
        throw configError('Unexpected package archive path.')
      const path = join(target, name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, await item.async('nodebuffer'), { flag: 'wx', mode: 0o700, signal })
    })
    const failed = (await Promise.allSettled(tasks)).find((result) => result.status === 'rejected')
    if (failed) throw failed.reason
  }
}
