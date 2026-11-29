import { Fragment, type ReactNode } from 'react'

/**
 * Minimal dependency-free markdown for chat bubbles: paragraphs, ul/ol,
 * headings, pipe tables, fenced code, **bold**, *italic*, `inline code`.
 * Tolerates partial (streaming) input — anything unrecognized renders as
 * plain text.
 *
 * Hosts can opt in to in-app navigation or provide their own link and image
 * rendering. References without an available handler remain plain text.
 */

export interface MarkdownNav {
  /** href prefix that renders as an in-app navigation link (e.g. 'docnav://') */
  scheme: string
  onNavigate: (href: string) => void
  isAllowed?: (href: string) => boolean
}

export interface MarkdownImage {
  /** Resolve an image href from `![alt](href)`; return undefined to skip the image */
  resolve?: (href: string) => string | undefined
}

/** Only hosts that can display a reference should return a node. */
export interface MarkdownReference {
  label: string
  href: string
  image: boolean
  standalone: boolean
}
type RenderReference = (reference: MarkdownReference) => ReactNode

/** first nav whose scheme prefixes href; undefined keeps the link dead text */
function matchNav(navs: readonly MarkdownNav[], href: string): MarkdownNav | undefined {
  return navs.find((n) => href.startsWith(n.scheme))
}

// Hrefs may carry one level of balanced parens (sheet names like `Data (2)`
// arrive as sheetnav://Data%20(2)!B2), so the href cannot simply stop at ')'.
const HREF = /(?:[^\s()]|\([^\s()]*\))+/.source
const INLINE_RE = new RegExp(
  `(\`[^\`\\n]+\`|\\*\\*[^*\\n]+?\\*\\*|\\*[^*\\n]+?\\*|!\\[[^\\]\\n]*\\]\\(${HREF}\\)|\\[[^\\]\\n]+\\]\\(${HREF}\\))`,
  'g',
)
const LINK_RE = new RegExp(`^\\[([^\\]]+)\\]\\((${HREF})\\)$`)
const IMG_RE = new RegExp(`^!\\[([^\\]]*)\\]\\((${HREF})\\)$`)
/** a whole line that is nothing but an image, the manual's figure syntax */
const IMG_LINE_RE = new RegExp(`^\\s*!\\[([^\\]]*)\\]\\((${HREF})\\)$`)

function renderInline(
  text: string,
  navs: readonly MarkdownNav[],
  images?: MarkdownImage,
  renderReference?: RenderReference,
): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let key = 0
  function appendText(part: string) {
    if (!renderReference || !part.includes('://')) {
      out.push(part)
      return
    }
    let cursor = 0
    for (const match of part.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
      const start = match.index!
      if (start && /[\w/]/.test(part[start - 1]!)) continue
      let href = match[0].replace(/[.,;:!?]+$/, '')
      if (href.endsWith(')') && (href.match(/\)/g)?.length ?? 0) > (href.match(/\(/g)?.length ?? 0))
        href = href.slice(0, -1)
      const node = renderReference({ label: href, href, image: false, standalone: false })
      if (node == null) continue
      out.push(part.slice(cursor, start), <Fragment key={key++}>{node}</Fragment>)
      cursor = start + href.length
    }
    out.push(part.slice(cursor))
  }
  for (const m of text.matchAll(INLINE_RE)) {
    const i = m.index ?? 0
    if (i > last) appendText(text.slice(last, i))
    const tok = m[0] ?? ''
    if (tok.startsWith('`')) out.push(<code key={key++}>{tok.slice(1, -1)}</code>)
    else if (tok.startsWith('**')) out.push(<strong key={key++}>{tok.slice(2, -2)}</strong>)
    else if (tok.startsWith('![')) {
      const img = IMG_RE.exec(tok)
      const custom =
        img &&
        renderReference?.({
          label: img[1] || '',
          href: img[2]!,
          image: true,
          standalone: false,
        })
      if (custom != null) {
        out.push(<Fragment key={key++}>{custom}</Fragment>)
        last = i + tok.length
        continue
      }
      const src = img ? images?.resolve?.(img[2] ?? '') : undefined
      if (img && src) {
        out.push(
          <img key={key++} className="ai-md-img" src={src} alt={img[1] ?? ''} loading="lazy" />,
        )
      } else out.push(tok)
    } else if (tok.startsWith('[')) {
      const link = LINK_RE.exec(tok)
      const href = link?.[2] ?? ''
      const hit = link ? matchNav(navs, href) : undefined
      if (link && hit && (hit.isAllowed?.(href) ?? true)) {
        out.push(
          <a
            key={key++}
            className="ai-md-nav"
            href={href}
            onClick={(e) => {
              e.preventDefault()
              hit.onNavigate(href)
            }}
          >
            {link[1]}
          </a>,
        )
      } else {
        const custom =
          !hit && link
            ? renderReference?.({
                label: link[1]!,
                href,
                image: false,
                standalone: false,
              })
            : undefined
        out.push(custom != null ? <Fragment key={key++}>{custom}</Fragment> : tok)
      }
    } else out.push(<em key={key++}>{tok.slice(1, -1)}</em>)
    last = i + tok.length
  }
  if (last < text.length) appendText(text.slice(last))
  return out
}

