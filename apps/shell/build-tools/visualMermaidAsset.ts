import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Plugin } from 'vite'

// This page has an opaque origin and accepts requests only through a fresh MessagePort.
// The top-level Electron renderer never runs the diagram library against model text.
const asset = 'chat-mermaid.html'
const runner = String.raw`
let queue = Promise.resolve()
let sequence = 0
addEventListener('message', (event) => {
  const port = event.ports[0]
  if (event.source !== parent || !port || event.data?.kind !== 'nawa-mermaid') return
  const { source, dark } = event.data
  queue = queue.then(async () => {
    try {
      if (typeof source !== 'string' || source.length > 16000 ||
          /%%\s*\{|^\s*---\s*$|^\s*(?:click|links?|href|callback)\s|\b(?:javascript|vbscript|file|https?|data):|<\s*\/?\s*(?:[a-z][\w:-]*)(?:\s|\/?>)|@\{[^}]*\bimg\s*:/im.test(source))
        throw new Error('unsupported')
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict',
        htmlLabels: false, flowchart: { htmlLabels: false }, suppressErrorRendering: true,
        maxTextSize: 16000, maxEdges: 300, theme: dark ? 'dark' : 'default' })
      const { svg } = await mermaid.render('diagram-' + (++sequence), source)
      if (svg.length > 1000000) throw new Error('size')
      port.postMessage({ svg })
    } catch {
      port.postMessage({ error: true })
    } finally {
      port.close()
    }
  })
})
`

function makePage() {
  const require = createRequire(import.meta.url)
  const library = readFileSync(require.resolve('mermaid/dist/mermaid.min.js'), 'utf8')
  const scripts = [library, runner].map((script) => script.replace(/<\/script/gi, '<\\/script'))
  const hashes = scripts.map(
    (script) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`,
  )
  const policy = `default-src 'none'; script-src ${hashes.join(' ')}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>Mermaid</title></head><body>${scripts.map((script) => `<script>${script}</script>`).join('')}</body></html>`
}

export function visualMermaidAsset(): Plugin {
  let page: string | undefined
  return {
    name: 'nawa-chat-mermaid',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.split('?')[0] !== '/' + asset) return next()
        response.setHeader('Content-Type', 'text/html; charset=utf-8')
        response.end((page ??= makePage()))
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: asset, source: (page ??= makePage()) })
    },
  }
}
