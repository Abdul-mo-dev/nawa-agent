// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FolderListing, FolderRoot } from '../src/shared/home-api'
import { DirectoryTree } from '../src/renderer/src/explorer/Tree'
import { EXPANDED_KEY } from '../src/renderer/src/explorer/model'
import { useDirectories } from '../src/renderer/src/explorer/useDirectories'

vi.mock('../src/renderer/src/WorkspaceChat', () => ({ WorkspaceChat: () => null }))
vi.mock('../src/renderer/src/explorer/WorkspaceControlPanel', () => ({
  WorkspaceControlPanel: () => null,
}))
vi.mock('../src/renderer/src/explorer/Settings', () => ({ ExplorerSettings: () => null }))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const folder: FolderRoot = { path: 'C:\\Workspace', name: 'Workspace', usable: true }
const child = `${folder.path}\\Reports`,
  grandchild = `${child}\\Monthly`
const listing = (path: string, children: string[] = []): FolderListing => ({
  dir: path,
  folders: children.map((path) => ({
    path,
    name: path.split('\\').at(-1)!,
    mtimeMs: 0,
    hasSubfolders: true,
  })),
  files: [],
})
let root: Root, host: HTMLDivElement, directories: ReturnType<typeof useDirectories>
let list: ReturnType<typeof vi.fn<(path: string) => Promise<FolderListing>>>
const navigate = vi.fn()
const openFile = vi.fn()
const scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
function Harness({
  current = folder,
  selectedPath,
  revision = 0,
  allRoots,
  documents = false,
  controls,
}: {
  current?: FolderRoot
  selectedPath?: string
  revision?: number
  allRoots?: FolderRoot[]
  documents?: boolean
  controls?: Partial<Omit<ComponentProps<typeof DirectoryTree>, 'root' | 'roots'>>
}) {
  directories = useDirectories()
  return createElement(DirectoryTree, {
    ...(allRoots ? { roots: allRoots } : { root: current }),
    ...(documents ? { onOpenFile: openFile } : {}),
    selectedPath,
    revision,
    get: directories.get,
    load: directories.load,
    navigate,
    onContext: vi.fn(),
    ...controls,
  })
}
beforeEach(() => {
  localStorage.clear()
  navigate.mockClear()
  openFile.mockClear()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    value: vi.fn(),
    configurable: true,
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  list = vi.fn(async (path) => listing(path))
  Object.assign(window, { aiOffice: { listWorkspaceFolder: list } })
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  if (scrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoView)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
})
const render = async (props: Parameters<typeof Harness>[0] = {}) => {
  await act(async () => root.render(createElement(Harness, props)))
}

it('restores expansions through current parent listings without requesting deleted, hidden or detached folders', async () => {
  const deleted = `${folder.path}\\Nawa table exports deleted`
  localStorage.setItem(
    EXPANDED_KEY,
    JSON.stringify([
      folder.path,
      child,
      grandchild,
      deleted,
      `${folder.path}\\.staging`,
      'C:\\Detached',
    ]),
  )
  list.mockImplementation(async (path) => {
    if (path === folder.path) return listing(path, [child])
    if (path === child) return listing(path, [grandchild])
    if (path === grandchild) return listing(path)
    throw new Error('This folder is not in the workspace.')
  })
  await render()
  expect(list.mock.calls.map(([path]) => path)).toEqual([folder.path, child, grandchild])
  expect(host.textContent).not.toContain('This folder is not in the workspace.')
})

it('loads saved descendants only after their parent is expanded', async () => {
  localStorage.setItem(EXPANDED_KEY, JSON.stringify([grandchild]))
  list.mockImplementation(async (path) =>
    listing(path, path === folder.path ? [child] : path === child ? [grandchild] : []),
  )
  await render()
  expect(list.mock.calls.map(([path]) => path)).toEqual([folder.path])
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="Expand folder · Reports"]')!.click(),
  )
  expect(list.mock.calls.map(([path]) => path)).toEqual([folder.path, child, grandchild])
})

it('keeps an unavailable root visible without attempting workspace reads', async () => {
  await render({ current: { ...folder, usable: false } })
  expect(list).not.toHaveBeenCalled()
  expect(host.textContent).toContain('unavailable')
})

