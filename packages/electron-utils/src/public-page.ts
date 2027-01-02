import { lookup } from 'node:dns/promises'
import { get as getHttp, type IncomingMessage } from 'node:http'
import { get as getHttps } from 'node:https'
import { isIP, type LookupFunction } from 'node:net'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { parse, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { isBlockedAddress } from './safe-remote-url'

const MAX_BYTES = 512 * 1024
const OMIT = new Set(['script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe'])
const BLOCK = new Set(
  'article aside blockquote br dd div dl dt footer h1 h2 h3 h4 h5 h6 header hr li main p pre section td th tr'.split(
    ' ',
  ),
)

interface PageLink {
  title: string
  url: string
}

function checkEndpoint(url: URL) {
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href.length > 8192
  )
    throw new Error('Provide a public HTTP or HTTPS URL without embedded credentials.')
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (
    host === 'localhost' ||
    /\.(localhost|internal|local)$/.test(host) ||
    (isIP(host) && isBlockedAddress(host))
  )
    throw new Error('The web reader accepts public addresses only.')
}

// Validate the actual addresses returned to the socket rather than resolving the name twice.
// Node retains the original hostname for Host, SNI, and certificate checks.
const publicLookup: LookupFunction = (host, options, callback) => {
  lookup(host, { all: true }).then(
    (addresses) => {
      if (!addresses.length || addresses.some(({ address }) => isBlockedAddress(address))) {
        callback(new Error('The web reader accepts public addresses only.'), '', 0)
      } else if (options.all) {
        callback(null, addresses)
      } else {
        callback(null, addresses[0]!.address, addresses[0]!.family)
      }
    },
    (error) => callback(error, '', 0),
  )
}

function requestPage(url: URL, signal: AbortSignal) {
  checkEndpoint(url)
  return new Promise<IncomingMessage>((resolve, reject) => {
    const get = url.protocol === 'https:' ? getHttps : getHttp
    get(
      url,
      {
        agent: false,
        lookup: publicLookup,
        signal,
        headers: {
          Accept: 'text/html, text/plain, text/markdown, application/json, application/xml;q=0.8',
          'Accept-Encoding': 'gzip, deflate, br',
          'User-Agent': 'Nawa general agent',
        },
      },
      resolve,
    ).once('error', reject)
  })
}

function child(parent: Html.ParentNode | undefined, tag: string) {
  return parent?.childNodes.find(
    (node): node is Html.Element => 'tagName' in node && node.tagName === tag,
  )
}

function htmlContent(source: string, pageUrl: URL) {
  const root = child(parse(source), 'html')
  const head = child(root, 'head')
  const titleNode = child(head, 'title')?.childNodes[0]
  const title = titleNode && 'value' in titleNode ? titleNode.value.trim().slice(0, 300) : ''
  let base = pageUrl
  const baseHref = child(head, 'base')?.attrs.find((a) => a.name === 'href')?.value
  if (baseHref) {
    try {
      base = new URL(baseHref, pageUrl)
    } catch {
      /* malformed base, keep the page URL */
    }
  }
  const body = child(root, 'body')
  return extract(true)

  function extract(clean: boolean): { title: string; links: PageLink[]; text: string } {
    let skipped = false
    const pending: (Html.ChildNode | '\n')[] = body ? [body] : []
    const pieces: string[] = []
    const links: PageLink[] = []
    const urls = new Set<string>()
    let linkChars = 0
    while (pending.length) {
      const node = pending.pop()!
      if (node === '\n') {
        pieces.push(node)
        continue
      }
      if ('value' in node) {
        pieces.push(node.value)
        continue
      }
      if (
        !('tagName' in node) ||
        OMIT.has(node.tagName) ||
        node.attrs.some(
          (a) => a.name === 'hidden' || (a.name === 'aria-hidden' && a.value === 'true'),
        )
      )
        continue
      // Keep article headings, tables, time labels and source notes. Skip
      // navigation landmarks before applying the page character budget.
      if (
        clean &&
        (node.tagName === 'nav' ||
          node.attrs.some(
            (a) =>
              a.name === 'role' &&
              ['navigation', 'banner', 'menubar', 'contentinfo'].includes(a.value),
          ))
      ) {
        skipped = true
        pieces.push('\n')
        continue
      }
      if (BLOCK.has(node.tagName)) {
        pieces.push('\n')
        pending.push('\n')
      }
      if (node.tagName === 'a' && links.length < 16 && linkChars < 2400) {
        const href = node.attrs.find((a) => a.name === 'href')?.value
        if (href) {
          try {
            const url = new URL(href, base)
            if (
              ['http:', 'https:'].includes(url.protocol) &&
              !url.username &&
              !url.password &&
              url.href.length <= 1200 &&
              !urls.has(url.href)
            ) {
              const label =
                node.attrs.find((a) => a.name === 'aria-label' || a.name === 'title')?.value ??
                node.childNodes.map((n) => ('value' in n ? n.value : '')).join('')
              links.push({ title: label.trim().slice(0, 120), url: url.href })
              urls.add(url.href)
              linkChars += url.href.length + Math.min(label.length, 120)
            }
          } catch {
            /* malformed link */
          }
        }
      }
      for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]!)
    }
    const text = pieces
      .join('')
      .replace(/[^\S\n]+/gu, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    // Navigation-only pages can be useful link directories.
    if (skipped && !text) return extract(false)
    return { title, links, text }
  }
}

