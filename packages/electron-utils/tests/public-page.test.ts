import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { fetchPublicPage } from '../src/public-page'

// Only the fixture's loopback address is allowed. DNS and all other ranges keep
// the production policy, including the destination of a refused redirect.
vi.mock('../src/safe-remote-url', async (original) => {
  const guard = await original<typeof import('../src/safe-remote-url')>()
  return {
    ...guard,
    isBlockedAddress: (ip: string) => (ip === '127.0.0.1' ? false : guard.isBlockedAddress(ip)),
  }
})

const fixtureLookup = vi.hoisted(() => vi.fn())
vi.mock('node:dns/promises', async (original) => {
  const dns = await original<typeof import('node:dns/promises')>()
  return { ...dns, lookup: fixtureLookup }
})

let server: Server
let base: string
let releaseResponse: (() => void) | undefined
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/navigation' || req.url === '/directory') {
      const menu = '<nav><a href="/menu">Menu</a></nav>'
      const main =
        '<div role="navigation">Skip</div><main><h1>Observation</h1><time>Noon</time><a href="/data">Data</a></main>'
      res
        .writeHead(200, { 'Content-Type': 'text/html' })
        .end(menu + (req.url === '/navigation' ? main : ''))
      return
    }
    if (req.url === '/host') {
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end(req.headers.host)
      return
    }
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: '/guide' }).end()
      return
    }
    if (req.url === '/refuse') {
      res.writeHead(302, { Location: 'http://10.0.0.8/' }).end()
      return
    }
    if (req.url === '/forever') {
      res.writeHead(302, { Location: '/forever' }).end()
      return
    }
    if (req.url === '/large') {
      res
        .writeHead(200, { 'Content-Type': 'text/plain', 'Content-Encoding': 'gzip' })
        .end(gzipSync('X'.repeat(600000)))
      return
    }
    if (req.url === '/slow') {
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      res.write('waiting')
      releaseResponse?.()
      return
    }
    if (req.url === '/binary') {
      res.writeHead(200, { 'Content-Type': 'application/pdf' }).end(Buffer.from([0]))
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip' })
    res.end(
      gzipSync(
        '<title>Guide &amp; reference</title><main>項目<p>One</p><script>scriptSecret()</script><p hidden>Hidden</p><style>.secret{}</style><a href="/read">Next page</a></main>',
      ),
    )
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing test server')
  base = 'http://127.0.0.1:' + address.port
})
afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

it('follows reviewed public redirects and reads bounded text and source links', async () => {
  const page = await fetchPublicPage(base + '/redirect')
  expect(page).toMatchObject({
    url: base + '/guide',
    title: 'Guide & reference',
    truncated: false,
    links: [{ title: 'Next page', url: base + '/read' }],
  })
  expect(page.text).toContain('項目')
  expect(page.text).toContain('Next page')
  expect(page.text).not.toMatch(/scriptSecret|Hidden|secret/)
  expect(await fetchPublicPage(base + '/large', 80)).toMatchObject({
    text: 'X'.repeat(80),
    truncated: true,
  })
})

it('checks each redirect and rejects protected endpoints, userinfo, binary files and excessive redirects', async () => {
  for (const url of [
    base + '/refuse',
    'http://[::1]/',
    'http://localhost./',
    'http://user:key@example.com/',
    'file:///tmp/local',
  ]) {
    await expect(fetchPublicPage(url)).rejects.toThrow(/public/)
  }
  await expect(fetchPublicPage(base + '/binary')).rejects.toThrow(/application\/pdf/)
  await expect(fetchPublicPage(base + '/forever')).rejects.toThrow(/Too many redirects/)
})

it('connects using one validated DNS result and preserves the hostname', async () => {
  fixtureLookup.mockClear()
  fixtureLookup.mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }])
  const page = await fetchPublicPage(base.replace('127.0.0.1', 'web-fixture.invalid') + '/host')
  expect(page.text).toMatch(/^web-fixture\.invalid:/)
  expect(fixtureLookup).toHaveBeenCalledTimes(1)

  fixtureLookup.mockResolvedValueOnce([
    { address: '127.0.0.1', family: 4 },
    { address: '192.168.3.4', family: 4 },
  ])
  await expect(
    fetchPublicPage(base.replace('127.0.0.1', 'web-fixture.invalid') + '/host'),
  ).rejects.toThrow(/public addresses/)
})

it('aborts while reading the response body', async () => {
  const controller = new AbortController()
  const received = new Promise<void>((resolve) => {
    releaseResponse = resolve
  })
  const read = fetchPublicPage(base + '/slow', 1000, controller.signal)
  const stopped = expect(read).rejects.toThrow(/abort/i)
  await received
  controller.abort()
  await stopped
})

it('removes navigation before budgeting text and links, with a directory fallback', async () => {
  const page = await fetchPublicPage(base + '/navigation', 16)
  expect(page.text).toContain('Observation')
  expect(page.text).not.toMatch(/Skip|Menu/)
  expect(page.links).toEqual([{ title: 'Data', url: base + '/data' }])
  expect((await fetchPublicPage(base + '/directory')).text).toBe('Menu')
})
