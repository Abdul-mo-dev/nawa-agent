/** Runtime-independent resource selection. This is context, not an access grant. */
export interface ResourceSelection {
  readonly opened: string | null
  readonly files: readonly string[]
  readonly directories: readonly string[]
}
export const MAX_SELECTED_RESOURCES = 256

export function resourcePathKey(path: string): string {
  const windows = /^[a-z]:[\\/]/i.test(path) || /^\\\\/.test(path) || /^\/\/[^/]/.test(path)
  let value = path.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!value && path.startsWith('/')) value = '/'
  return windows ? value.toLowerCase() : value
}
export function isResourcePath(path: unknown): path is string {
  return typeof path === 'string' && path.length <= 32768 &&
    /^(?:[a-z]:[\\/]|\/|\\\\)/i.test(path) && !path.includes('\0') &&
    !path.replace(/\\/g, '/').split('/').some((part) => part === '.' || part === '..')
}
function unique(paths: readonly string[]): readonly string[] {
  return Object.freeze([...new Map(paths.filter(isResourcePath).map((path) => [resourcePathKey(path), path])).values()])
}
export function snapshotSelection(opened: string | null, files: readonly string[], directories: readonly string[]): ResourceSelection {
  return Object.freeze({ opened: isResourcePath(opened) ? opened : null, files: unique(files), directories: unique(directories) })
}
/** Strict decoder at the trusted transport boundary, unlike the UI's tolerant snapshot. */
export function decodeResourceSelection(input: unknown): ResourceSelection {
  if (!input || typeof input !== 'object') throw new Error('Invalid selected resources.')
  const { opened = null, files, directories } = input as Record<string, unknown>
  if (!Array.isArray(files) || !Array.isArray(directories) || files.length + directories.length > MAX_SELECTED_RESOURCES)
    throw new Error(`Select up to ${MAX_SELECTED_RESOURCES} resources.`)
  if ((opened !== null && !isResourcePath(opened)) || !files.every(isResourcePath) || !directories.every(isResourcePath))
    throw new Error('Invalid selected resource path.')
  return snapshotSelection(opened as string | null, files, directories)
}
export function resourceSelectionKey(scope: ResourceSelection): string {
  return JSON.stringify([scope.opened ? resourcePathKey(scope.opened) : null, scope.files.map(resourcePathKey).sort(), scope.directories.map(resourcePathKey).sort()])
}
export function resourcePaths(scope: ResourceSelection): readonly string[] {
  return unique([...(scope.opened ? [scope.opened] : []), ...scope.directories, ...scope.files])
}
