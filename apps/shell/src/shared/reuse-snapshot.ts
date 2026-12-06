/** IPC snapshots are plain data. Compare every field so metadata changes never become stale UI. */
function sameSnapshot(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => sameSnapshot(value, right[index]))
    )
  }
  const before = left as Record<string, unknown>,
    after = right as Record<string, unknown>
  const keys = Object.keys(before)
  return (
    keys.length === Object.keys(after).length &&
    keys.every((key) => Object.hasOwn(after, key) && sameSnapshot(before[key], after[key]))
  )
}

/** Reuse unchanged immutable entries after IPC cloning; never reuse by ID alone. */
export function reuseUnchangedEntries<T extends { id: string }>(
  previous: readonly T[],
  incoming: T[],
): T[] {
  if (previous === incoming) return incoming
  const byId = new Map(previous.map((entry) => [entry.id, entry]))
  const next = incoming.map((entry) => {
    const before = byId.get(entry.id)
    return before && sameSnapshot(before, entry) ? before : entry
  })
  return previous.length === next.length && next.every((entry, index) => entry === previous[index])
    ? (previous as T[])
    : next
}
