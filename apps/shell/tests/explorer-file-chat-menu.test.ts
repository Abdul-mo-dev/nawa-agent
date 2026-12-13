// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ExplorerHome } from '../src/renderer/src/explorer/ExplorerHome'
import { LocaleProvider } from '../src/renderer/src/locale'
import { LAST_LOCATION_KEY, type Item } from '../src/renderer/src/explorer/model'
import { DEFAULT_RAG_SETTINGS, type RagFileStatus } from '../src/shared/rag-api'
import type { AnalyticsFileStatus } from '../src/shared/analytics-api'
import { fileCapabilities } from '../src/shared/file-capabilities'
import type { SettingsTarget } from '../src/shared/settings-window-api'
import type { TabSummary } from '../src/shared/tabs-api'

vi.mock('../src/renderer/src/WorkspaceChat', () => ({
  WorkspaceChat: (props: {
    scopePaths: string[]
    folder: string | null
    onOpenModels?: () => void
  }) =>
    createElement(
      'div',
      {
        'data-chat-paths': JSON.stringify(props.scopePaths),
        'data-chat-folder': props.folder ?? '',
      },
      createElement('textarea', { 'aria-label': 'Fixture chat draft', defaultValue: '' }),
      createElement('button', { onClick: props.onOpenModels }, 'Manage models'),
    ),
}))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const folder = 'C:\\Workspace'
const file = (name: string): Item => ({
  path: folder + '\\' + name,
  name,
  kind: 'file',
  ext: name.split('.').at(-1)!,
  mtimeMs: 1,
  sizeBytes: 50,
})
const sales = file('sales.xlsx'),
  notes = file('notes.docx'),
  other = file('other.csv')
let host: HTMLDivElement, root: Root
let ragValues: Record<string, RagFileStatus>, dataValues: Record<string, AnalyticsFileStatus>
let indexSelected: ReturnType<typeof vi.fn>,
  prepareSelected: ReturnType<typeof vi.fn>,
  settings: ReturnType<typeof vi.fn>
let ragStatuses: ReturnType<typeof vi.fn>, analyticsStatuses: ReturnType<typeof vi.fn>
let sourceStatuses: ReturnType<typeof vi.fn>
let changed: Set<() => void>
let openSettings: ReturnType<typeof vi.fn>
let requestedSettings: ((target: SettingsTarget) => void) | undefined

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(LAST_LOCATION_KEY, JSON.stringify({ kind: 'folder', path: folder }))
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1400 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 600,
  })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 800,
  })
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  ragValues = {}
  dataValues = {}
  changed = new Set()
  openSettings = vi.fn(async () => {})
  requestedSettings = undefined
  vi.stubGlobal('nawaSettingsWindow', { open: openSettings })
  const onChanged = (callback: () => void) => {
    changed.add(callback)
    return () => {
      changed.delete(callback)
    }
  }
  indexSelected = vi.fn(async () => ({ running: false }))
  prepareSelected = vi.fn(async () => ({ failedFiles: 0, blockedTables: 0 }))
  settings = vi.fn(async () => ({
    settings: { ...DEFAULT_RAG_SETTINGS, enabled: true, model: 'local-embed' },
  }))
  ragStatuses = vi.fn(async (paths: string[]) =>
    paths.map(
      (path) =>
        ragValues[path] ?? {
          path,
          status: 'not-indexed',
          chunks: 0,
          unsupported: !fileCapabilities(path).search,
        },
    ),
  )
  analyticsStatuses = vi.fn(async (paths: string[]) =>
    paths.map(
      (path) =>
        dataValues[path] ?? {
          path,
          state: fileCapabilities(path).analysis ? 'not-imported' : 'unsupported',
          tables: 0,
          rows: 0,
        },
    ),
  )
  sourceStatuses = vi.fn(async (paths: string[]) =>
    paths.map((path) => ({
      path,
      source: {
        kind: 'file',
        availability: 'available',
        verificationBasis: 'metadata',
        checkedAt: 1,
      },
      access: 'attached',
      errors: [],
    })),
  )
  Object.assign(window, {
    aiOffice: {
      workspaceRoots: async () => [{ path: folder, name: 'Workspace', usable: true }],
      onWorkspaceRootsChanged: () => () => {},
      onFolderChanged: () => () => {},
      onOpenSettings: (callback: (target: SettingsTarget) => void) => {
        requestedSettings = callback
        return () => {
          requestedSettings = undefined
        }
      },
      openPath: vi.fn(async () => {}),
      recents: async () => ({ entries: [], total: 0, totalAll: 0 }),
      starred: async () => ({ entries: [], total: 0, totalAll: 0 }),
      starredGroups: async () => [],
      listWorkspaceFolder: async () => ({
        dir: folder,
        folders: [{ path: folder + '\\Subfolder', name: 'Subfolder', mtimeMs: 1 }],
        files: [sales, notes, other],
      }),
    },
    aiOfficeTabs: { activate: vi.fn(async () => {}) },
    nawaRag: {
      settings,
      statuses: ragStatuses,
      indexSelected,
      progress: async () => ({ running: false }),
      onChanged,
    },
    nawaAnalytics: {
      statuses: analyticsStatuses,
      prepareSelected,
      progress: async () => ({ running: false }),
      onChanged,
    },
    nawaSources: {
      statuses: sourceStatuses,
      receipts: vi.fn(async () => []),
      locate: vi.fn(),
      forgetReceipts: vi.fn(),
    },
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

async function render(editorTab?: TabSummary) {
  await act(async () =>
    root.render(
      createElement(LocaleProvider, { initial: 'en' }, createElement(ExplorerHome, { editorTab })),
    ),
  )
}
const row = (item: Item) =>
  [...host.querySelectorAll<HTMLElement>('.ex-tree-row')].find(
    (node) => node.dataset.path === item.path,
  )!
const action = (name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
    (button) => button.children[1]?.textContent === name,
  )!
const rightClick = (item: Item) =>
  act(async () =>
    row(item).dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, clientX: 200, clientY: 150 }),
    ),
  )
