import { mkdtemp, open } from 'node:fs/promises'
import { join } from 'node:path'

export async function publishSplit(dir: string, base: string, parts: readonly Uint8Array[]) {
  const savedDir = await mkdtemp(join(dir, 'PDF-split-'))
  const completed: string[] = []
  for (const [index, bytes] of parts.entries()) {
    const path = join(savedDir, `${base}-${index + 1}.pdf`)
    try {
      const file = await open(path, 'wx')
      try {
        await file.writeFile(bytes)
        await file.sync()
      } finally {
        await file.close()
      }
      completed.push(path)
    } catch (cause) {
      const error = `Saved ${completed.length} of ${parts.length} parts in ${savedDir}. Check unfinished part ${path}. ${String(cause)}`
      return { ok: false as const, savedDir, completed, error }
    }
  }
  return { ok: true as const, savedDir, count: completed.length, completed }
}
