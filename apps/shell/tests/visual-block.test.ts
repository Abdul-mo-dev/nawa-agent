/** @vitest-environment jsdom */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { staticHtmlDocument } from '../src/renderer/src/chat/rich/visualDocument'
import { mermaidImageSource } from '../src/renderer/src/chat/rich/visualMermaid'
import { VisualBlock } from '../src/renderer/src/chat/rich/VisualBlock'

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')
describe('inline chat previews', () => {
  it('gives responsive Mermaid output its intrinsic viewBox dimensions', () => {
    const diagram =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100%" style="max-width: 241px; color: red" viewBox="-2.5 -8 241.75 72"><title>Flow</title></svg>'
    const svg = new DOMParser()
      .parseFromString(mermaidImageSource(diagram), 'image/svg+xml')
      .querySelector('svg')!
    expect(svg.getAttribute('width')).toBe('241.75')
    expect(svg.getAttribute('height')).toBe('72')
    expect(svg.getAttribute('viewBox')).toBe('-2.5 -8 241.75 72')
    expect(svg.style.maxWidth).toBe('')
    expect(svg.style.color).toBe('red')
  })
  it('keeps HTML structure, body styles, and an adjacent CSS fence', () => {
    const preview = parse(
      staticHtmlDocument(
        '<html><head><style>.tile{padding:1em}</style></head><body class="dashboard"><h2>Sales</h2><div class="tile">42</div></body></html>',
        '.dashboard .tile{color:blue}',
      ),
    )
    expect(preview.body.className).toBe('dashboard')
    expect(preview.querySelector('.tile')?.textContent).toBe('42')
    expect(preview.querySelector('h2')?.textContent).toBe('Sales')
    expect(
      [...preview.querySelectorAll('style')].map((item) => item.textContent).join('\n'),
    ).toContain('.dashboard .tile{color:blue}')
    expect(preview.head.textContent).toContain('.tile{padding:1em}')
  })
  it('preserves full-document language and direction without admitting root handlers', () => {
    const preview = parse(
      staticHtmlDocument(
        '<!DOCTYPE html><!-- report --><html lang="ar" dir="rtl" class="report" onclick="alert(1)" title="a > b"><head></head><body><p>مرحبا</p></body></html>',
      ),
    )
    expect(preview.documentElement.lang).toBe('ar')
    expect(preview.documentElement.dir).toBe('rtl')
    expect(preview.documentElement.className).toBe('report')
    expect(preview.documentElement.title).toBe('a > b')
    expect(preview.documentElement.hasAttribute('onclick')).toBe(false)
    expect(preview.body.textContent).toBe('مرحبا')
  })
  it('uses the chat language for fragments and honors an explicit document language', () => {
    const fragment = parse(staticHtmlDocument('<p>مرحبا</p>', '', false, 'ar'))
    expect(fragment.documentElement.lang).toBe('ar')
    expect(fragment.documentElement.dir).toBe('rtl')
    const explicit = parse(
      staticHtmlDocument('<html lang="ja"><body>資料</body></html>', '', false, 'ar'),
    )
    expect(explicit.documentElement.lang).toBe('ja')
    expect(explicit.documentElement.dir).toBe('ltr')
    const misleading = parse(
      staticHtmlDocument('<pre>&lt;html dir="rtl"&gt;</pre>', '', false, 'en'),
    )
    expect(misleading.documentElement.dir).toBe('ltr')
  })
  it('separates the HTML preview from source and uses a sandboxed frame without scripts', () => {
    const source = '<strong>Quarterly report</strong>'
    const dom = parse(
      renderToStaticMarkup(createElement(VisualBlock, { kind: 'html', source, lang: 'en' })),
    )
    const frame = dom.querySelector('iframe')!
    const resize = dom.querySelector('figcaption button')!
    expect(resize.getAttribute('aria-label')).toBe('Collapse preview')
    expect(resize.getAttribute('aria-expanded')).toBe('true')
    expect(resize.textContent).toBe('')
    expect(resize.querySelector('path')?.getAttribute('d')).toBe('m5 9 7 7 7-7')
    expect(frame.parentElement?.hidden).toBe(false)
    expect(resize.getAttribute('aria-controls')).toBe(frame.parentElement?.id)
    expect(frame.getAttribute('sandbox')).toBe('allow-same-origin')
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer')
    const doc = parse(frame.getAttribute('srcdoc')!)
    expect(doc.body.querySelector('strong')?.textContent).toBe('Quarterly report')
    expect(dom.querySelector('details[open]')).toBeNull()
    expect(dom.querySelector('summary')?.getAttribute('aria-label')).toBe('Source')
    expect(dom.querySelector('details code')?.textContent).toBe(source)
  })
  it('preserves local presentation and strips network links, frames, forms, scripts and handlers', () => {
    const doc = parse(
      staticHtmlDocument(
        '<meta http-equiv="refresh" content="0;url=https://example.org"><base href="file:///"><script>window.x=1</script><a href="https://example.org" onclick="alert(1)">Text</a><form action="/"><button>Post</button></form><iframe src="https://example.org"></iframe><img src="https://example.org/i" srcset="https://example.org/2 2x"><img src="data:image/png;base64,AAAA" alt="Plot"><input type="file">',
        '</style><img src=x>',
      ),
    )
    expect(
      doc.querySelector(
        'base, script, form, iframe, [onclick], [href], [srcset], meta[http-equiv=refresh]',
      ),
    ).toBeNull()
    expect(doc.querySelectorAll('img')).toHaveLength(2)
    expect(doc.querySelector('[alt="Plot"]')?.getAttribute('src')).toContain('data:image/png')
    expect(doc.querySelector('img')?.hasAttribute('src')).toBe(false)
    expect(doc.querySelector('input')?.disabled).toBe(true)
    expect(doc.querySelector('meta[http-equiv]')?.getAttribute('content')).toContain(
      "default-src 'none'",
    )
    expect(doc.querySelector('meta[http-equiv]')?.getAttribute('content')).toContain(
      "form-action 'none'",
    )
  })
  it('displays inline SVG in image mode and preserves its accessible label', () => {
    const doc = parse(
      staticHtmlDocument(
        '<div><svg viewBox="0 0 10 10"><title>Trend</title><rect width="10" height="10" /></svg></div>',
      ),
    )
    expect(doc.querySelector('svg')).toBeNull()
    const image = doc.querySelector('img')!
    expect(image.alt).toBe('Trend')
    expect(image.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
  })
  it('bounds preview size and shows the original source on failure', () => {
    const large = 'x'.repeat(180001)
    expect(() => staticHtmlDocument(large)).toThrow()
    const dom = parse(
      renderToStaticMarkup(createElement(VisualBlock, { kind: 'html', source: large, lang: 'en' })),
    )
    expect(dom.querySelector('iframe')).toBeNull()
    expect(dom.querySelector('code')?.textContent).toBe(large)
  })
})
