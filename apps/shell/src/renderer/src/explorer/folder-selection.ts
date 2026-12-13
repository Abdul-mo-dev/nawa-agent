import type { FolderListing } from '../../../shared/home-api'
import { isWithin, pathKey, samePath, type Item } from './model'
import type { DirectoryState } from './useDirectories'

// Folder checks represent files, never an additional folder operation.
export async function collectFolderFiles(
  root: string,
  load: (path: string) => Promise<FolderListing | undefined>,
  cancelled: () => boolean,
) {
  const pending = [root]
  const seen = new Set<string>()
  const files = new Map<string, Item>()
  let incomplete = false
  while (pending.length) {
    const path = pending.pop()!
    const key = pathKey(path)
    if (seen.has(key)) continue
    seen.add(key)
    const listing = await load(path)
    if (cancelled()) return
    if (!listing || listing.missing) {
      incomplete = true
      continue
    }
    for (const file of listing.files) {
      if (isWithin(file.path, path) && !samePath(file.path, path))
        files.set(pathKey(file.path), { ...file, kind: 'file' })
    }
    for (const child of listing.folders) {
      if (isWithin(child.path, path) && !samePath(child.path, path)) pending.push(child.path)
    }
  }
  return { files: [...files.values()], incomplete }
}

export function folderChecks(
  roots: readonly { path: string }[],
  get: (path: string) => DirectoryState | undefined,
  selected: ReadonlySet<string>,
) {
  const checked = new Set<string>()
  const mixed = new Set<string>()
  if (selected.size) {
    const counts = new Map<string, { total: number; chosen: number; complete: boolean }>()
    function visit(path: string) {
      const prior = counts.get(path)
      if (prior) return prior
      const state = get(path)
      const listing = state?.listing
      const count = {
        total: 0,
        chosen: 0,
        complete: !!listing && !listing.missing && !state?.stale,
      }
      counts.set(path, count)
      if (!listing) return count
      for (const file of listing.files) {
        if (!isWithin(file.path, path) || samePath(file.path, path)) continue
        count.total++
        if (selected.has(file.path)) count.chosen++
      }
      for (const child of listing.folders) {
        if (!isWithin(child.path, path) || samePath(child.path, path)) continue
        const nested = visit(child.path)
        count.total += nested.total
        count.chosen += nested.chosen
        count.complete &&= nested.complete
      }
      if (count.chosen) {
        if (count.complete && count.chosen === count.total) checked.add(path)
        else mixed.add(path)
      }
      return count
    }
    for (const root of roots) visit(root.path)
  }
  return { checked, mixed }
}