it('caches a failed read until an explicit retry or invalidation', async () => {
  list.mockRejectedValue(new Error('Folder access failed.'))
  await render()
  expect(directories.get(folder.path)?.error).toBe('Folder access failed.')
  await render({ selectedPath: `${folder.path}\\report.csv` })
  await act(async () => {
    await directories.load(folder.path)
  })
  expect(list).toHaveBeenCalledTimes(1)
  await act(async () =>
    [...host.querySelectorAll('button')]
      .find((button) => button.textContent === 'Try again')!
      .click(),
  )
  expect(list).toHaveBeenCalledTimes(2)
  list.mockResolvedValue(listing(folder.path))
  await act(async () => directories.invalidate())
  expect(list).toHaveBeenCalledTimes(3)
  expect(directories.get(folder.path)?.error).toBeUndefined()
})

it('does not let a request from before refresh replace a newer folder listing', async () => {
  let finishOld!: (result: FolderListing) => void
  list.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishOld = resolve
      }),
  )
  await render()
  list.mockResolvedValue(listing(folder.path, [child]))
  await act(async () => directories.invalidate())
  await act(async () => finishOld(listing(folder.path)))
  expect(directories.get(folder.path)?.listing?.folders.map((item) => item.path)).toEqual([child])
})

it('shows a restored disconnected folder as unavailable without a loading spinner or rejected listing requests', async () => {
  const { ExplorerHome } = await import('../src/renderer/src/explorer/ExplorerHome')
  const { LAST_LOCATION_KEY } = await import('../src/renderer/src/explorer/model')
  const { LocaleProvider } = await import('../src/renderer/src/locale')
  localStorage.setItem(LAST_LOCATION_KEY, JSON.stringify({ kind: 'folder', path: folder.path }))
  Object.assign(window.aiOffice, {
    workspaceRoots: vi.fn(async () => [{ ...folder, usable: false }]),
    onWorkspaceRootsChanged: () => () => {},
    onFolderChanged: () => () => {},
    recents: async () => ({ entries: [], total: 0, totalAll: 0 }),
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  try {
    await act(async () =>
      root.render(
        createElement(LocaleProvider, { initial: 'en' }, createElement(ExplorerHome, {})),
      ),
    )
    expect(list).not.toHaveBeenCalled()
    expect(host.querySelector('.ex-tree-message[role="status"]')?.textContent).toContain(
      'unavailable',
    )
    expect(host.querySelector('.ex-file-list')).toBeNull()
    expect(host.querySelector('.ex-spinner')).toBeNull()
    expect(host.textContent).not.toContain('This folder is not in the workspace.')
  } finally {
    vi.unstubAllGlobals()
  }
})

it('opens readable roots even when they cannot be written', async () => {
  await render({ current: { ...folder, readable: true, usable: false, removable: true } })
  expect(list).toHaveBeenCalledWith(folder.path)
  expect(host.textContent).not.toContain('This folder is unavailable')
})

it('exposes folders alone in sidebar navigation while keeping files in the directory listing', async () => {
  const report = {
    path: `${folder.path}\\report.txt`,
    name: 'report.txt',
    ext: 'txt',
    mtimeMs: 0,
    sizeBytes: 32,
  }
  list.mockImplementation(async (path) => ({
    ...listing(path, path === folder.path ? [child] : []),
    files: [report],
  }))
  await render()
  const rows = [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')]
  expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['Workspace', 'Reports'])
  expect(host.textContent).not.toContain('report.txt')
  expect(directories.get(folder.path)?.listing?.files).toEqual([report])

  const reports = rows.find((row) => row.dataset.path === child)!
  await act(async () => reports.click())
  expect(navigate).toHaveBeenLastCalledWith(child)
  await act(async () =>
    reports.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
  )
  expect(navigate).toHaveBeenCalledTimes(2)
  expect(navigate).toHaveBeenLastCalledWith(child)
})

it('removes the chevron when the refreshed listing has no children and keeps keyboard navigation on the leaf', async () => {
  const sibling = `${folder.path}\\Summary`
  list.mockImplementation(async (path) =>
    listing(path, path === folder.path ? [child, sibling] : []),
  )
  await render()
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="Expand folder · Reports"]')!.click(),
  )
  expect(navigate).not.toHaveBeenCalled()
  const reports = host.querySelector<HTMLElement>('[role="treeitem"][aria-label="Reports"]')!
  expect(reports.hasAttribute('aria-expanded')).toBe(false)
  expect(reports.querySelector('.ex-tree-toggle')).toBeNull()
  expect(host.textContent).not.toContain('No subfolders')
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    callback(0)
    return 0
  })
  try {
    for (const [direction, key] of [
      ['ltr', 'ArrowRight'],
      ['rtl', 'ArrowLeft'],
    ] as const) {
      reports.style.direction = direction
      await act(async () => reports.focus())
      await act(async () =>
        reports.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })),
      )
      expect(document.activeElement).toBe(reports)
      expect(navigate).not.toHaveBeenCalled()
    }
  } finally {
    frame.mockRestore()
  }
})

