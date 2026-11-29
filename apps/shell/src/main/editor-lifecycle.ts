import type { BrowserWindow, WebContents, WebContentsView } from 'electron'
import {
  createDocsView,
  docsQueryDirty,
  markDocsNewBlank,
  queueDocsAiContent,
  requestDocsClose,
  teardownDocsRenderer,
} from '../../../docs/src/main/docs-main'
import type { AiDocContent } from '../../../docs/src/shared/ipc'
import { createHtmlView, htmlIsDirty, requestHtmlClose } from '../../../html/src/main/html-main'
import {
  createMarkdownView,
  markdownIsDirty,
  requestMarkdownClose,
} from '../../../markdown/src/main/markdown-main'
import {
  clearPdfDirty,
  createPdfView,
  pdfIsDirty,
  requestPdfClose,
} from '../../../pdf/src/main/pdf-main'
import {
  createSheetsView,
  nudgeQueuedWorkbook,
  queueWorkbookForView,
  requestSheetsClose,
  setSheetsNewBlank,
  sheetsPendingEditCount,
} from '../../../sheets/src/main/sheets-main'
import {
  createSlidesView,
  requestSlidesClose,
  slidesIsDirty,
} from '../../../slides/src/main/slides-main'
import type { DocumentTabKind, TabKind } from '../shared/tabs-api'
import { disposeDocumentContents } from './editor-view-lifecycle'

export interface EditorOpenOptions {
  path?: string
  newBlank?: boolean
  aiContent?: AiDocContent
  spareView?: WebContentsView | null
}

type DirtyCheck =
  | { isDirty: (contents: WebContents) => boolean; queryDirty?: never }
  | { isDirty?: never; queryDirty: (contents: WebContents) => Promise<boolean> }

type EditorLifecycle = DirtyCheck & {
  untitled: string
  open: (options: EditorOpenOptions) => WebContentsView
  confirmClose: (contents: WebContents, parent: BrowserWindow) => Promise<boolean>
  beforeReload?: (contents: WebContents) => void
  dispose?: (contents: WebContents) => Promise<void>
}

const editors: Record<DocumentTabKind, EditorLifecycle> = {
  docs: {
    untitled: 'Nawa Docs',
    open({ path, newBlank, aiContent }) {
      const view = createDocsView(path)
      if (newBlank) markDocsNewBlank(view.webContents.id)
      if (aiContent) queueDocsAiContent(view.webContents.id, aiContent)
      return view
    },
    queryDirty: (contents) => docsQueryDirty(contents),
    confirmClose: (contents, parent) => requestDocsClose(contents, parent),
    async dispose(contents) {
      teardownDocsRenderer(contents)
      await disposeDocumentContents(contents)
    },
  },
  sheets: {
    untitled: 'AI Sheets',
    open({ path, newBlank, spareView }) {
      if (newBlank) setSheetsNewBlank()
      const view =
        spareView ?? createSheetsView({ includeAiHandlers: false, openingWorkbook: Boolean(path) })
      // Queue by view so opening several files cannot overwrite another tab's path.
      if (path) {
        queueWorkbookForView(view.webContents, path)
        if (spareView) nudgeQueuedWorkbook(view.webContents)
      }
      return view
    },
    isDirty: ({ id }) => sheetsPendingEditCount(id) > 0,
    confirmClose: (contents, parent) => requestSheetsClose(contents, parent),
  },
  slides: {
    untitled: 'AI Slides',
    open: ({ path }) => createSlidesView(path),
    isDirty: ({ id }) => slidesIsDirty(id),
    confirmClose: (contents, parent) => requestSlidesClose(contents, parent),
  },
  pdf: {
    untitled: 'PDF',
    open: ({ path }) => createPdfView(path),
    isDirty: ({ id }) => pdfIsDirty(id),
    confirmClose: (contents, parent) => requestPdfClose(contents, parent),
    beforeReload: ({ id }) => clearPdfDirty(id),
  },
  markdown: {
    untitled: 'AI Markdown',
    open: ({ path }) => createMarkdownView(path),
    isDirty: ({ id }) => markdownIsDirty(id),
    confirmClose: (contents, parent) => requestMarkdownClose(contents, parent),
  },
  html: {
    untitled: 'AI HTML',
    open: ({ path }) => createHtmlView(path),
    isDirty: ({ id }) => htmlIsDirty(id),
    confirmClose: (contents, parent) => requestHtmlClose(contents, parent),
  },
}

export const editorCloseOrder: readonly DocumentTabKind[] = [
  'sheets',
  'pdf',
  'markdown',
  'html',
  'slides',
  'docs',
]

export function isDocumentTabKind(kind: TabKind): kind is DocumentTabKind {
  return Object.hasOwn(editors, kind)
}

export function openEditorView(kind: DocumentTabKind, options: EditorOpenOptions): WebContentsView {
  return editors[kind].open(options)
}

export function untitledEditorTitle(kind: DocumentTabKind): string {
  return editors[kind].untitled
}

/** An undefined result means the editor must be queried asynchronously. */
export function knownEditorDirty(kind: TabKind, contents: WebContents): boolean | undefined {
  if (contents.isDestroyed() || !isDocumentTabKind(kind)) return false
  return editors[kind].isDirty?.(contents)
}

export async function queryEditorDirty(kind: TabKind, contents: WebContents): Promise<boolean> {
  if (contents.isDestroyed() || !isDocumentTabKind(kind)) return false
  const editor = editors[kind]
  // The renderer-side Docs query treats an unresponsive renderer as dirty.
  return editor.queryDirty ? editor.queryDirty(contents) : editor.isDirty(contents)
}

export async function confirmEditorClose(
  kind: TabKind,
  contents: WebContents,
  parent: BrowserWindow,
  onDirty?: () => void,
): Promise<boolean> {
  if (!isDocumentTabKind(kind)) return true
  const isDirty = knownEditorDirty(kind, contents) ?? (await queryEditorDirty(kind, contents))
  if (!isDirty) return true
  if (parent.isDestroyed() || contents.isDestroyed()) return true
  onDirty?.()
  return editors[kind].confirmClose(contents, parent)
}

export function reloadEditorView(kind: TabKind, contents: WebContents): void {
  if (contents.isDestroyed()) return
  if (isDocumentTabKind(kind)) editors[kind].beforeReload?.(contents)
  contents.reload()
}

export async function disposeEditorView(kind: TabKind, contents: WebContents): Promise<void> {
  if (contents.isDestroyed()) return
  const dispose = isDocumentTabKind(kind) ? editors[kind].dispose : undefined
  if (dispose) await dispose(contents)
  else contents.close()
}
