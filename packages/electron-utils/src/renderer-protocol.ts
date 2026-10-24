// Modified for Nawa: product branding and upgrade compatibility.
import { BrowserWindow, net, protocol, type WebContents, type Session } from 'electron'
import { BRAND_MIGRATION_PATH, migrateRendererBrandStorage } from './renderer-brand-migration'
import { pathToFileURL } from 'node:url'
import {
  DOCX_MEDIA_SCHEME_PRIVILEGE,
  RENDERER_SCHEME,
  RENDERER_SCHEME_PRIVILEGE,
  LEGACY_RENDERER_SCHEME,
  LEGACY_RENDERER_SCHEME_PRIVILEGE,
  LEGACY_DOCX_MEDIA_SCHEME_PRIVILEGE,
  resolveRendererFile,
} from './renderer-scheme'

/** Before app ready; a process may call registerSchemesAsPrivileged only once,
 * so hosts that register other schemes spread RENDERER_SCHEME_PRIVILEGE into
 * their own list instead. */
export function registerRendererScheme(): void {
  protocol.registerSchemesAsPrivileged([
    RENDERER_SCHEME_PRIVILEGE,
    LEGACY_RENDERER_SCHEME_PRIVILEGE,
    DOCX_MEDIA_SCHEME_PRIVILEGE,
    LEGACY_DOCX_MEDIA_SCHEME_PRIVILEGE,
  ])
}

/** After app ready: serve each module's built renderer directory. */
export function installRendererProtocol(roots: Record<string, string>): void {
  const table = new Map(Object.entries(roots))
  const serve = (request: Request) => {
    const url = new URL(request.url)
    if (table.has(url.hostname) && url.pathname === BRAND_MIGRATION_PATH) {
      return new Response(
        '<!doctype html><meta charset="utf-8"><title>Nawa settings migration</title>',
        {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': "default-src 'none'",
            'Cache-Control': 'no-store',
          },
        },
      )
    }
    const file = resolveRendererFile(table, request.url)
    if (!file) return new Response(null, { status: 404 })
    return net
      .fetch(pathToFileURL(file).toString())
      .catch(() => new Response(null, { status: 404 }))
  }
  protocol.handle(RENDERER_SCHEME, serve)
  protocol.handle(LEGACY_RENDERER_SCHEME, serve)
}

const migrations = new WeakMap<Session, Map<string, Promise<boolean>>>()

/** Preserve preferences before a module starts using its new Nawa origin. */
export async function loadRendererUrl(
  target: WebContents | { webContents: WebContents },
  url: string,
): Promise<void> {
  const contents = 'webContents' in target ? target.webContents : target
  const destination = new URL(url)
  if (destination.protocol === `${RENDERER_SCHEME}:` && contents.session) {
    let hosts = migrations.get(contents.session)
    if (!hosts) {
      hosts = new Map()
      migrations.set(contents.session, hosts)
    }
    let migration = hosts.get(destination.hostname)
    if (!migration) {
      migration = (async () => {
        const hidden = new BrowserWindow({
          show: false,
          skipTaskbar: true,
          webPreferences: {
            session: contents.session,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
          },
        })
        try {
          await migrateRendererBrandStorage(hidden.webContents, destination.hostname)
          return true
        } catch {
          // A blocked migration retains the old storage origin for this session.
          return false
        } finally {
          hidden.destroy()
        }
      })()
      hosts.set(destination.hostname, migration)
    }
    if (!(await migration)) destination.protocol = `${LEGACY_RENDERER_SCHEME}:`
  }
  await contents.loadURL(destination.toString())
}
