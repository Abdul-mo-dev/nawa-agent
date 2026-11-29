// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RichResponse } from '../src/renderer/src/chat/rich/RichResponse'
import {
  externalUrl,
  fileReference,
  rasterDataUrl,
  splitResponse,
} from '../src/renderer/src/chat/rich/rich-response'
import type { ChatArtifactScope } from '../src/shared/chat-artifacts'

vi.mock('../src/renderer/src/chat/rich/VisualBlock', () => ({
  VisualBlock: ({ kind, source, css }: { kind: string; source: string; css?: string }) =>
    createElement('figure', { 'data-visual': kind, 'data-source': source, 'data-css': css }),
}))

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kWQAAAABJRU5ErkJggg=='
const scope: ChatArtifactScope = { mode: 'workspace', chatId: 'chat-test', messageId: 'msg-test' }

let root: Root
let host: HTMLDivElement
let preview = vi.fn()
let open = vi.fn()
let openExternal = vi.fn()
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  preview = vi.fn()
  open = vi.fn().mockResolvedValue(undefined)
  openExternal = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('nawaChatArtifacts', { preview, open, openExternal })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})
async function render(
  text: string,
  nav?: React.ComponentProps<typeof RichResponse>['nav'],
  filesReady = true,
) {
  await act(async () =>
    root.render(createElement(RichResponse, { text, lang: 'en', scope, nav, filesReady })),
  )
}
async function click(label: string) {
  const node = [...host.querySelectorAll('button,a')].find((n) =>
    (n.getAttribute('aria-label') ?? n.textContent)?.includes(label),
  )
  expect(node).toBeDefined()
  await act(async () => {
    node!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
}

describe('inline response rendering', () => {
  it('preserves tables and code, pairs adjacent HTML/CSS and mounts only complete visuals', async () => {
    const table = '| Q | Total |\n|---|---:|\n| A | 4 |'
    const intro = table + '\n\n````html\n<p>Preview</p>\n```\n'
    await render(intro)
    expect(host.querySelector('td')?.textContent).toBe('A')
    expect(host.querySelector('[data-visual]')).toBeNull()
    expect(host.querySelector('pre')?.textContent).toContain('<p>Preview</p>\n```')
    await render(
      intro +
        '````\n\n~~~css\np{color:teal}\n~~~\n\n```json\n{"n":1}\n```\n\n```mermaid\nflowchart LR\nA-->B\n```',
    )
    const html = host.querySelector('[data-visual="html"]')
    expect(html?.getAttribute('data-css')).toBe('p{color:teal}')
    expect(host.querySelector('[data-visual="mermaid"]')).toBeTruthy()
    expect(host.querySelector('pre')?.textContent).toBe('{"n":1}')
    expect(host.querySelector('td:nth-child(2)')?.getAttribute('style')).toContain('right')
    expect(splitResponse('~~~css\np{}\n~~~\n~~~html\n<p/>\n~~~')).toEqual([
      { kind: 'html', source: '<p/>', css: 'p{}', start: 0 },
    ])
  })
  it('preserves registered citations, keeps disallowed references inert and delegates web links on click', async () => {
    const navigate = vi.fn()
    const nav = {
      scheme: 'RAG:',
      isAllowed: (href: string) => href === 'RAG:1',
      onNavigate: navigate,
    }
    await render(
      'See [evidence](RAG:1), [unknown](RAG:2), [unsafe](javascript:alert) and https://example.org/guide.',
      nav,
    )
    expect(host.querySelectorAll('a')).toHaveLength(2)
    expect(host.textContent).toContain('[unknown](RAG:2)')
    expect(host.textContent).toContain('[unsafe](javascript:alert)')
    expect(openExternal).not.toHaveBeenCalled()
    await click('evidence')
    expect(navigate).toHaveBeenCalledWith('RAG:1')
    await click('https://example.org/guide')
    expect(openExternal).toHaveBeenCalledWith('https://example.org/guide')
  })
  it('renders local raster and data images inline and defers network image loads to a user click', async () => {
    preview.mockResolvedValue({ kind: 'image', dataUrl: png, name: 'chart.png', canOpen: true })
    await render(
      'Local ![plot](images/chart.png) with inline ![pixel](' +
        png +
        ').\n\n![Remote](https://example.org/img.png)',
    )
    expect(preview).toHaveBeenCalledWith(scope, 'images/chart.png')
    expect(host.querySelectorAll('img')).toHaveLength(2)
    expect(host.querySelector('img[src^="https:"]')).toBeNull()
    await click('Load image from')
    expect(host.querySelector('img[src^="https:"]')?.hasAttribute('crossorigin')).toBe(false)
    expect(host.querySelector('img[src^="https:"]')?.getAttribute('referrerpolicy')).toBe(
      'no-referrer',
    )
  })
  it('opens the reviewed file preview inline, retries failed loads and opens the actual file only on click', async () => {
    preview.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue({
      kind: 'html',
      source: '<p>Report</p>',
      name: 'report.html',
      canOpen: true,
    })
    const message = '[Report](artifact:output/report.html)'
    await render(message, undefined, false)
    const toggle = host.querySelector<HTMLButtonElement>('button[aria-label="Close preview"]')!
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.textContent).toBe('')
    expect(toggle.querySelector('path')?.getAttribute('d')).toBe('m5 9 7 7 7-7')
    const file = host.querySelector<HTMLButtonElement>('button[aria-label="Report"]')!
    expect(file.querySelector('.ex-document-icon text')?.textContent).toBe('HTML')
    expect(file.querySelector('strong')?.textContent).toBe('Report')
    expect(file.disabled).toBe(true)
    expect(preview).not.toHaveBeenCalled()
    await render(message)
    expect(host.textContent).toContain('Preview unavailable')
    await click('Retry')
    expect(preview).toHaveBeenCalledWith(scope, 'output/report.html')
    expect(host.querySelector('[data-visual="html"]')?.getAttribute('data-source')).toBe(
      '<p>Report</p>',
    )
    expect(open).not.toHaveBeenCalled()
    await click('Report')
    expect(open).toHaveBeenCalledWith(scope, 'output/report.html')
    await click('Close preview')
    expect(host.querySelector('figure')).toBeNull()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(file.disabled).toBe(false)
    await click('Report')
    expect(open).toHaveBeenCalledTimes(2)
    await click('Preview file')
    expect(host.querySelector('figure')).toBeTruthy()
    expect(preview).toHaveBeenCalledTimes(3)
  })
  it('renders Markdown and quoted CSV cells from disk, with bounded rows', async () => {
    preview
      .mockResolvedValueOnce({
        kind: 'text',
        name: 'guide.md',
        source: '# Guide\n\n**Ready**',
        canOpen: true,
      })
      .mockResolvedValueOnce({
        kind: 'text',
        name: 'results.csv',
        source: 'Name,Value\n"A,B",4\n' + 'C,8\n'.repeat(55),
        canOpen: true,
      })
    await render('[Guide](guide.md)\n[Sales](results.csv)')
    expect(
      [...host.querySelectorAll('.ex-document-icon text')].map((icon) => icon.textContent),
    ).toEqual(['MD', 'CSV'])
    expect(host.querySelector('.rich-response-artifact .ai-md-h')?.textContent).toBe('Guide')
    expect(host.querySelector('.rich-response-artifact .ai-md strong')?.textContent).toBe('Ready')
    expect(host.querySelector('table tr:nth-child(2) td')?.textContent).toBe('A,B')
    expect(host.querySelectorAll('table tr').length).toBe(50)
    expect(host.textContent).toContain('Showing a limited preview')
  })
  it('recognizes only supported URLs and scoped path references', () => {
    expect(fileReference('artifact:graphs/%E5%88%86%E6%9E%90%20A.md')).toBe('graphs/分析 A.md')
    for (const ref of [
      '../a.txt',
      'artifact:%2e%2e/foo',
      'file:///x',
      'artifact:https://example.org',
      '//server/a',
      '%00x',
      'data:text/html,x',
    ]) {
      expect(fileReference(ref)).toBeUndefined()
    }
    for (const url of [
      'javascript:alert(1)',
      'https://user:pass@example.org',
      'https://example.org\\other',
    ]) {
      expect(externalUrl(url)).toBeUndefined()
    }
    expect(rasterDataUrl(png)).toBe(true)
    expect(rasterDataUrl('data:image/png;base64,PGh0bWw+')).toBe(false)
    expect(rasterDataUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false)
  })
})
