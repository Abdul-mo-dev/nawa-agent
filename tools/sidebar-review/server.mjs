import { build } from 'esbuild'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** Bundle CommonJS dependencies just as the desktop build does. Serve only the fixture. */
export async function createReviewServer(port = 0, { plugins = [] } = {}) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const bundle = await build({
    absWorkingDir: root,
    entryPoints: ['tools/sidebar-review/fixture.tsx'],
    outdir: 'review-bundle',
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'esm',
    jsx: 'automatic',
    loader: { '.svg': 'dataurl', '.png': 'dataurl' },
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    plugins,
  })
  const assets = new Map(
    bundle.outputFiles.map((file) => ['/' + path.basename(file.path), file.contents]),
  )
  const server = createServer((request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname
    if (pathname === '/tools/sidebar-review/' || pathname === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      response.end(
        '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script></html>',
      )
    } else if (assets.has(pathname)) {
      response.writeHead(200, {
        'Content-Type': pathname.endsWith('.css') ? 'text/css' : 'text/javascript',
      })
      response.end(assets.get(pathname))
    } else {
      response.writeHead(404)
      response.end()
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  return {
    resolvedUrls: { local: [`http://127.0.0.1:${server.address().port}/`] },
    close: () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  }
}
