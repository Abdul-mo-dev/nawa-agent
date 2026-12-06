import {
  MAX_SELECTED_RESOURCES,
  isResourcePath,
  resourcePathKey,
} from '../../shared/resource-selection'

/** UI context only; the main process still verifies source access for every operation. */
export function sourceManagementPaths(detail: unknown): string[] | null {
  if (!detail || typeof detail !== 'object') return null
  const paths = (detail as { paths?: unknown }).paths
  if (
    !Array.isArray(paths) ||
    paths.length > MAX_SELECTED_RESOURCES ||
    !paths.every((path) => isResourcePath(path) && path.length <= 4096)
  )
    return null
  const unique = new Map<string, string>()
  for (const path of paths) {
    const key = resourcePathKey(path)
    if (!unique.has(key)) unique.set(key, path)
  }
  return [...unique.values()]
}

export function requestSourceManagement(paths: readonly string[]): void {
  const selection = sourceManagementPaths({ paths: paths.slice(0, MAX_SELECTED_RESOURCES) })
  if (selection)
    window.dispatchEvent(new CustomEvent('nawa:manage-sources', { detail: { paths: selection } }))
}