const select = (item: Item, additive = false) =>
  act(async () => {
    if (!additive)
      for (const checked of host.querySelectorAll<HTMLInputElement>('.ex-tree-checkbox:checked'))
        checked.click()
    row(item).querySelector<HTMLInputElement>('.ex-tree-checkbox')!.click()
  })
const click = (name: string) => act(async () => action(name).click())

it.each(['chat', 'document'] as const)(
  'opens Settings in its own window without replacing %s or Files selection',
  async (surface) => {
    localStorage.setItem('nawa.shell.panel.v1', 'files')
    await render(
      surface === 'document'
        ? {
            id: 'document-1',
            kind: 'docs',
            title: 'notes.docx',
            filePath: notes.path,
            closable: true,
            active: true,
          }
        : undefined,
    )
    await select(notes)
    const files = host.querySelector('#shell-section-panel')
    const chat = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Fixture chat draft"]',
    )!
    chat.value = 'Keep this unfinished message'
    const paths = host.querySelector('[data-chat-paths]')!.getAttribute('data-chat-paths')
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[data-testid="shell-destination-settings"]')!.click(),
    )
    expect(openSettings).toHaveBeenCalledWith(undefined)
    expect(host.querySelector('#shell-section-panel')).toBe(files)
    expect(host.querySelector('[data-shell-panel]')!.getAttribute('data-shell-panel')).toBe('files')
    expect(row(notes).querySelector<HTMLInputElement>('.ex-tree-checkbox')!.checked).toBe(true)
    expect(host.querySelector('[data-chat-paths]')!.getAttribute('data-chat-paths')).toBe(paths)
    expect(host.querySelector('textarea')).toBe(chat)
    expect(chat.value).toBe('Keep this unfinished message')
    expect(host.querySelector('.ex-editor-active') !== null).toBe(surface === 'document')
    expect(window.aiOfficeTabs.activate).not.toHaveBeenCalled()
    expect(host.querySelector('.set-panel-host, .set-overlay')).toBeNull()
  },
)

