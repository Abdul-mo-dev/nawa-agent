import { SaxesParser } from 'saxes'

export interface CheckedXmlAttribute {
  name: string
  local: string
  namespace: string
  value: string
  /** The original attribute syntax, including its leading whitespace. */
  source: string
}

export interface CheckedXmlElement {
  name: string
  local: string
  namespace: string
  attributes: CheckedXmlAttribute[]
  children: CheckedXmlElement[]
  selfClosing: boolean
}

export class XmlCheckLimitError extends Error {}

/** Strict, namespace-aware XML admission for bounded Office parts; this is not a schema validator. */
export function parseCheckedXml(source: string, part: string): CheckedXmlElement {
  if (source.length > 8 * 1024 * 1024)
    throw new XmlCheckLimitError(`${part} exceeds the XML checking limit.`)
  const parser = new SaxesParser({ xmlns: true })
  const ancestors: CheckedXmlElement[] = []
  let root: CheckedXmlElement | undefined
  let nodes = 0
  let attributeStart = 0
  const attributeSources = new Map<string, string>()
  parser.on('error', () => {
    // Parser diagnostics may contain document contents. Report only the part name.
    throw new Error(`${part} is not well-formed XML.`)
  })
  parser.on('doctype', () => {
    throw new Error(`${part} contains a prohibited DTD or entity declaration.`)
  })
  parser.on('opentagstart', () => {
    attributeStart = parser.position - 1
    attributeSources.clear()
  })
  parser.on('attribute', (attribute) => {
    attributeSources.set(attribute.name, source.slice(attributeStart, parser.position))
    attributeStart = parser.position
  })
  parser.on('opentag', (tag) => {
    if (++nodes > 100_000 || ancestors.length >= 128)
      throw new XmlCheckLimitError(`${part} exceeds the XML node or nesting limit.`)
    const element: CheckedXmlElement = {
      name: tag.name,
      local: tag.local,
      namespace: tag.uri,
      attributes: Object.values(tag.attributes).map((attribute) => ({
        name: attribute.name,
        local: attribute.local,
        namespace: attribute.uri,
        value: attribute.value,
        source: attributeSources.get(attribute.name)!,
      })),
      children: [],
      selfClosing: tag.isSelfClosing,
    }
    if (ancestors.length) ancestors.at(-1)!.children.push(element)
    else root = element
    ancestors.push(element)
  })
  parser.on('closetag', () => {
    ancestors.pop()
  })
  parser.write(source).close()
  if (!root) throw new Error(`${part} has no XML root element.`)
  return root
}
