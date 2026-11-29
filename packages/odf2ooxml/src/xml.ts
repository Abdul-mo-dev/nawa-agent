// Modified for Nawa: bounded local ODF imports and namespace-aware validation.
/** Ordered ODF XML nodes. Namespace URIs are normalized for the conversion
 * walkers; authored prefix spellings do not affect interpretation. Mixed text,
 * whitespace and inline element order are retained. */

import { DOMParser } from '@xmldom/xmldom'

export type XNode = Record<string, unknown>
const canonical = new Map([
  ['urn:oasis:names:tc:opendocument:xmlns:office:1.0', 'office'],
  ['urn:oasis:names:tc:opendocument:xmlns:text:1.0', 'text'],
  ['urn:oasis:names:tc:opendocument:xmlns:table:1.0', 'table'],
  ['urn:oasis:names:tc:opendocument:xmlns:drawing:1.0', 'draw'],
  ['urn:oasis:names:tc:opendocument:xmlns:style:1.0', 'style'],
  ['urn:oasis:names:tc:opendocument:xmlns:presentation:1.0', 'presentation'],
  ['urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0', 'fo'],
  ['urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0', 'svg'],
  ['urn:oasis:names:tc:opendocument:xmlns:script:1.0', 'script'],
  ['http://www.w3.org/1999/xlink', 'xlink'],
])

/** Normalize bound namespace URIs, preserving mixed-content order without executing anything. */
export function parseOdfXml(xml: string): XNode[] | null {
  if (xml.length > 16 * 1024 * 1024 || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) return null
  let depth = 0,
    tokens = 0
  // Bound deep input before constructing the DOM. The strict parser below validates syntax.
  for (const match of xml.matchAll(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[^>]*>/g)) {
    const tag = match[0]
    if (++tokens > 200_000) return null
    if (tag.startsWith('<?') || tag.startsWith('<!')) continue
    if (tag.startsWith('</')) depth--
    else if (!tag.endsWith('/>') && ++depth > 64) return null
  }
  try {
    const fail = () => {
      throw new Error('Invalid OpenDocument XML')
    }
    const doc = new DOMParser({
      errorHandler: { warning: fail, error: fail, fatalError: fail },
    }).parseFromString(xml, 'application/xml')
    let nodes = 0
    const name = (ns: string | null, local: string, raw: string) =>
      ns ? `${canonical.get(ns) ?? '!unknown'}:${local}` : raw
    const walk = (node: Node, level: number): XNode | null => {
      if (++nodes > 200_000 || level > 64) throw new Error('OpenDocument XML budget exceeded')
      if (node.nodeType === 3 || node.nodeType === 4) return { '#text': node.nodeValue ?? '' }
      if (node.nodeType !== 1) return null
      const element = node as Element
      const attributes: Record<string, string> = Object.create(null)
      for (let i = 0; i < element.attributes.length; i++) {
        const value = element.attributes.item(i)!
        if (value.namespaceURI === 'http://www.w3.org/2000/xmlns/') continue
        attributes[name(value.namespaceURI, value.localName ?? value.name, value.name)] =
          value.value
      }
      const children: XNode[] = []
      for (let child = node.firstChild; child; child = child.nextSibling) {
        const parsed = walk(child, level + 1)
        if (parsed) children.push(parsed)
      }
      return {
        [name(element.namespaceURI, element.localName ?? element.tagName, element.tagName)]:
          children,
        ':@': attributes,
      }
    }
    const root = walk(doc.documentElement, 0)
    return root ? [root] : null
  } catch {
    return null
  }
}

export function nodeName(node: XNode): string | null {
  for (const key of Object.keys(node)) {
    if (key !== ':@' && key !== '#text' && key !== '#comment' && key !== '#cdata') return key
  }
  return null
}

export function nodeAttrs(node: XNode): Record<string, string> {
  return (node[':@'] as Record<string, string> | undefined) ?? {}
}

export function nodeChildren(node: XNode): XNode[] {
  const name = nodeName(node)
  if (!name) return []
  const value = node[name]
  return Array.isArray(value) ? (value as XNode[]) : []
}

export function isTextNode(node: XNode): boolean {
  return typeof node['#text'] === 'string' || typeof node['#cdata'] === 'string'
}

export function textOfNode(node: XNode): string {
  const cdata = node['#cdata']
  if (typeof cdata === 'string') return cdata
  const text = node['#text']
  if (typeof text === 'string') return text
  let out = ''
  for (const child of nodeChildren(node)) out += textOfNode(child)
  return out
}

/** First child element with the given name (any level is NOT searched — direct children only). */
export function firstChild(node: XNode, name: string): XNode | null {
  for (const child of nodeChildren(node)) {
    if (nodeName(child) === name) return child
  }
  return null
}

/** Attribute read that tolerates the namespace-less spelling some producers emit. */
export function attr(node: XNode, name: string): string | undefined {
  const value = nodeAttrs(node)[name]
  if (value !== undefined) return value
  const local = name.slice(name.indexOf(':') + 1)
  return nodeAttrs(node)[local]
}
