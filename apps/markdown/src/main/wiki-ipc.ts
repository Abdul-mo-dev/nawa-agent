import { dirname, extname, resolve } from 'node:path'
import { MARKDOWN_CHANNELS } from '../shared/ipc'
import { createWikiNote } from './wiki-create'
import { rememberWikiFragment, takeWikiFragment } from './wiki-fragment'
import { wikiHeads } from './wiki-heads'
import { nodeVaultFs, wikiBacklinks, wikiGraph, wikiTags } from './wiki-index'
import { listWikiNotes } from './wiki-notes'
import { nodeFs, resolveWikiLinks } from './wiki-resolve'
import { safeWikiPath } from './wiki-paths'

export interface WikiContext {
  fromPath: string
  root: string
  writable: boolean
}
interface Contents {
  id: number
  isDestroyed(): boolean
}
export interface WikiIpcHost {
  handle(channel: string, listener: (event: { sender: Contents }, ...args: any[]) => unknown): void
  context(contents: Contents): WikiContext
  openNote?(contents: Contents, path: string, context: WikiContext): void | Promise<void>
  grantImage(contents: Contents, path: string): void
}
const IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.avif',
  '.ico',
])
const samePath = (a: string, b: string) => a === b || (!!a && !!b && resolve(a) === resolve(b))

/** Context comes from main, never from a renderer-supplied root or source path. */
export function registerWikiIpc(host: WikiIpcHost): void {
  const current = (sender: Contents, snapshot: WikiContext) => {
    const now = host.context(sender)
    if (sender.isDestroyed() || now.fromPath !== snapshot.fromPath || now.root !== snapshot.root)
      throw new Error('Wiki document changed during the request.')
  }
  const source = (sender: Contents, requested?: unknown) => {
    const ctx = host.context(sender)
    if (
      requested !== undefined &&
      (typeof requested !== 'string' || !samePath(requested, ctx.fromPath))
    )
      throw new Error('Wiki source is not this editor document.')
    return ctx
  }
  host.handle(MARKDOWN_CHANNELS.openWikiNote, async ({ sender }, path) => {
    const ctx = source(sender)
    if (
      typeof path !== 'string' ||
      !/\.(?:md|markdown|txt)$/i.test(path) ||
      !(await nodeFs(ctx.root).isFile(path))
    )
      throw new Error('Note is outside its wiki scope.')
    current(sender, ctx)
    if (!host.openNote) throw new Error('Opening linked notes is unavailable.')
    await host.openNote(sender, path, ctx)
  })
  host.handle(MARKDOWN_CHANNELS.resolveWikiLinks, async ({ sender }, request) => {
    const ctx = source(sender, request?.fromPath)
    if (
      !Array.isArray(request?.targets) ||
      request.targets.length > 512 ||
      request.targets.some((v: unknown) => typeof v !== 'string' || v.length > 1024)
    )
      throw new Error('Invalid wiki target batch.')
    const found = await resolveWikiLinks(request.targets, ctx, nodeFs(ctx.root))
    current(sender, ctx)
    for (const answer of found.values())
      if (answer.found && IMAGE_EXTS.has(extname(answer.path).toLowerCase()))
        host.grantImage(sender, answer.path)
    return Object.fromEntries(found)
  })
  host.handle(MARKDOWN_CHANNELS.listWikiNotes, async ({ sender }) => {
    const ctx = source(sender)
    const notes = await listWikiNotes(ctx.root, nodeFs(ctx.root))
    current(sender, ctx)
    return notes
  })
  host.handle(MARKDOWN_CHANNELS.wikiHeads, async ({ sender }, request) => {
    const ctx = source(sender, request?.fromPath)
    if (typeof request?.target !== 'string' || request.target.length > 1024) return []
    const result = await wikiHeads(request.target, ctx.fromPath, ctx.root)
    current(sender, ctx)
    return result
  })
  host.handle(MARKDOWN_CHANNELS.createWikiNote, async ({ sender }, request) => {
    try {
      const ctx = source(sender)
      if (!ctx.writable || typeof request?.target !== 'string' || request.target.length > 1024)
        return { ok: false }
      const result = await createWikiNote(request.target, {
        root: ctx.root,
        fromDir: ctx.fromPath ? dirname(ctx.fromPath) : '',
      })
      current(sender, ctx)
      return result ? { ok: true, ...result } : { ok: false }
    } catch {
      return { ok: false }
    }
  })
  host.handle(MARKDOWN_CHANNELS.rememberWikiFragment, async ({ sender }, path, fragment) => {
    const ctx = source(sender)
    if (
      typeof path !== 'string' ||
      typeof fragment !== 'string' ||
      fragment.length > 1024 ||
      !(await safeWikiPath(path, ctx.root))
    )
      return
    current(sender, ctx)
    rememberWikiFragment(resolve(path), fragment)
  })
  host.handle(MARKDOWN_CHANNELS.takeWikiFragment, ({ sender }, path) => {
    const ctx = source(sender, path)
    return takeWikiFragment(ctx.fromPath ? resolve(ctx.fromPath) : '')
  })
  host.handle(MARKDOWN_CHANNELS.wikiBacklinks, async ({ sender }, path) => {
    const ctx = source(sender, path)
    const result = await wikiBacklinks(ctx.root, ctx.fromPath, nodeVaultFs(ctx.root))
    current(sender, ctx)
    return result
  })
  host.handle(MARKDOWN_CHANNELS.wikiGraph, async ({ sender }) => {
    const ctx = source(sender)
    const graph = await wikiGraph(ctx.root, nodeVaultFs(ctx.root))
    current(sender, ctx)
    return graph
  })
  host.handle(MARKDOWN_CHANNELS.wikiTags, async ({ sender }) => {
    const ctx = source(sender)
    const tags = await wikiTags(ctx.root, nodeVaultFs(ctx.root))
    current(sender, ctx)
    return tags
  })
}