type CellAlign = 'left' | 'center' | 'right' | undefined

type MdBlock =
  | { kind: 'p'; lines: string[] }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'h'; text: string; level: number }
  | { kind: 'table'; align: CellAlign[]; head: string[]; rows: string[][] }
  | { kind: 'code'; lines: string[] }
  | { kind: 'img'; alt: string; href: string }
  | { kind: 'link'; label: string; href: string; line: string }

const FENCE_RE = /^\s*(`{3,}|~{3,})/
const DELIM_CELL_RE = /^\s*:?-+:?\s*$/

/** Splits a table row on pipes that are neither escaped nor inside inline code. */
function splitCells(line: string): string[] {
  const cells: string[] = []
  let cur = ''
  let inCode = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '\\' && line[i + 1] === '|') {
      cur += '|'
      i++
    } else if (ch === '`') {
      inCode = !inCode
      cur += ch
    } else if (ch === '|' && !inCode) {
      cells.push(cur)
      cur = ''
    } else cur += ch
  }
  cells.push(cur)
  if (cells.length && !cells[0]?.trim()) cells.shift()
  if (cells.length && !cells[cells.length - 1]?.trim()) cells.pop()
  return cells.map((c) => c.trim())
}

function parseDelimiterRow(line: string): CellAlign[] | null {
  if (!line.includes('-')) return null
  const cells = splitCells(line)
  if (!cells.length || !cells.every((c) => DELIM_CELL_RE.test(c))) return null
  return cells.map((c) => {
    const l = c.startsWith(':')
    const r = c.endsWith(':')
    if (l && r) return 'center'
    if (r) return 'right'
    if (l) return 'left'
    return undefined
  })
}

function parseBlocks(text: string, customReferences: boolean): MdBlock[] {
  const blocks: MdBlock[] = []
  let cur: MdBlock | null = null
  const flush = (): void => {
    if (cur) {
      blocks.push(cur)
      cur = null
    }
  }
  const lines = text.split('\n')
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx] ?? ''
    const line = raw.trimEnd()
    if (cur?.kind === 'code') {
      if (FENCE_RE.test(line)) flush()
      else cur.lines.push(raw)
      continue
    }
    if (!line.trim()) {
      flush()
      continue
    }
    // Standalone image line: ![alt](href) — the manual's figure syntax, and a
    // thing an AI reply can contain on its own. It is a *block* only when the
    // host can resolve it; see the render side, which falls back to the literal
    // text rather than dropping the line.
    const img = IMG_LINE_RE.exec(line)
    if (img) {
      flush()
      blocks.push({ kind: 'img', alt: img[1] ?? '', href: img[2] ?? '' })
      continue
    }
    const link = customReferences && LINK_RE.exec(line.trim())
    if (link) {
      flush()
      blocks.push({ kind: 'link', label: link[1]!, href: link[2]!, line })
      continue
    }
    if (FENCE_RE.test(line)) {
      flush()
      cur = { kind: 'code', lines: [] }
      continue
    }
    if (cur?.kind === 'table') {
      if (line.includes('|')) {
        const width = cur.head.length
        const cells = splitCells(line).slice(0, width)
        while (cells.length < width) cells.push('')
        cur.rows.push(cells)
        continue
      }
      flush()
    }
    if (line.includes('|')) {
      const align = parseDelimiterRow(lines[idx + 1] ?? '')
      if (align) {
        const head = splitCells(line)
        if (head.length === align.length) {
          flush()
          cur = { kind: 'table', align, head, rows: [] }
          idx++
          continue
        }
      }
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    if (h) {
      flush()
      blocks.push({ kind: 'h', text: h[2] ?? '', level: (h[1] ?? '#').length })
      continue
    }
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line)
    if (ul) {
      if (cur?.kind !== 'ul') {
        flush()
        cur = { kind: 'ul', items: [] }
      }
      cur.items.push(ul[1] ?? '')
      continue
    }
    const ol = /^\s*\d+[.、)]\s+(.*)$/.exec(line)
    if (ol) {
      if (cur?.kind !== 'ol') {
        flush()
        cur = { kind: 'ol', items: [] }
      }
      cur.items.push(ol[1] ?? '')
      continue
    }
    if (cur?.kind !== 'p') {
      flush()
      cur = { kind: 'p', lines: [] }
    }
    cur.lines.push(line)
  }
  flush()
  return blocks
}