async function readBody(response: IncomingMessage) {
  const encoding = response.headers['content-encoding']?.trim().toLowerCase()
  const decompress =
    encoding === 'gzip'
      ? createGunzip()
      : encoding === 'br'
        ? createBrotliDecompress()
        : encoding === 'deflate'
          ? createInflate()
          : null
  if (encoding && encoding !== 'identity' && !decompress)
    throw new Error(`Unsupported page encoding: ${encoding}.`)
  const body = decompress ? response.pipe(decompress) : response
  if (decompress) response.once('error', (error) => decompress.destroy(error))
  const chunks: Buffer[] = []
  let bytes = 0
  try {
    for await (const chunk of body) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      const remaining = MAX_BYTES - bytes
      chunks.push(buf.subarray(0, remaining))
      bytes += Math.min(buf.length, remaining)
      if (buf.length > remaining) return { content: Buffer.concat(chunks), truncated: true }
    }
    return { content: Buffer.concat(chunks), truncated: false }
  } finally {
    decompress?.destroy()
  }
}

/** Fetch a bounded static public page. Redirects re-enter the same address and scheme checks. */
export async function fetchPublicPage(rawUrl: string, maxChars = 6000, signal?: AbortSignal) {
  const budget = Number.isFinite(maxChars)
    ? Math.min(12000, Math.max(1, Math.trunc(maxChars)))
    : 6000
  const timeout = AbortSignal.timeout(20000)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  let url = new URL(rawUrl)
  for (let hop = 0; hop <= 5; hop++) {
    combined.throwIfAborted()
    const response = await requestPage(url, combined)
    try {
      const code = response.statusCode ?? 0
      if ([301, 302, 303, 307, 308].includes(code)) {
        if (!response.headers.location) throw new Error('The redirect has no destination.')
        url = new URL(response.headers.location, url)
        continue
      }
      if (code < 200 || code >= 300) throw new Error(`Page returned HTTP ${code}.`)
      const header = String(response.headers['content-type'] ?? 'text/plain')
      const mime = header.split(';')[0]!.trim().toLowerCase()
      if (!(
        mime.startsWith('text/') || /^application\/(?:json|xml|[\w.+-]+\+(?:json|xml))$/.test(mime)
      ))
        throw new Error(`This web reader supports text pages; the server returned ${mime}.`)
      const { content, truncated } = await readBody(response)
      combined.throwIfAborted()
      const html = mime === 'text/html' || mime === 'application/xhtml+xml'
      const charset =
        /\bcharset\s*=\s*["']?([\w.-]+)/i.exec(header)?.[1] ??
        (html
          ? /<meta\s[^>]*?charset\s*=\s*["']?([\w.-]+)/i.exec(
              content.subarray(0, 1024).toString('latin1'),
            )?.[1]
          : undefined)
      let decoder: TextDecoder
      try {
        decoder = new TextDecoder(charset)
      } catch {
        decoder = new TextDecoder()
      }
      const source = decoder.decode(content)
      const page = html ? htmlContent(source, url) : { title: '', text: source, links: [] }
      return {
        url: url.href,
        title: page.title,
        text: page.text.slice(0, budget),
        links: page.links,
        truncated: truncated || page.text.length > budget,
      }
    } finally {
      response.destroy()
    }
  }
  throw new Error('Too many redirects.')
}
