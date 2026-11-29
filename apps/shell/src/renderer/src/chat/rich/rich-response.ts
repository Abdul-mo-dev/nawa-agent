export type VisualKind = 'mermaid' | 'html' | 'svg' | 'css'

type ResponsePart =
  | { kind: 'markdown' | 'code'; start: number; source: string }
  | { kind: VisualKind; start: number; source: string; css?: string }

function visualKind(language: string): VisualKind | undefined {
  switch (language.toLowerCase()) {
    case 'htm':
    case 'html':
      return 'html'
    case 'mmd':
    case 'mermaid':
      return 'mermaid'
    case 'svg':
      return 'svg'
    case 'css':
      return 'css'
  }
}

/** Wait for the matching closing fence before mounting a visual in a streaming message. */
export function splitResponse(text: string): ResponsePart[] {
  const lines = text.split(/\r?\n/)
  const parts: ResponsePart[] = []
  let prose = 0
  function flush(end: number) {
    if (end <= prose) return
    const source = lines.slice(prose, end).join('\n')
    if (source.trim()) parts.push({ kind: 'markdown', source, start: prose })
  }
  for (let line = 0; line < lines.length; line++) {
    const opening = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[line]!)
    if (!opening || (opening[1]![0] === '`' && opening[2]!.includes('`'))) continue
    flush(line)
    const start = line
    const marker = opening[1]!
    const language = opening[2]!.trim().split(/\s+/, 1)[0]!
    for (line++; line < lines.length; line++) {
      const close = /^ {0,3}(`+|~+)[ \t]*$/.exec(lines[line]!)
      if (close && close[1]![0] === marker[0] && close[1]!.length >= marker.length) break
    }
    const source = lines.slice(start + 1, line).join('\n')
    const kind = (line < lines.length && visualKind(language)) || 'code'
    const previous = parts.at(-1)
    if (kind === 'css' && previous?.kind === 'html' && previous.css === undefined) {
      previous.css = source
    } else if (kind === 'html' && previous?.kind === 'css') {
      parts[parts.length - 1] = { kind, source, start: previous.start, css: previous.source }
    } else {
      parts.push({ kind, source, start })
    }
    prose = line + 1
  }
  flush(lines.length)
  return parts
}

// eslint-disable-next-line no-control-regex -- path and URL references must not contain ASCII controls.
const controlCharacter = /[\u0000-\u001f\u007f]/u

export function externalUrl(href: string): URL | undefined {
  if (
    href.length > 8192 ||
    !/^https?:\/\//i.test(href) ||
    /[\\\s]/u.test(href) ||
    controlCharacter.test(href)
  )
    return
  try {
    const url = new URL(href)
    if (!url.username && !url.password && url.hostname) return url
  } catch {
    // Leave malformed destinations as ordinary Markdown.
  }
}

export function fileReference(href: string): string | undefined {
  if (href.length > 4096) return
  const raw = /^artifact:/i.test(href) ? href.slice('artifact:'.length) : href
  let path: string
  try {
    path = decodeURIComponent(raw)
  } catch {
    return
  }
  if (!path || /^[/\\]{2}|^[#?]/.test(path) || controlCharacter.test(path)) return
  if (/^[a-z][\w+.-]*:/i.test(path) && !/^[a-z]:[/\\]/i.test(path)) return
  if (path.split(/[/\\]/).includes('..')) return
  return path
}

export function rasterDataUrl(href: string): boolean {
  if (href.length > 4 * 1024 * 1024) return false
  const match = /^data:image\/(png|jpeg|gif|webp);base64,([a-z0-9+/]+={0,2})$/i.exec(href)
  if (!match || match[2]!.length % 4 !== 0) return false
  const head = atob(match[2]!.slice(0, 24))
  switch (match[1]!.toLowerCase()) {
    case 'png':
      return head.startsWith('\x89PNG\r\n\x1a\n')
    case 'jpeg':
      return head.startsWith('\xff\xd8\xff')
    case 'gif':
      return head.startsWith('GIF87a') || head.startsWith('GIF89a')
    case 'webp':
      return head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP'
    default:
      return false
  }
}