it('routes model and editor deep links to Settings without switching the Files panel', async () => {
  localStorage.setItem('nawa.shell.panel.v1', 'files')
  await render()
  await act(async () =>
    [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Manage models')!
      .click(),
  )
  expect(openSettings).toHaveBeenLastCalledWith({ section: 'aiModel' })
  await act(async () => requestedSettings!({ section: 'aiMedia', block: 'rerank' }))
  expect(openSettings).toHaveBeenLastCalledWith({ section: 'aiMedia', block: 'rerank' })
  expect(host.querySelector('[data-shell-panel]')!.getAttribute('data-shell-panel')).toBe('files')
  expect(window.aiOfficeTabs.activate).not.toHaveBeenCalled()
})

it('shows a retryable Settings error without losing the current Files selection', async () => {
  localStorage.setItem('nawa.shell.panel.v1', 'files')
  openSettings.mockRejectedValueOnce(new Error('Window unavailable'))
  await render()
  await select(sales)
  const trigger = host.querySelector<HTMLButtonElement>(
    '[data-testid="shell-destination-settings"]',
  )!
  await act(async () => trigger.click())
  expect(host.querySelector('[role="alert"]')!.textContent).toContain(
    'Choose Settings again to retry',
  )
  expect(row(sales).querySelector<HTMLInputElement>('.ex-tree-checkbox')!.checked).toBe(true)
  await act(async () => trigger.click())
  expect(openSettings).toHaveBeenCalledTimes(2)
  expect(host.querySelector('[role="alert"]')).toBeNull()
  expect(host.querySelector('[data-shell-panel]')!.getAttribute('data-shell-panel')).toBe('files')
})

it('validates source-management handoffs and opens the selected sources from More actions', async () => {
  await render()
  await act(async () =>
    window.dispatchEvent(
      new CustomEvent('nawa:manage-sources', {
        detail: { paths: ['relative.csv'] },
      }),
    ),
  )
  expect(document.querySelector('dialog[open]')).toBeNull()
  expect(sourceStatuses).not.toHaveBeenCalled()
  await act(async () =>
    window.dispatchEvent(
      new CustomEvent('nawa:manage-sources', {
        detail: { paths: [sales.path, sales.path.toLowerCase().replace(/\\/g, '/')] },
      }),
    ),
  )
  const panel = document.querySelector<HTMLDialogElement>('dialog[open]')!
  expect(panel.textContent).toContain('RAG & Analytics · Sources')
  expect(sourceStatuses).toHaveBeenLastCalledWith([sales.path], false)
  await act(async () =>
    panel.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true })),
  )
  await select(notes)
  await act(async () => host.querySelector<HTMLButtonElement>('.ex-file-options')!.click())
  await click('RAG & Analytics · Sources')
  expect(document.querySelector('dialog[open]')?.textContent).toContain('notes.docx')
  expect(sourceStatuses).toHaveBeenLastCalledWith([notes.path], false)
  expect(indexSelected).not.toHaveBeenCalled()
  expect(prepareSelected).not.toHaveBeenCalled()
})

it('indexes the right-clicked file rather than a previously selected file', async () => {
  await render()
  await select(other)
  await rightClick(sales)
  expect(action('Chat with this file')).toBeDefined()
  await click('Index for file chat')
  expect(indexSelected).toHaveBeenCalledExactlyOnceWith(folder, [sales.path], true)
  expect(prepareSelected).toHaveBeenCalledExactlyOnceWith(folder, [sales.path])
  expect(window.aiOfficeTabs.activate).not.toHaveBeenCalled()
  expect(host.querySelector('[data-chat-paths]')?.getAttribute('data-chat-paths')).toBe(
    JSON.stringify([other.path]),
  )
})

it('preserves a multi-selection and prepares only its supported tables', async () => {
  await render()
  await select(sales)
  await select(notes, true)
  await rightClick(sales)
  expect(action('Chat with selected files')).toBeDefined()
  await click('Index for file chat')
  expect(indexSelected).toHaveBeenCalledExactlyOnceWith(folder, [sales.path, notes.path], true)
  expect(prepareSelected).toHaveBeenCalledExactlyOnceWith(folder, [sales.path])
})

it('indexes a checked file in another registered root with its own scope and blocks mixed-root batches', async () => {
  const archive = 'D:\\Archive'
  const archived = { ...sales, path: archive + '\\archived.xlsx', name: 'archived.xlsx' }
  const originalList = window.aiOffice.listWorkspaceFolder
  Object.assign(window.aiOffice, {
    workspaceRoots: async () => [
      { path: folder, name: 'Workspace', usable: true },
      { path: archive, name: 'Archive', usable: true },
    ],
    listWorkspaceFolder: async (path: string) =>
      path === archive ? { dir: archive, folders: [], files: [archived] } : originalList(path),
  })
  await render()
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-testid="shell-destination-files"]')!.click(),
  )
  await select(archived)
  const index = host.querySelector<HTMLButtonElement>(
    '.nawa-files-header-actions .nawa-index-selected',
  )!
  expect(index.disabled).toBe(false)
  expect(JSON.parse(localStorage.getItem(LAST_LOCATION_KEY)!)).toEqual({
    kind: 'folder',
    path: folder,
  })
  await act(async () => index.click())
  expect(indexSelected).toHaveBeenCalledExactlyOnceWith(archive, [archived.path], true)
  expect(prepareSelected).toHaveBeenCalledExactlyOnceWith(archive, [archived.path])
  await select(sales, true)
  expect(index.disabled).toBe(true)
  expect(indexSelected).toHaveBeenCalledTimes(1)
})

