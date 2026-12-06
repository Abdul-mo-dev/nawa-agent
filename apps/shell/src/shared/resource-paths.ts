import { resourcePathKey } from './resource-selection'

/** Cross-platform path identity/display helpers; authorization stays in the host. */
export function isWindowsPath(path: string): boolean {
  return /^[a-z]:[\\/]/i.test(path) || /^\\\\/.test(path) || /^\/\/[^/]/.test(path)
}
export const pathKey = resourcePathKey
export function samePath(a: string, b: string): boolean {
  return pathKey(a) === pathKey(b)
}
export function isWithin(path: string, root: string): boolean {
  const p = pathKey(path),
    r = pathKey(root)
  // Reject dot segments in editable addresses; never pretend UI checks authorize access.
  if (
    path
      .replace(/\\/g, '/')
      .split('/')
      .some((s) => s === '.' || s === '..')
  )
    return false
  return p === r || p.startsWith(r === '/' ? '/' : r + '/')
}
export function parentPath(path: string): string {
  const clean = path.replace(/[\\/]+$/, '')
  const cut = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'))
  if (cut < 0) return path
  if (cut === 0) return clean[0]
  if (cut === 2 && /^[a-z]:/i.test(clean)) return clean.slice(0, 3)
  return clean.slice(0, cut)
}
export function basename(path: string): string {
  return (
    path
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() || path
  )
}