it('does not render a chevron or placeholder for known leaf folders', async () => {
  list.mockImplementation(async (path) => {
    const result = listing(path, path === folder.path ? [child] : [])
    result.folders.forEach((entry) => {
      entry.hasSubfolders = false
    })
    return result
  })
  await render({ selectedPath: child })
  const reports = host.querySelector<HTMLElement>('[role="treeitem"][aria-label="Reports"]')!
  expect(reports.querySelector('button')).toBeNull()
  expect(reports.hasAttribute('aria-expanded')).toBe(false)
  expect(host.textContent).not.toContain('No subfolders')
  await act(async () => reports.click())
  expect(navigate).toHaveBeenCalledWith(child)
})

it('shows every registered root and nested document in one keyboard tree with independent expansion', async () => {
  const other: FolderRoot = { path: 'D:\\Documents', name: 'Documents', usable: true }
  const report = {
    path: `${folder.path}\\report.txt`,
    name: 'report.txt',
    ext: 'txt',
    mtimeMs: 0,
    sizeBytes: 32,
  }
  const budget = { ...report, path: `${child}\\budget.xlsx`, name: 'budget.xlsx', ext: 'xlsx' }
  const plan = { ...report, path: `${other.path}\\plan.md`, name: 'plan.md', ext: 'md' }
  list.mockImplementation(async (path) => {
    const result = listing(path, path === folder.path ? [child] : [])
    result.folders.forEach((entry) => {
      entry.hasSubfolders = false
    })
    result.files = path === folder.path ? [report] : path === child ? [budget] : [plan]
    return result
  })
  await render({ allRoots: [folder, other], documents: true })
  expect(host.querySelectorAll('[role="tree"]')).toHaveLength(1)
  expect(
    [...host.querySelectorAll('[role="treeitem"]')].map((row) => row.getAttribute('aria-label')),
  ).toEqual(['Workspace', 'Reports', 'report.txt', 'Documents', 'plan.md'])
  expect(list.mock.calls.map(([path]) => path)).toEqual([folder.path, other.path])
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    callback(0)
    return 0
  })
  try {
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="Expand folder · Reports"]')!.click(),
    )
    expect(host.querySelector('[role="treeitem"][aria-label="budget.xlsx"]')).not.toBeNull()
    const budgetRow = host.querySelector<HTMLElement>(
      '[role="treeitem"][aria-label="budget.xlsx"]',
    )!
    expect(budgetRow.getAttribute('aria-level')).toBe('3')
    expect(budgetRow.hasAttribute('aria-expanded')).toBe(false)
    await act(async () => budgetRow.click())
    expect(openFile).toHaveBeenLastCalledWith(budget.path)
    await act(async () =>
      budgetRow.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })),
    )
    expect(openFile).toHaveBeenCalledTimes(1)
    expect(navigate).not.toHaveBeenCalled()
    const reportRow = host.querySelector<HTMLElement>('[role="treeitem"][aria-label="report.txt"]')!
    await act(async () => reportRow.focus())
    await act(async () =>
      reportRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })),
    )
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Documents')
    await act(async () =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
      ),
    )
    expect(document.activeElement?.getAttribute('aria-label')).toBe('plan.md')
    await act(async () =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      ),
    )
    expect(openFile).toHaveBeenLastCalledWith(plan.path)
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="Collapse folder · Workspace"]')!.click(),
    )
    expect(host.querySelector('[role="treeitem"][aria-label="report.txt"]')).toBeNull()
    expect(host.querySelector('[role="treeitem"][aria-label="plan.md"]')).not.toBeNull()
  } finally {
    frame.mockRestore()
  }
})

