import { OPENABLE_FILE_EXTENSIONS } from '@nawa/file-formats'

const extensions = new Set([...OPENABLE_FILE_EXTENSIONS, 'jsonl', 'ndjson'])
const basename = (path: string) => path.replaceAll('\\', '/').split('/').pop()!
const escape = (value: string) => value.replace(/[$.*+?^{}()|[\]\\]/g, '\\$&')

/** Bounded edit distance allowing a single adjacent transposition per character. */
export function closeSpelling(left: string, right: string, limit: number): boolean {
  if (Math.abs(left.length - right.length) > limit || left.length > 256 || right.length > 256)
    return false
  let previous = Array.from({ length: right.length + 1 }, (_, i) => i)
  let beforePrevious = previous
  for (let i = 1; i <= left.length; i++) {
    const row = [i]
    for (let j = 1; j <= right.length; j++) {
      let cost = Math.min(
        previous[j] + 1,
        row[j - 1] + 1,
        previous[j - 1] + Number(left[i - 1] !== right[j - 1]),
      )
      if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1])
        cost = Math.min(cost, beforePrevious[j - 2] + 1)
      row.push(cost)
    }
    if (Math.min(...row) > limit) return false
    beforePrevious = previous
    previous = row
  }
  return previous[right.length] <= limit
}

export function fileReferences(input: string, files: readonly string[]) {
  let task = input.replaceAll('\\', '/')
  const aliases = new Map<string, Set<string>>()
  for (const file of files) {
    for (const alias of [file.replaceAll('\\', '/').toLowerCase(), basename(file).toLowerCase()]) {
      if (!aliases.has(alias)) aliases.set(alias, new Set())
      aliases.get(alias)!.add(file)
    }
  }
  const matched = new Set<string>(),
    unresolved = new Set<string>()
  function resolveReference(token: string) {
    const exact = aliases.get(token)
    if (exact) {
      if (exact.size === 1) matched.add([...exact][0])
      else unresolved.add(token)
      return '@file@'
    }
    const ext = token.split('.').pop()!
    const stem = token.slice(0, -ext.length - 1)
    const similar = files.filter((file) => {
      const name = basename(file).toLowerCase()
      return (
        stem.length >= 4 &&
        !stem.includes('/') &&
        name.endsWith('.' + ext) &&
        closeSpelling(stem, name.slice(0, -ext.length - 1), stem.length >= 8 ? 2 : 1)
      )
    })
    if (similar.length === 1) matched.add(similar[0])
    else unresolved.add(token)
    return '@file@'
  }
  // A quoted filename is a single reference even when it ends with a selected basename.
  task = task.replace(
    /"([^"\n]+)"|“([^”\n]+)”|`([^`\n]+)`|'([^'\n]+)'/gu,
    (original, ...groups: unknown[]) => {
      const token = groups.slice(0, 4).find((value) => typeof value === 'string') as string
      return aliases.has(token) || (extensions.has(token.split('.').pop()!) && token.includes('.'))
        ? resolveReference(token)
        : original
    },
  )
  for (const alias of [...aliases.keys()].sort((a, b) => b.length - a.length)) {
    const pattern = new RegExp(
      '(?<![\\p{L}\\p{N}_./-])' + escape(alias) + '(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])',
      'gu',
    )
    task = task.replace(pattern, () => resolveReference(alias))
  }
  task = task.replace(/[/\p{L}\p{N}_().:-]+\.[a-z\d]+(?![\p{L}\p{N}_])/gu, (token) =>
    extensions.has(token.split('.').pop()!) ? resolveReference(token) : token,
  )
  if (!matched.size && !unresolved.size && files.length === 1) matched.add(files[0])
  return { task, matched: [...matched], unresolved: [...unresolved] }
}