it('offers refresh for changed or previously indexed sources and preserves menu keyboard focus', async () => {
  await render()
  let finish!: (values: RagFileStatus[]) => void
  ragStatuses.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  await rightClick(sales)
  const before = action('Index for file chat')
  await act(async () => before.focus())
  await act(async () => finish([{ path: sales.path, status: 'stale', chunks: 12 }]))
  const refresh = action('Reindex / refresh for file chat')
  expect(document.activeElement).toBe(refresh)
  expect(refresh.title).toContain('reuses unchanged data')
  await click('Reindex / refresh for file chat')
  expect(indexSelected).toHaveBeenCalledExactlyOnceWith(folder, [sales.path], true)
})

it('prepares tables even when embedding setup is unavailable', async () => {
  settings.mockResolvedValue({ settings: { ...DEFAULT_RAG_SETTINGS, enabled: false } })
  await render()
  await rightClick(sales)
  await click('Prepare tables for analysis')
  expect(prepareSelected).toHaveBeenCalledExactlyOnceWith(folder, [sales.path])
  expect(indexSelected).not.toHaveBeenCalled()
  expect(settings).not.toHaveBeenCalled()
  expect(document.querySelector('dialog[open]')).toBeNull()
})

it('shows verified status, population counts, warnings and review reasons in a file details dialog', async () => {
  ragValues[sales.path] = {
    path: sales.path,
    status: 'embedded',
    chunks: 12,
    warnings: ['Some text needs OCR.'],
  }
  dataValues[sales.path] = { path: sales.path, state: 'ready', tables: 1, rows: 500 }
  await render()
  await rightClick(sales)
  await click('Indexing & analysis details')
  const details = document.querySelector('dialog[open]')!
  expect(details.textContent).toContain('sales.xlsx')
  expect(details.textContent).toContain('Indexed for search')
  expect(details.textContent).toContain('12 passages')
  expect(details.textContent).toContain('Some text needs OCR.')
  expect(details.textContent).toContain('1 tables · 500 included rows')
  expect(details.textContent).not.toContain(other.path)
  dataValues[sales.path] = {
    path: sales.path,
    state: 'needs-review',
    tables: 1,
    rows: 500,
    message: 'Confirm the currency unit.',
  }
  await act(async () => {
    changed.forEach((callback) => callback())
    await new Promise((resolve) => setTimeout(resolve, 250))
  })
  expect(details.textContent).toContain('Needs a decision')
  expect(details.textContent).toContain('Confirm the currency unit.')
})

it('shows failures without blocking chat or file commands', async () => {
  await render()
  ragStatuses.mockRejectedValue(new Error('Search database unavailable.'))
  await rightClick(sales)
  expect(action('Chat with this file').disabled).toBe(false)
  expect(action('Rename').disabled).toBe(false)
  await click('Indexing & analysis details')
  expect(document.querySelector('dialog[open]')?.textContent).toContain(
    'Search database unavailable.',
  )
})

it('keeps folder menus nonrecursive and does not offer table or indexing actions for them', async () => {
  await render()
  const subfolder = { ...file('Subfolder'), kind: 'folder' as const }
  await rightClick(subfolder)
  expect(action('Ask about selection')).toBeDefined()
  expect(action('Index for file chat')).toBeUndefined()
  expect(action('Prepare tables for analysis')).toBeUndefined()
  expect(indexSelected).not.toHaveBeenCalled()
  expect(prepareSelected).not.toHaveBeenCalled()
})

