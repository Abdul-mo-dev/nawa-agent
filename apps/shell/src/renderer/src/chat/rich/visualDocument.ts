import type { Lang } from '@nawa/i18n'

const tags = new Set(
  'a abbr address article aside b bdi bdo blockquote br button caption cite code col colgroup data dd del details dfn div dl dt em fieldset figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img input ins kbd label legend li main mark meter nav ol option output p pre progress q s samp section select small span strong style sub summary sup table tbody td textarea tfoot th thead time tr u ul var wbr'.split(
    ' ',
  ),
)
const attrs = new Set(
  'alt checked class colspan datetime disabled dir height id label lang max maxlength min open placeholder readonly role rowspan selected span start step title type value width'.split(
    ' ',
  ),
)
const previewPolicy =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"
const limits = { characters: 180000, nodes: 4500, depth: 70 }

function cssText(css: string) {
  // Raw-text elements are parsed a second time when the sandboxed iframe loads.
  return css.replace(/</g, '\\3c ')
}

function copyAttrs(element: Element, clean: Element) {
  for (const { name, value } of element.attributes) {
    if (
      attrs.has(name) ||
      name === 'style' ||
      name.startsWith('aria-') ||
      name.startsWith('data-')
    ) {
      clean.setAttribute(name, value)
    } else if (
      element.localName === 'img' &&
      name === 'src' &&
      /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[\da-z+/=\s]+$/i.test(value)
    ) {
      clean.setAttribute(name, value)
    }
  }
}

/** Both documents have no browsing context. No model-controlled URL is loaded
 * during parsing, and the sandboxed iframe receives only the static presentation. */
export function staticHtmlDocument(
  source: string,
  css = '',
  dark = false,
  lang: Lang = 'en',
): string {
  if (source.length + css.length > limits.characters) throw new Error('Preview too large')
  const input = document.implementation.createHTMLDocument('')
  // Fragment parsing discards the outer <html> tag. Recover only its opening
  // attributes in an inert template, without parsing remote resources in a live document.
  const root =
    /^\ufeff?\s*(?:(?:<!doctype\s[^>]*>|<!--[\s\S]*?-->)\s*)*<html(?=[\s/>])((?:"[^"]*"|'[^']*'|[^'">])*)>/i.exec(
      source,
    )
  if (root) {
    const template = input.createElement('template')
    template.innerHTML = `<div${root[1]}></div>`
    const attributes = template.content.firstElementChild
    if (attributes?.localName === 'div') copyAttrs(attributes, input.documentElement)
  }
  input.documentElement.innerHTML = source
  const output = document.implementation.createHTMLDocument('')
  output.head.innerHTML = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${previewPolicy}"><meta name="referrer" content="no-referrer">`
  const base = output.createElement('style')
  base.textContent = `:root{color-scheme:${dark ? 'dark' : 'light'}}body{margin:0;font:14px/1.5 system-ui,sans-serif;color:CanvasText;background:Canvas}img{max-width:100%;height:auto}`
  output.head.append(base)
  let count = 0
  function copyChildren(from: Node, to: Node, depth: number) {
    if (depth > limits.depth) throw new Error('Preview too deeply nested')
    for (const node of from.childNodes) {
      if (++count > limits.nodes) throw new Error('Preview too large')
      if (node.nodeType === Node.TEXT_NODE) {
        to.appendChild(output.createTextNode(node.textContent || ''))
        continue
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue
      const element = node as Element
      const tag = element.localName
      if (element.namespaceURI === 'http://www.w3.org/2000/svg' && tag === 'svg') {
        // SVG in image mode can draw shapes and gradients without navigation,
        // script execution, or external resource requests.
        const image = output.createElement('img')
        image.alt =
          element.getAttribute('aria-label') || element.querySelector('title')?.textContent || ''
        image.src =
          'data:image/svg+xml;charset=utf-8,' +
          encodeURIComponent(new XMLSerializer().serializeToString(element))
        for (const name of ['width', 'height', 'class', 'style']) {
          const value = element.getAttribute(name)
          if (value) image.setAttribute(name, value)
        }
        to.appendChild(image)
        continue
      }
      if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !tags.has(tag)) continue
      const clean = output.createElement(tag)
      copyAttrs(element, clean)
      if (['button', 'input', 'select', 'textarea'].includes(tag))
        clean.setAttribute('disabled', '')
      if (tag === 'style') clean.textContent = cssText(element.textContent || '')
      else copyChildren(element, clean, depth + 1)
      to.appendChild(clean)
    }
  }
  // Preserve full documents (including body classes) and ordinary fragments.
  copyAttrs(input.documentElement, output.documentElement)
  copyAttrs(input.body, output.body)
  if (!output.documentElement.lang) output.documentElement.lang = lang
  if (!['rtl', 'ltr', 'auto'].includes(output.documentElement.dir)) {
    output.documentElement.dir = /^(ar|he|fa|ur)(?:-|$)/i.test(output.documentElement.lang)
      ? 'rtl'
      : 'ltr'
  }
  copyChildren(input.head, output.head, 0)
  copyChildren(input.body, output.body, 0)
  if (css) {
    const sheet = output.createElement('style')
    sheet.textContent = cssText(css)
    output.body.append(sheet)
  }
  return '<!doctype html>' + output.documentElement.outerHTML
}
