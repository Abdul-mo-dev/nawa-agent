// Modified for Nawa: serve Nawa origins directly; retain compatible document media.
import { net, protocol, type WebContents } from 'electron'
import { pathToFileURL } from 'node:url'
import {
  DOCX_MEDIA_SCHEME_PRIVILEGE,
  RENDERER_SCHEME,
  RENDERER_SCHEME_PRIVILEGE,
  LEGACY_DOCX_MEDIA_SCHEME_PRIVILEGE,
  resolveRendererFile,
} from './renderer-scheme'

/** Register local renderer and document-media schemes before app ready. */
export function registerRendererScheme(): void {
  protocol.registerSchemesAsPrivileged([
    RENDERER_SCHEME_PRIVILEGE,
    DOCX_MEDIA_SCHEME_PRIVILEGE,
    LEGACY_DOCX_MEDIA_SCHEME_PRIVILEGE,
  ])
}

/** Serve each module's built renderer directory after app ready. */
export function installRendererProtocol(roots: Record<string, string>): void {
  const table = new Map(Object.entries(roots))
  protocol.handle(RENDERER_SCHEME, (request: Request) => {
    const file = resolveRendererFile(table, request.url)
    if (!file) return new Response(null, { status: 404 })
    return net
      .fetch(pathToFileURL(file).toString())
      .catch(() => new Response(null, { status: 404 }))
  })
}

export async function loadRendererUrl(
  target: WebContents | { webContents: WebContents },
  url: string,
): Promise<void> {
  const contents = 'webContents' in target ? target.webContents : target
  await contents.loadURL(new URL(url).toString())
}
