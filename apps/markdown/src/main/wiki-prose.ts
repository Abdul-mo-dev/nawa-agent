/** Text that can carry note links and tags; code and metadata are not indexed. */
export function wikiProse(raw: string): string {
  const lines = raw.replace(/^\uFEFF/, '').split('\n')
  let frontmatter = lines[0]?.trimEnd() === '---'
  let fence = ''
  const prose = lines
    .map((line, index) => {
      if (frontmatter) {
        if (index > 0 && /^(?:---|\.\.\.)\s*$/.test(line)) frontmatter = false
        return ''
      }
      const run = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
      if (fence) {
        if (run && run[0] === fence[0] && run.length >= fence.length && line.trim() === run)
          fence = ''
        return ''
      }
      if (run) {
        fence = run
        return ''
      }
      return /^(?: {4}|\t)/.test(line) ? '' : line
    })
    .join('\n')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')

  // Pair runs of exactly the same length, including code spans across lines.
  const runs = [...prose.matchAll(/`+/g)]
  const next = new Map<number, number>()
  const closing: (number | undefined)[] = []
  for (let i = runs.length - 1; i >= 0; i--) {
    closing[i] = next.get(runs[i]![0].length)
    next.set(runs[i]![0].length, i)
  }
  const out: string[] = []
  let start = 0
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i]!
    let slashes = 0
    for (let at = run.index! - 1; at >= 0 && prose[at] === '\\'; at--) slashes++
    const end = closing[i]
    if (slashes % 2 || end === undefined) continue
    out.push(prose.slice(start, run.index), ' ')
    start = runs[end]!.index! + runs[end]![0].length
    i = end
  }
  return out.join('') + prose.slice(start)
}