it('opens documents without changing checked sources and offers an explicit clear action', async () => {
  await render()
  await select(sales)
  await act(async () => row(notes).click())
  expect(window.aiOffice.openPath).toHaveBeenCalledExactlyOnceWith(notes.path)
  expect(host.querySelector('[data-chat-paths]')?.getAttribute('data-chat-paths')).toBe(
    JSON.stringify([sales.path]),
  )
  expect(row(notes).querySelector<HTMLInputElement>('input')!.checked).toBe(false)
  const selection = host.querySelector('.ex-selection-bar')!
  expect(selection.textContent).toContain('1 selected')
  expect(selection.querySelector('button')).toBeNull()
  await act(async () => host.querySelector<HTMLButtonElement>('.ex-file-options')!.click())
  expect(action('Chat with this file')).toBeDefined()
  expect(action('Refresh')).toBeDefined()
  await click('Clear selection')
  expect(host.querySelector('.ex-selection-bar')?.textContent).toContain('0 selected')
  expect(host.querySelector('[data-chat-paths]')?.getAttribute('data-chat-paths')).toBe('[]')
})

it('opens the right-clicked document while retaining the previously checked chat source', async () => {
  await render()
  await select(sales)
  await rightClick(notes)
  expect(host.querySelector('[data-chat-paths]')?.getAttribute('data-chat-paths')).toBe(
    JSON.stringify([sales.path]),
  )
  await click('Open')
  expect(window.aiOffice.openPath).toHaveBeenCalledExactlyOnceWith(notes.path)
  expect(row(sales).querySelector<HTMLInputElement>('input')!.checked).toBe(true)
  expect(row(notes).querySelector<HTMLInputElement>('input')!.checked).toBe(false)
  expect(host.querySelector('[data-chat-paths]')?.getAttribute('data-chat-paths')).toBe(
    JSON.stringify([sales.path]),
  )
  expect(host.querySelector('.ex-selection-bar')?.textContent).toContain('1 selected')
})

it('changes sources when Chat with this file is explicitly chosen from a context menu', async () => {
  await render()
  await select(sales)
  await rightClick(notes)
  expect(row(sales).querySelector<HTMLInputElement>('input')!.checked).toBe(true)
  expect(row(notes).querySelector<HTMLInputElement>('input')!.checked).toBe(false)
  await click('Chat with this file')
  expect(window.aiOfficeTabs.activate).toHaveBeenCalledWith('home')
  expect(host.querySelector('[data-chat-paths]')?.getAttribute('data-chat-paths')).toBe(
    JSON.stringify([notes.path]),
  )
  expect(window.aiOffice.openPath).not.toHaveBeenCalled()
})

it('preserves checked sources and the working folder when browsing Recent and opening another file', async () => {
  Object.assign(window.aiOffice, {
    recents: async () => ({ entries: [other], total: 1, totalAll: 1 }),
  })
  await render()
  await select(notes)
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-testid="shell-files-recent"]')!.click(),
  )
  const chat = host.querySelector('[data-chat-paths]')!
  expect(chat.getAttribute('data-chat-folder')).toBe(folder)
  expect(chat.getAttribute('data-chat-paths')).toBe(JSON.stringify([notes.path]))
  expect(host.querySelector('.ex-selection-bar')?.textContent).toContain('1 selected')
  await act(async () => host.querySelector<HTMLElement>('.ex-file-row')!.click())
  expect(window.aiOffice.openPath).toHaveBeenCalledExactlyOnceWith(other.path)
  expect(chat.getAttribute('data-chat-paths')).toBe(JSON.stringify([notes.path]))
  expect(localStorage.getItem('nawa.shell.chat-folder.v1')).toBe(folder)
})

async function selectWhileLoading() {
  let finish!: () => void
  const ready = new Promise<void>((resolve) => {
    finish = resolve
  })
  const original = window.aiOffice.listWorkspaceFolder
  Object.assign(window.aiOffice, {
    listWorkspaceFolder: async (path: string) => {
      if (path === folder) return original(path)
      await ready
      return { dir: path, folders: [], files: [] }
    },
  })
  await render()
  const check = host.querySelector<HTMLInputElement>(
    '.ex-tree-row[aria-level="1"] .ex-tree-checkbox',
  )!
  await act(async () => check.click())
  expect(check.getAttribute('aria-busy')).toBe('true')
  expect(check.indeterminate).toBe(true)
  return { check, finish }
}

it('respects later file choices while a recursive folder selection is loading', async () => {
  const { check, finish } = await selectWhileLoading()
  await select(notes, true)
  await select(notes, true)
  await act(async () => finish())
  expect(check.hasAttribute('aria-busy')).toBe(false)
  expect(check.indeterminate).toBe(true)
  for (const item of [sales, other, notes]) {
    expect(row(item).querySelector<HTMLInputElement>('.ex-tree-checkbox')!.checked).toBe(
      item !== notes,
    )
  }
  expect(host.querySelector('.ex-selection-bar')?.textContent).toBe('2 selected')
})