export function Markdown({
  text,
  nav,
  navs,
  images,
  renderReference,
}: {
  text: string
  nav?: MarkdownNav
  navs?: readonly MarkdownNav[]
  images?: MarkdownImage
  renderReference?: RenderReference
}): React.JSX.Element {
  // the legacy single nav rides along with the newer list; first scheme
  // match wins, and hosts never pass overlapping schemes anyway
  const navList: readonly MarkdownNav[] = nav ? [nav, ...(navs ?? [])] : (navs ?? [])
  return (
    <div className="ai-md">
      {parseBlocks(text, !!renderReference).map((b, i) => {
        if (b.kind === 'h') {
          // level class lets hosts scale heading sizes (chat keeps them equal;
          // the manual styles h2/h3 distinctly)
          return (
            <p key={i} className={`ai-md-h ai-md-h${b.level}`}>
              {renderInline(b.text, navList, images, renderReference)}
            </p>
          )
        }
        if (b.kind === 'link') {
          const custom = !matchNav(navList, b.href)
            ? renderReference?.({
                href: b.href,
                label: b.label,
                image: false,
                standalone: true,
              })
            : undefined
          return custom != null ? (
            <Fragment key={i}>{custom}</Fragment>
          ) : (
            <p key={i}>{renderInline(b.line, navList, images)}</p>
          )
        }
        if (b.kind === 'img') {
          const custom = renderReference?.({
            href: b.href,
            label: b.alt,
            image: true,
            standalone: true,
          })
          if (custom != null) return <Fragment key={i}>{custom}</Fragment>
          const src = images?.resolve?.(b.href)
          // No resolver, or one that misses: render the line as written. Six of
          // the AI panels pass no resolver at all, and swallowing a line
          // because a host cannot draw it loses whatever the model actually
          // said there.
          if (!src) return <p key={i}>{`![${b.alt}](${b.href})`}</p>
          return <img key={i} className="ai-md-img" src={src} alt={b.alt} loading="lazy" />
        }
        if (b.kind === 'ul' || b.kind === 'ol') {
          const items = b.items.map((it, j) => (
            <li key={j}>{renderInline(it, navList, images, renderReference)}</li>
          ))
          return b.kind === 'ul' ? <ul key={i}>{items}</ul> : <ol key={i}>{items}</ol>
        }
        if (b.kind === 'code') {
          return (
            <pre key={i} className="ai-md-pre" dir="ltr">
              <code>{b.lines.join('\n')}</code>
            </pre>
          )
        }
        if (b.kind === 'table') {
          const cellStyle = (j: number): React.CSSProperties | undefined =>
            b.align[j] ? { textAlign: b.align[j] } : undefined
          return (
            <div key={i} className="ai-md-table-wrap">
              <table className="ai-md-table">
                <thead>
                  <tr>
                    {b.head.map((c, j) => (
                      <th key={j} style={cellStyle(j)}>
                        {renderInline(c, navList, images, renderReference)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((row, r) => (
                    <tr key={r}>
                      {row.map((c, j) => (
                        <td key={j} style={cellStyle(j)}>
                          {renderInline(c, navList, images, renderReference)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
        return (
          <p key={i}>
            {b.lines.map((ln, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {renderInline(ln, navList, images, renderReference)}
              </Fragment>
            ))}
          </p>
        )
      })}
    </div>
  )
}
