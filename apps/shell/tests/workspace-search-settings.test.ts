/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WorkspaceSearch } from '../src/renderer/src/explorer/WorkspaceSearch'
import type { FileSearchPage, FileSearchRerank } from '../src/shared/home-api'

const page: FileSearchPage = {
  hits: ['first.docx', 'second.docx'].map((name) => ({
    path: '/work/' + name,
    name,
    ext: 'docx',
    mtimeMs: 1,
    sizeBytes: 20,
    starred: false,
    snippet: null,
    needles: ['tax'],
  })),
  total: 2,
  index: { indexed: 2, pending: 0, scanning: false },
}
const reordered: FileSearchRerank = {
  order: ['/work/second.docx', '/work/first.docx'],
  scores: {},
}
let box: HTMLDivElement, root: Root
let settingsChanged: (() => void) | undefined
let rerank: ReturnType<typeof vi.fn>
let unsubscribe: ReturnType<typeof vi.fn>
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  rerank = vi.fn(async (): Promise<FileSearchRerank | null> => reordered)
  unsubscribe = vi.fn(() => {
    settingsChanged = undefined
  })
  vi.stubGlobal('aiOffice', {
    searchFiles: vi.fn(async () => page),
    rerankSearch: rerank,
    onFileSearchSettingsChanged: (listener: () => void) => {
      settingsChanged = listener
      return unsubscribe
    },
  })
  box = document.createElement('div')
  document.body.append(box)
  root = createRoot(box)
})
afterEach(async () => {
  await act(async () => root.unmount())
  box.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
async function render() {
  await act(async () =>
    root.render(
      createElement(WorkspaceSearch, {
        active: true,
        initialQuery: 'tax',
        backLabel: 'Files',
        onClose() {},
        onOpenFile() {},
        onOpenSettings() {},
        onSelectForChat() {},
        canSelectForChat: () => false,
      }),
    ),
  )
  await act(async () => vi.advanceTimersByTimeAsync(150))
  await act(async () => vi.advanceTimersByTimeAsync(600))
}
const names = () => [...box.querySelectorAll('.search-name')].map((node) => node.textContent)

it('immediately clears the previous ranking when Settings changes in another window', async () => {
  await render()
  expect(names()).toEqual(['second.docx', 'first.docx'])
  expect(box.querySelector('.search-rerank-badge')).not.toBeNull()
  rerank.mockResolvedValue(null)
  await act(async () => settingsChanged!())
  expect(names()).toEqual(['first.docx', 'second.docx'])
  expect(box.querySelector('.search-rerank-badge')).toBeNull()
  await act(async () => vi.advanceTimersByTimeAsync(600))
  expect(rerank).toHaveBeenCalledTimes(2)
  expect(names()).toEqual(['first.docx', 'second.docx'])
  await act(async () => root.unmount())
  expect(unsubscribe).toHaveBeenCalledOnce()
  root = createRoot(box)
})

it('does not reapply an old request that finishes after the settings-change notification', async () => {
  let finishOld: ((result: FileSearchRerank) => void) | undefined
  rerank.mockImplementationOnce(
    () =>
      new Promise<FileSearchRerank>((resolve) => {
        finishOld = resolve
      }),
  )
  await render()
  expect(rerank).toHaveBeenCalledOnce()
  rerank.mockResolvedValue(null)
  await act(async () => settingsChanged!())
  await act(async () => vi.advanceTimersByTimeAsync(600))
  expect(rerank).toHaveBeenCalledTimes(2)
  await act(async () => finishOld!(reordered))
  expect(names()).toEqual(['first.docx', 'second.docx'])
  expect(box.querySelector('.search-rerank-badge')).toBeNull()
})