it('lets Clear selection cancel even a pending folder with no checked files yet', async () => {
  const { check, finish } = await selectWhileLoading()
  await act(async () => host.querySelector<HTMLButtonElement>('.ex-file-options')!.click())
  await click('Clear selection')
  await act(async () => finish())
  expect(check.indeterminate).toBe(false)
  expect(check.hasAttribute('aria-busy')).toBe(false)
  expect(host.querySelectorAll('.ex-tree-checkbox:checked')).toHaveLength(0)
})

it('restores keyboard focus through Selection actions and back to Files More', async () => {
  await render()
  await select(sales)
  const more = host.querySelector<HTMLButtonElement>('.ex-file-options')!
  const press = (key: string) =>
    act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      )
    })
  await act(async () => more.click())
  expect(document.activeElement).toBe(host.querySelector('.ex-menu button:not(:disabled)'))
  await press('ArrowDown')
  expect(document.activeElement).toBe(action('Selection actions'))
  await press('ArrowRight')
  expect(document.activeElement).toBe(host.querySelectorAll('.ex-menu button:not(:disabled)')[1])
  await press('Escape')
  expect(document.activeElement).toBe(action('Selection actions'))
  await press('Escape')
  expect(document.activeElement).toBe(more)
  expect(row(sales).querySelector<HTMLInputElement>('.ex-tree-checkbox')!.checked).toBe(true)
})

it('keeps global settings and duplicate sorting choices out of Files More', async () => {
  await render()
  await act(async () => host.querySelector<HTMLButtonElement>('.ex-file-options')!.click())
  expect(action('Open file')).toBeDefined()
  expect(action('Create folder')).toBeDefined()
  expect(action('Refresh')).toBeDefined()
  expect(action('Knowledge')).toBeUndefined()
  expect(action('Models')).toBeUndefined()
  expect(document.querySelector('.ex-menu')?.textContent).not.toContain('Sort:')
  const trigger = host.querySelector<HTMLButtonElement>('.ex-file-options')!
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    trigger.click()
  })
  expect(document.querySelector('.ex-menu')).toBeNull()
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
})

it.each(['recent', 'starred'] as const)(
  'removes revoked workspace selections while preserving external %s sources',
  async (collection) => {
    const external = { ...notes, path: 'C:\\External\\notes.docx' }
    let currentRoots = [{ path: folder, name: 'Workspace', usable: true }]
    let rootsChanged = () => {}
    Object.assign(window.aiOffice, {
      workspaceRoots: async () => currentRoots,
      onWorkspaceRootsChanged: (callback: () => void) => {
        rootsChanged = callback
        return () => {}
      },
      [collection === 'recent' ? 'recents' : 'starred']: async () => ({
        entries: [sales, external],
        total: 2,
        totalAll: 2,
      }),
    })
    await render()
    await act(async () =>
      host.querySelector<HTMLButtonElement>(`[data-testid="shell-files-${collection}"]`)!.click(),
    )
    await act(async () => {
      for (const checkbox of host.querySelectorAll<HTMLInputElement>(
        '.ex-file-row input[type="checkbox"]',
      ))
        checkbox.click()
    })
    const chat = host.querySelector('[data-chat-paths]')!
    expect(JSON.parse(chat.getAttribute('data-chat-paths')!)).toEqual([external.path, sales.path])
    currentRoots = []
    await act(async () => rootsChanged())
    expect(JSON.parse(chat.getAttribute('data-chat-paths')!)).toEqual([external.path])
    expect(chat.getAttribute('data-chat-folder')).toBe('')
    expect(host.querySelector('.ex-selection-bar')?.textContent).toContain('1 selected')
    const sourceRows = [...host.querySelectorAll<HTMLElement>('.ex-file-row')]
    expect(
      sourceRows
        .find((row) => row.dataset.path === sales.path)
        ?.querySelector<HTMLInputElement>('input')?.checked,
    ).toBe(false)
    expect(
      sourceRows
        .find((row) => row.dataset.path === external.path)
        ?.querySelector<HTMLInputElement>('input')?.checked,
    ).toBe(true)
  },
)
