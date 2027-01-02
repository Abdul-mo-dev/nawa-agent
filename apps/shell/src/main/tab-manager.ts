import { nawaEnv } from '@nawa/branding'
// Modified for Nawa: product branding and upgrade compatibility.
import { loadRendererUrl } from '@nawa/electron-utils/renderer-protocol'
import { basename, join } from 'node:path'
import {
  DEFAULT_EXPLORER_LAYOUT,
  explorerBounds,
  type ExplorerLayout,
} from '../shared/explorer-layout'
import { registerExplorerLayout } from './explorer-layout-ipc'
import { realpathSync } from 'node:fs'
import { BrowserWindow, shell, WebContentsView } from 'electron'
import type { Rectangle, WebContents } from 'electron'

import { setActiveDocsResolver } from '../../../docs/src/main/docs-main'
import type { AiDocContent } from '../../../docs/src/shared/ipc'
import { createHtmlPresentView } from '../../../html/src/main/html-main'
import { createSheetsView, setActiveSheetsWebContents } from '../../../sheets/src/main/sheets-main'
import { setActiveSlidesWebContents } from '../../../slides/src/main/slides-main'
import { rendererUrl, safeExternalUrl } from '@nawa/electron-utils'
import {
  confirmEditorClose,
  disposeEditorView,
  editorCloseOrder,
  isDocumentTabKind,
  knownEditorDirty,
  openEditorView,
  queryEditorDirty,
  reloadEditorView,
  untitledEditorTitle,
  type EditorOpenOptions,
} from './editor-lifecycle'
import type { DocumentTabKind, OpenDocumentTab, TabKind, TabSummary } from '../shared/tabs-api'

/** a tab lifted out of the strip with its live view: what "Open in New Window",
 *  tear-off and dock hand back and forth between the shell and a detached window */
export interface DetachedTab {
  view: WebContentsView
  kind: TabKind
  title: string
  filePath?: string
}

interface TabRecord {
  id: string
  kind: TabKind
  /** Home and preview tabs are rendered by the shell window's own webContents. */
  view: WebContentsView | null
  title: string
  filePath?: string
  /** chrome-free Present tab: no file, no editor menu or save/export targets */
  present?: boolean
}

/** must match the tab strip's rendered height (apps/shell/src/renderer/src/TabBar.tsx) */
// Native content bounds follow the Explorer slot; fullscreen still covers the window.
const HOME_ID = 'home'

/**
 * Owns every open tab (Home + docs + sheets) inside the shell's single
 * BrowserWindow. Docs/sheets tabs are WebContentsView children of that
 * window; only the active one is visible at a time. Home has no view of its
 * own — hiding every other tab reveals the shell window's own content.
 */
