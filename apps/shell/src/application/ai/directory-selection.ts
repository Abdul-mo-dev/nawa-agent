import { isWithin, parentPath, pathKey } from '../../shared/resource-paths'

import {
  snapshotSelection,
  resourceSelectionKey,
  type ResourceSelection,
} from '../../shared/resource-selection'

export type DirectorySelection = ResourceSelection
export const selectionSnapshot = snapshotSelection
export const selectionKey = resourceSelectionKey
export function listingDirectories(scope: DirectorySelection): readonly string[] {
  return snapshotSelection(
    null,
    [],
    [...(scope.opened ? [scope.opened] : []), ...scope.directories],
  ).directories
}
export function displayPath(scope: DirectorySelection, path: string): string {
  if (scope.opened && isWithin(path, scope.opened)) {
    return (
      path
        .replace(/\\/g, '/')
        .slice(scope.opened.replace(/[\\/]+$/, '').length)
        .replace(/^\/+/, '') || '.'
    )
  }
  return path
}
/** Resolve only an exact, previously selected path. Never concatenate model input onto a root. */
export function resolveSelectionPath(
  scope: DirectorySelection,
  value: unknown,
  kind: 'file' | 'directory',
): string | undefined {
  if (typeof value !== 'string' || value.includes('\0')) return undefined
  if (
    value
      .replace(/\\/g, '/')
      .split('/')
      .some((part) => part === '..')
  )
    return undefined
  const candidates = kind === 'file' ? scope.files : listingDirectories(scope)
  const matches = candidates.filter((path) => {
    if (pathKey(path) === pathKey(value)) return true
    const display = displayPath(scope, path).replace(/\\/g, '/')
    const relative = value.replace(/\\/g, '/')
    const windows = /^[a-z]:/i.test(path) || path.startsWith('\\\\') || path.startsWith('//')
    return windows ? display.toLowerCase() === relative.toLowerCase() : display === relative
  })
  return matches.length === 1 ? matches[0] : undefined
}
export function readFolderFor(path: string): string {
  return parentPath(path)
}