it('bounds large folder rows, reveals more on request, and keeps a restored selection reachable', async () => {
  const files = Array.from({ length: 10_000 }, (_, index) => ({
    path: `${folder.path}\\document-${String(index).padStart(5, '0')}.txt`,
    name: `document-${String(index).padStart(5, '0')}.txt`,
    ext: 'txt',
    mtimeMs: 0,
    sizeBytes: 1,
    starred: false,
  }))
  list.mockImplementation(async (path) => ({ ...listing(path), files }))
  await render({ documents: true, selectedPath: files.at(-1)!.path })
  expect(host.querySelectorAll('[role="treeitem"][data-kind="file"]')).toHaveLength(51)
  expect(host.querySelector('[aria-label="document-09999.txt"]')).not.toBeNull()
  const more = host.querySelector<HTMLButtonElement>('[aria-label="Load more · Workspace"]')!
  expect(more.textContent).toContain('9949')
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    callback(0)
    return 0
  })
  try {
    await act(async () => more.click())
    expect(host.querySelectorAll('[role="treeitem"][data-kind="file"]')).toHaveLength(101)
    expect(more.textContent).toContain('9899')
    expect(host.querySelector('[aria-label="document-00099.txt"]')).not.toBeNull()
    expect(host.querySelector('[aria-label="document-09999.txt"]')).not.toBeNull()
    expect(list).toHaveBeenCalledTimes(1)
  } finally {
    frame.mockRestore()
  }
})

it('keeps selection, file status and root removal in the same filtered document tree', async () => {
  const file = (name: string, parent = folder.path) => ({
    path: `${parent}\\${name}`,
    name,
    ext: 'xlsx',
    mtimeMs: 1,
    sizeBytes: 4,
    starred: false,
  })
  const budget = file('budget.xlsx'),
    notes = file('notes.xlsx'),
    nested = file('budget-nested.xlsx', child)
  list.mockImplementation(async (path) => ({
    ...listing(path, path === folder.path ? [child] : []),
    files: path === folder.path ? [budget, notes] : [nested],
  }))
  const statuses = vi.fn(async (paths: string[]) =>
    paths.map((path) => ({ path, status: 'embedded', chunks: 1 })),
  )
  Object.assign(window, {
    nawaRag: { statuses, progress: async () => ({ running: false }), onChanged: () => () => {} },
    nawaAnalytics: {
      statuses: async () => [],
      progress: async () => ({ running: false }),
      onChanged: () => () => {},
    },
  })
  const select = vi.fn(),
    remove = vi.fn(),
    rename = vi.fn(),
    deleted = vi.fn()
  const controls = {
    selected: new Set<string>(),
    onSelect: select,
    onRemoveRoot: remove,
    onRename: rename,
    onDelete: deleted,
  }
  await render({ documents: true, controls })
  const row = (name: string) =>
    host.querySelector<HTMLElement>(`[role="treeitem"][aria-label="${name}"]`)!
  expect(host.querySelectorAll('[data-testid="shell-root-remove"]')).toHaveLength(1)
  expect(row('Reports').querySelector('[data-testid="shell-root-remove"]')).toBeNull()
  expect(row('budget.xlsx').querySelector('[data-icon="library"]')).not.toBeNull()
  await act(async () =>
    row('budget.xlsx').querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(),
  )
  expect(select).toHaveBeenLastCalledWith(expect.objectContaining({ path: budget.path }), {
    toggle: true,
  })
  expect(openFile).not.toHaveBeenCalled()
  expect(navigate).not.toHaveBeenCalled()
  await render({ documents: true, controls: { ...controls, selected: new Set([budget.path]) } })
  expect(row('budget.xlsx').getAttribute('aria-selected')).toBe('true')
  await act(async () =>
    row('budget.xlsx').dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true })),
  )
  expect(rename).toHaveBeenCalledWith(expect.objectContaining({ path: budget.path }))
  await act(async () =>
    row('budget.xlsx').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }),
    ),
  )
  expect(deleted).toHaveBeenCalledWith(expect.objectContaining({ path: budget.path }))
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-testid="shell-root-remove"]')!.click(),
  )
  expect(remove).toHaveBeenCalledExactlyOnceWith(folder)
  expect(navigate).not.toHaveBeenCalled()
  await render({ documents: true, controls: { ...controls, filter: 'budget' } })
  expect(row('notes.xlsx')).toBeNull()
  expect(row('Reports')).not.toBeNull()
  await act(async () => row('Reports').querySelector<HTMLButtonElement>('.ex-tree-toggle')!.click())
  expect(row('budget-nested.xlsx')).not.toBeNull()
  statuses.mockClear()
  await render({ documents: true, controls: { ...controls, active: false } })
  expect(statuses).not.toHaveBeenCalled()
})