export class TabManager {
  private readonly tabs: TabRecord[] = [{ id: HOME_ID, kind: 'home', view: null, title: 'Nawa' }]
  private explorerLayout: ExplorerLayout = { ...DEFAULT_EXPLORER_LAYOUT }
  private activeId: string = HOME_ID
  private nextId = 1
  private directoryStageDepth = 0
  private readonly directoryStageIds = new Set<string>()
  /** tab whose page entered HTML fullscreen (e.g. slides slideshow) — its view covers the tab strip */
  private htmlFullScreenId: string | null = null
  /** webContents ids whose view must cover the tab strip without HTML fullscreen
   *  (slides show: the window snaps via simpleFullScreen and asks for the bleed
   *  over IPC, since requestFullscreen would animate the native transition) */
  private readonly bleedWcIds = new Set<number>()
  /** tabs mid unsaved-changes prompt, so a second close click doesn't stack dialogs */
  private readonly closingIds = new Set<string>()
  /** A detached view keeps its load and fullscreen listeners when docked again. */
  private readonly trackedViews = new WeakSet<WebContentsView>()
  /** Sheets renderer mounted ahead of the next open: parsing its bundle and
   *  booting Univer is the bulk of a workbook's open time, and the shell hands
   *  the path over after mount anyway. */
  private spareSheetsView: WebContentsView | null = null
  private spareSheetsTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly shellWindow: BrowserWindow,
    private readonly onChanged: () => void,
    private readonly applyMenuFor: (kind: TabKind) => void,
    /** localized placeholder title for a tab that has no file yet */
    private readonly untitledTitleFor?: (kind: TabKind) => string,
  ) {
    // Layout once synchronously for macOS/Windows (bounds are already correct),
    // then once more on the next tick. On Linux/X11, `resize` fires before the
    // window manager applies the new size, so getContentBounds() is still the
    // pre-maximize size inside the handler and a follow-up layout is required.

    shellWindow.on('resize', () => {
      this.layout()
      setImmediate(() => this.layout())
    })
    registerExplorerLayout(shellWindow, (layout) => {
      this.explorerLayout = layout
      this.layout()
    })
  }

  private scheduleSpareSheetsView(delayMs: number): void {
    if (nawaEnv(process.env, 'NO_SPARE_VIEW') || this.spareSheetsTimer || this.spareSheetsView)
      return
    if (this.tabs.find((t) => t.id === this.activeId)?.kind !== 'sheets') return
    this.spareSheetsTimer = setTimeout(() => {
      this.spareSheetsTimer = null
      if (this.spareSheetsView || this.shellWindow.isDestroyed()) return
      const active = this.tabs.find((t) => t.id === this.activeId)
      if (active?.kind !== 'sheets') return
      const view = createSheetsView({ includeAiHandlers: false })
      // registering the session made the spare the menu-action target
      setActiveSheetsWebContents(active.view?.webContents ?? null)
      this.shellWindow.contentView.addChildView(view)
      view.setVisible(false)
      view.setBounds(this.contentBounds())
      view.webContents.once('render-process-gone', () => {
        if (this.spareSheetsView !== view) return
        this.spareSheetsView = null
        view.webContents.close()
      })
      this.spareSheetsView = view
    }, delayMs)
  }

  private takeSpareSheetsView(): WebContentsView | null {
    const view = this.spareSheetsView
    this.spareSheetsView = null
    return view && !view.webContents.isDestroyed() ? view : null
  }

  private discardSpareSheetsView(): void {
    if (this.spareSheetsTimer) clearTimeout(this.spareSheetsTimer)
    this.spareSheetsTimer = null
    const spare = this.spareSheetsView
    this.spareSheetsView = null
    if (!spare) return
    this.shellWindow.contentView.removeChildView(spare)
    spare.webContents.close()
  }

  private untitled(kind: TabKind, fallback: string): string {
    return this.untitledTitleFor?.(kind) ?? fallback
  }

  private contentBounds(): Rectangle {
    const { width, height } = this.shellWindow.getContentBounds()
    if (this.htmlFullScreenId !== null && this.htmlFullScreenId === this.activeId) {
      return { x: 0, y: 0, width, height }
    }
    const active = this.tabs.find((t) => t.id === this.activeId)
    if (active?.view && this.bleedWcIds.has(active.view.webContents.id)) {
      return { x: 0, y: 0, width, height }
    }
    return explorerBounds(
      width,
      height,
      this.explorerLayout,
      this.shellWindow.webContents.zoomFactor,
    )
  }

  /** Grow/restore a tab view over the tab strip on request (slides show fullscreen) */
  setContentBleed(wc: WebContents, on: boolean): void {
    if (on) this.bleedWcIds.add(wc.id)
    else this.bleedWcIds.delete(wc.id)
    this.layout()
  }

  // Each editor is a separate renderer. Scale its UI without changing the document's own zoom.
  private syncWindowZoom(view: WebContentsView): void {
    if (view.webContents.isDestroyed()) return
    const factor = this.shellWindow.webContents.zoomFactor
    if (view.webContents.zoomFactor !== factor) view.webContents.zoomFactor = factor
  }

  private trackView(view: WebContentsView): void {
    if (this.trackedViews.has(view)) return
    this.trackedViews.add(view)
    // resolved at event time: the same view gets a fresh id every time it docks
    const currentId = () => this.tabs.find((t) => t.view === view)?.id
    view.webContents.on('did-finish-load', () => {
      if (!this.shellWindow.isDestroyed() && currentId() === this.activeId)
        this.syncWindowZoom(view)
    })
    view.webContents.on('enter-html-full-screen', () => {
      const id = currentId()
      if (id === undefined) return
      this.htmlFullScreenId = id
      this.layout()
    })
    view.webContents.on('leave-html-full-screen', () => {
      const id = currentId()
      if (id !== undefined && this.htmlFullScreenId === id) this.htmlFullScreenId = null
      this.layout()
    })
  }

  /** re-fit the active tab's view after a window resize */
  layout(): void {
    // Deferred resize layouts can land after the shell window was closed.
    if (this.shellWindow.isDestroyed()) return
    const active = this.tabs.find((t) => t.id === this.activeId)
    if (active?.view) {
      this.syncWindowZoom(active.view)
      active.view.setBounds(this.contentBounds())
      active.view.setVisible(!this.explorerLayout.suspended)
    }
  }

  /** files open in any tab, for the open-documents registry */
  openFilePaths(): string[] {
    return this.tabs.flatMap((t) => (t.filePath ? [t.filePath] : []))
  }

  list(): TabSummary[] {
    return this.tabs
      .filter((t) => !this.directoryStageIds.has(t.id))
      .map((t) => ({
        id: t.id,
        kind: t.kind,
        title: t.title,
        closable: t.id !== HOME_ID,
        active: t.id === this.activeId,
        ...(t.filePath ? { filePath: t.filePath } : {}),
      }))
  }

  /**
   * Documents an MCP agent may act on: every editor tab except Home (no file)
   * and chrome-free Present tabs (a live preview of another tab's document, so
   * acting on it would double-count that document).
   *
   * Docs resolves dirtiness asynchronously in its renderer.
   */
  async openDocuments(): Promise<OpenDocumentTab[]> {
    const tabs = this.tabs.filter(
      (tab) =>
        isDocumentTabKind(tab.kind) &&
        !tab.present &&
        tab.view &&
        !this.directoryStageIds.has(tab.id),
    )
    return Promise.all(
      tabs.map(async (tab) => ({
        id: tab.id,
        kind: tab.kind as DocumentTabKind,
        title: tab.title,
        ...(tab.filePath ? { filePath: tab.filePath } : {}),
        active: tab.id === this.activeId,
        dirty: await queryEditorDirty(tab.kind, tab.view!.webContents),
      })),
    )
  }

  /** Private staging views are invisible to tabs, MCP open-document lists and user focus. */
  openDirectoryStage(kind: DocumentTabKind, path: string): string {
    this.directoryStageDepth++
    try {
      if (!isDocumentTabKind(kind)) throw new Error('Unsupported directory staging editor.')
      return this.mountDocument(kind, { path })
    } finally {
      this.directoryStageDepth--
      this.refreshActiveTargets()
    }
  }

  closeDirectoryStage(id: string): void {
    if (!this.directoryStageIds.has(id)) return
    this.closeTabWithoutPrompt(id)
    this.directoryStageIds.delete(id)
    this.refreshActiveTargets()
  }

  openHomeTab(): void {
    this.activateTab(HOME_ID)
  }

  openPreviewTab(path: string): string {
    const existing = this.findTabOfKindByPath('preview', path)
    if (existing) {
      this.activateTab(existing)
      return existing
    }
    const id = `t${this.nextId++}`
    this.tabs.push({ id, kind: 'preview', view: null, title: basename(path), filePath: path })
    this.activateTab(id)
    return id
  }

  /** The in-app user manual (issue #1520): a closable tab showing the shell
      renderer's help mode — the same bundle, branched on ?mode=help, so no
      second renderer build is needed. */
  openHelpTab(): string {
    // F1 again, or the Help menu while the manual is already open, focuses it
    // instead of stacking a second copy: the tab is closable (only Home is
    // not), so "press F1 again" is an ordinary thing to do
    const existing = this.tabs.find((t) => t.kind === 'help')
    if (existing) {
      this.activateTab(existing.id)
      return existing.id
    }
    const view = createHelpView()
    this.trackView(view)
    const id = `t${this.nextId++}`
    this.shellWindow.contentView.addChildView(view)
    view.setVisible(false)
    this.tabs.push({ id, kind: 'help', view, title: this.untitled('help', 'Nawa Help') })
    this.activateTab(id)
    return id
  }

  openDocsTab(
    openPath?: string,
    options?: { newBlank?: boolean; aiContent?: AiDocContent },
  ): string {
    return this.mountDocument('docs', { path: openPath, ...options })
  }

  openSheetsTab(openPath?: string, options?: { newBlank?: boolean }): string {
    return this.mountDocument('sheets', { path: openPath, ...options })
  }

  openSlidesTab(openPath?: string): string {
    return this.mountDocument('slides', { path: openPath })
  }

  openPdfTab(openPath: string): string {
    return this.mountDocument('pdf', { path: openPath })
  }

  /** Remount the tab's renderer so it re-reads its file from disk (View > Reload). */
  reloadTab(id: string): void {
    const tab = this.tabs.find((t) => t.id === id)
    if (tab?.view) reloadEditorView(tab.kind, tab.view.webContents)
  }

  openMarkdownTab(openPath?: string): string {
    return this.mountDocument('markdown', { path: openPath })
  }

  openHtmlTab(openPath?: string): string {
    return this.mountDocument('html', { path: openPath })
  }

  private mountDocument(kind: DocumentTabKind, options: EditorOpenOptions): string {
    const spareView = kind === 'sheets' ? this.takeSpareSheetsView() : null
    const view = openEditorView(kind, { ...options, spareView })
    const id = `t${this.nextId++}`
    if (!spareView) {
      this.shellWindow.contentView.addChildView(view)
      view.setVisible(false)
    }
    this.trackView(view)
    this.tabs.push({
      id,
      kind,
      view,
      title: options.path ? basename(options.path) : this.untitled(kind, untitledEditorTitle(kind)),
      filePath: options.path,
    })
    this.activateTab(id)
    return id
  }

  /** Present → New tab: a chrome-free html tab showing the owner tab's live preview */
  openHtmlPresentTab(owner: WebContents, title: string): string {
    const view = createHtmlPresentView(owner, title)
    const id = `t${this.nextId++}`
    this.shellWindow.contentView.addChildView(view)
    view.setVisible(false)
    this.trackView(view)
    this.tabs.push({
      id,
      kind: 'html',
      view,
      title: title || this.untitled('html', 'AI HTML'),
      present: true,
    })
    this.activateTab(id)
    return id
  }

  activateTab(id: string): void {
    if (this.directoryStageDepth > 0) {
      this.directoryStageIds.add(id)
      const view = this.tabs.find((tab) => tab.id === id)?.view
      view?.setBounds(this.contentBounds())
      view?.setVisible(false)
      return
    }
    if (this.directoryStageIds.has(id)) return
    const target = this.tabs.find((t) => t.id === id)
    if (!target) return
    for (const t of this.tabs) t.view?.setVisible(t.id === id && !this.explorerLayout.suspended)
    if (target.view) {
      this.syncWindowZoom(target.view)
      target.view.setBounds(this.contentBounds())
    }
    this.activeId = id
    if (target.kind === 'sheets') this.scheduleSpareSheetsView(3000)
    else this.discardSpareSheetsView()
    this.refreshActiveTargets()
    this.focusActiveView()
    this.onChanged()
  }

  /** Hand keyboard focus to the active tab's view. The click that opened or
   *  switched a tab lands on the chrome webContents (tab strip, Home list),
   *  and a WebContentsView made visible does not take focus on its own — so
   *  without this, typing after every open/switch keeps going to a hidden
   *  view. Home has no view of its own; the shell window's webContents is
   *  the focus target there. Skipped while the window is unfocused
   *  (background opens must not steal OS focus); the window's `focus`
   *  handler re-runs it. */
  focusActiveView(): void {
    if (this.shellWindow.isDestroyed() || !this.shellWindow.isFocused()) return
    const target = this.tabs.find((t) => t.id === this.activeId)
    if (!target) return
    if (target.view) target.view.webContents.focus()
    else this.shellWindow.webContents.focus()
  }

  /** Re-point the process-global active-editor targets and the app menu at this
   *  window's active tab. Called on every activation and on shell-window focus:
   *  a detached editor window ("Open in New Window") claims the same globals
   *  while it is focused. */
  refreshActiveTargets(): void {
    const target = this.tabs.find((t) => t.id === this.activeId)
    if (!target) return
    setActiveDocsResolver(target.kind === 'docs' ? () => target.view!.webContents : () => null)
    if (target.kind === 'sheets' && target.view) setActiveSheetsWebContents(target.view.webContents)
    if (target.kind === 'slides' && target.view) setActiveSlidesWebContents(target.view.webContents)
    this.applyMenuFor(target.present ? 'home' : target.kind)
  }

  /** move a tab to a new index in the strip; Home is pinned at index 0 */
  reorderTab(id: string, toIndex: number): void {
    if (id === HOME_ID) return
    const fromIndex = this.tabs.findIndex((t) => t.id === id)
    if (fromIndex < 0) return
    const clamped = Math.min(Math.max(Math.trunc(toIndex), 1), this.tabs.length - 1)
    if (clamped === fromIndex) return
    const [moved] = this.tabs.splice(fromIndex, 1)
    this.tabs.splice(clamped, 0, moved)
    this.onChanged()
  }

  /** kind, title and file of the document tab rendered by `webContentsId` (Home has no view) */
  describeWebContents(
    webContentsId: number,
  ): { kind: TabKind; title: string; filePath?: string } | null {
    const tab = this.tabs.find((t) => t.view?.webContents.id === webContentsId)
    if (!tab) return null
    return { kind: tab.kind, title: tab.title, ...(tab.filePath ? { filePath: tab.filePath } : {}) }
  }

  tabIdForWebContents(webContentsId: number): string | undefined {
    return this.tabs.find((t) => t.view?.webContents.id === webContentsId)?.id
  }

  /** a module opened a file inside an existing tab (⌘O / queued path) — sync title + dedupe path */
  setTabFileFor(webContentsId: number, filePath: string): void {
    const tab = this.tabs.find((t) => t.view?.webContents.id === webContentsId)
    if (!tab) return
    tab.filePath = filePath
    tab.title = basename(filePath)
    this.onChanged()
  }

  /** an untitled document named itself before its first save (html: from the first AI request) */
  setTabTitleFor(webContentsId: number, title: string): void {
    const tab = this.tabs.find((t) => t.view?.webContents.id === webContentsId)
    if (!tab || tab.filePath || tab.title === title) return
    tab.title = title
    this.onChanged()
  }

  /** a file was renamed on disk (rename from the Home list) — sync any open tab's title/path;
   *  returns the affected views so callers can notify the embedded editors */
  renameTabFile(
    oldPath: string,
    newPath: string,
  ): Array<{ kind: TabKind; webContents: WebContents }> {
    const affected: Array<{ kind: TabKind; webContents: WebContents }> = []
    let changed = false
    for (const tab of this.tabs) {
      if (tab.filePath !== oldPath) continue
      tab.filePath = newPath
      tab.title = basename(newPath)
      changed = true
      if (tab.view) affected.push({ kind: tab.kind, webContents: tab.view.webContents })
    }
    if (changed) this.onChanged()
    return affected
  }

  /** Sheets tabs whose renderer reports unsaved journal edits. */
  dirtySheetsTabs(): Array<{ id: string; webContents: WebContents }> {
    return this.sheetsTabs().filter(({ webContents }) => knownEditorDirty('sheets', webContents))
  }

  /** Tabs needing a prompt or a renderer-side dirty check before quitting. */
  windowCloseCandidates(): string[] {
    return editorCloseOrder.flatMap((kind) =>
      this.tabs
        .filter(
          (tab) =>
            tab.kind === kind &&
            tab.view &&
            !this.directoryStageIds.has(tab.id) &&
            (this.closingIds.has(tab.id) || knownEditorDirty(kind, tab.view.webContents) !== false),
        )
        .map(({ id }) => id),
    )
  }

  /** all live docs tabs — dirtiness lives renderer-side, caller queries async (shell-close guard) */
  docsTabs(): Array<{ id: string; webContents: WebContents }> {
    return this.tabs
      .filter((t) => t.kind === 'docs' && t.view)
      .map((t) => ({ id: t.id, webContents: t.view!.webContents }))
  }

  /** all live slides tabs (MCP bridge resolves its new tab's webContents through this) */
  slidesTabs(): Array<{ id: string; webContents: WebContents }> {
    return this.tabs
      .filter((t) => t.kind === 'slides' && t.view)
      .map((t) => ({ id: t.id, webContents: t.view!.webContents }))
  }

  /** all live sheets tabs (MCP bridge resolves its new tab's webContents through this) */
  sheetsTabs(): Array<{ id: string; webContents: WebContents }> {
    return this.tabs
      .filter((t) => t.kind === 'sheets' && t.view)
      .map((t) => ({ id: t.id, webContents: t.view!.webContents }))
  }

  /** closes whichever tab is currently active; no-op for Home (Cmd+W target) */
  closeActiveTab(): void {
    void this.closeTab(this.activeId)
  }

  async closeTab(id: string): Promise<void> {
    if (this.directoryStageIds.has(id)) {
      this.closeDirectoryStage(id)
      return
    }
    if (id === HOME_ID) return
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab || this.closingIds.has(id)) return
    if (
      tab.view &&
      knownEditorDirty(tab.kind, tab.view.webContents) !== false &&
      !(await this.confirmTabClose(id))
    )
      return
    this.removeTab(id)
  }

  async confirmTabClose(id: string): Promise<boolean> {
    const tab = this.tabs.find((entry) => entry.id === id)
    if (!tab?.view) return true
    if (this.closingIds.has(id)) return false
    this.closingIds.add(id)
    try {
      return await confirmEditorClose(tab.kind, tab.view.webContents, this.shellWindow, () => {
        if (this.activeId !== id) this.activateTab(id)
      })
    } finally {
      this.closingIds.delete(id)
    }
  }

  /**
   * Close a tab with no save prompt. The caller must have already settled the
   * document's unsaved changes (the MCP close tool saves or discards first):
   * this is the plain removal step of `closeTab`, so a dialog never appears in
   * a flow the user did not start.
   * Returns false when there is no such tab (already closed) or one is mid-prompt.
   */
  closeTabWithoutPrompt(id: string): boolean {
    if (id === HOME_ID) return false
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab || this.closingIds.has(id)) return false
    this.removeTab(id)
    return true
  }

  // Home is pinned before the documents. Prefer a visible document on
  // either side of the removed slot before returning to chat.
  private activateNeighbour(index: number): void {
    const available = (tab: TabRecord) => tab.id !== HOME_ID && !this.directoryStageIds.has(tab.id)
    const next =
      this.tabs.slice(0, index).reverse().find(available) ?? this.tabs.slice(index).find(available)
    this.activateTab(next?.id ?? HOME_ID)
  }

  /** detach + drop one tab and re-activate a neighbour (no guards, no prompts) */
  private removeTab(id: string): void {
    const idx = this.tabs.findIndex((t) => t.id === id)
    if (idx < 0) return
    if (this.htmlFullScreenId === id) this.htmlFullScreenId = null
    const [removed] = this.tabs.splice(idx, 1)
    if (this.activeId === id) {
      this.activateNeighbour(idx)
    } else {
      this.onChanged()
    }
    if (removed.view) {
      removed.view.setVisible(false)
      this.shellWindow.contentView.removeChildView(removed.view)
      void disposeEditorView(removed.kind, removed.view.webContents).catch((cause) => {
        console.warn('[tabs] could not unload a closed document view:', cause)
      })
    }
  }

  /** Remove a tab from the strip WITHOUT destroying its WebContentsView and
   *  hand it to the caller ("Open in New Window" — the live document, unsaved
   *  edits included, moves into a detached editor window). Null while a close
   *  prompt is pending on the tab. */
  detachTab(id: string): DetachedTab | null {
    if (id === HOME_ID) return null
    const idx = this.tabs.findIndex((t) => t.id === id)
    const tab = idx >= 0 ? this.tabs[idx] : undefined
    if (!tab?.view || tab.present || this.closingIds.has(id)) return null
    this.tabs.splice(idx, 1)
    if (this.htmlFullScreenId === id) this.htmlFullScreenId = null
    const view = tab.view
    view.setVisible(false)
    this.shellWindow.contentView.removeChildView(view)
    if (this.activeId === id) {
      this.activateNeighbour(idx)
    } else {
      this.onChanged()
    }
    return { view, kind: tab.kind, title: tab.title, filePath: tab.filePath }
  }

  /** Whether a tab can leave the strip for its own window (tear-off / Open in
   *  New Window): every document tab except a chrome-free Present tab. */
  canDetachTab(id: string): boolean {
    const tab = this.tabs.find((t) => t.id === id)
    return !!tab?.view && !tab.present && !this.closingIds.has(id)
  }

  /**
   * The inverse of detachTab: a live view coming back from a detached window
   * (dock by dragging the window onto the strip, or a tear-off that returned
   * mid-gesture) becomes a tab again at `index` — Home stays pinned at 0, an
   * out-of-range or omitted index appends — and is activated. The document,
   * unsaved edits included, is untouched: only the view's parent changes.
   */
  attachTab(record: DetachedTab, index?: number): string {
    const id = `t${this.nextId++}`
    const { view } = record
    this.shellWindow.contentView.addChildView(view)
    view.setVisible(false)
    this.trackView(view)
    const slot =
      index === undefined || !Number.isFinite(index)
        ? this.tabs.length
        : Math.min(Math.max(Math.trunc(index), 1), this.tabs.length)
    this.tabs.splice(slot, 0, {
      id,
      kind: record.kind,
      view,
      title: record.title,
      filePath: record.filePath,
    })
    this.activateTab(id)
    return id
  }

  /** the editor tab showing this file, whichever module owns it (path compared after resolving links) */
  findTabByPath(
    path?: string,
  ): { id: string; kind: TabKind; webContents: WebContents } | undefined {
    const wanted = canonicalPath(path)
    const tab = this.tabs.find(
      (t) => t.view && t.filePath && !t.present && canonicalPath(t.filePath) === wanted,
    )
    return tab?.view ? { id: tab.id, kind: tab.kind, webContents: tab.view.webContents } : undefined
  }

  webContentsForTab(id: string): WebContents | undefined {
    return this.tabs.find((t) => t.id === id)?.view?.webContents
  }

  private findTabOfKindByPath(kind: TabKind, path?: string): string | undefined {
    const wanted = canonicalPath(path)
    return this.tabs.find(
      (t) =>
        t.kind === kind &&
        (t.view || t.kind === 'preview') &&
        t.filePath &&
        !t.present &&
        canonicalPath(t.filePath) === wanted,
    )?.id
  }

  findDocsTabByPath(path?: string): string | undefined {
    return this.findTabOfKindByPath('docs', path)
  }

  findSheetsTab(): string | undefined {
    return this.tabs.find((t) => t.kind === 'sheets')?.id
  }

  findSheetsTabByPath(path?: string): string | undefined {
    return this.findTabOfKindByPath('sheets', path)
  }

  findSlidesTabByPath(path?: string): string | undefined {
    return this.findTabOfKindByPath('slides', path)
  }

  findPdfTabByPath(path?: string): string | undefined {
    return this.findTabOfKindByPath('pdf', path)
  }

  findMarkdownTabByPath(path?: string): string | undefined {
    return this.findTabOfKindByPath('markdown', path)
  }

  findHtmlTabByPath(path?: string): string | undefined {
    return this.findTabOfKindByPath('html', path)
  }

  /** the active tab's html view, if the active tab is html (html menu target) */
  activeHtmlTab(): { id: string; webContents: WebContents; filePath?: string } | undefined {
    const tab = this.tabs.find((t) => t.id === this.activeId)
    return tab?.kind === 'html' && tab.view && !tab.present
      ? { id: tab.id, webContents: tab.view.webContents, filePath: tab.filePath }
      : undefined
  }

  /** the active tab's markdown view, if the active tab is markdown (markdown menu target) */
  activeMarkdownTab(): { id: string; webContents: WebContents; filePath?: string } | undefined {
    const tab = this.tabs.find((t) => t.id === this.activeId)
    return tab?.kind === 'markdown' && tab.view
      ? { id: tab.id, webContents: tab.view.webContents, filePath: tab.filePath }
      : undefined
  }

  /** the active tab's pdf view, if the active tab is a pdf (pdf menu target) */
  activePdfTab(): { id: string; webContents: WebContents; filePath?: string } | undefined {
    const tab = this.tabs.find((t) => t.id === this.activeId)
    return tab?.kind === 'pdf' && tab.view
      ? { id: tab.id, webContents: tab.view.webContents, filePath: tab.filePath }
      : undefined
  }
}

export function canonicalPath(path: string | undefined): string | undefined {
  if (path === undefined) return undefined
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}

/** The manual shares the shell's renderer bundle and preload: the view is just
    the shell renderer at ?mode=help. Dev serves it from the dev server, the
    packaged app from the `help` scheme root registered in shell main. */
function createHelpView(): WebContentsView {
  const view = new WebContentsView({
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  view.webContents.setWindowOpenHandler(({ url }) => {
    const target = safeExternalUrl(url)
    if (target) void shell.openExternal(target)
    return { action: 'deny' }
  })
  void loadRendererUrl(
    view.webContents,
    rendererUrl(process.env.ELECTRON_RENDERER_URL, 'help', { mode: 'help' }),
  )
  return view
}
