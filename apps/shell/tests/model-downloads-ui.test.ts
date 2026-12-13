/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ModelDownloads } from '../src/renderer/src/local-models/ModelDownloads'
import { localModelStrings } from '../src/renderer/src/i18n/strings-local-models'

let host: HTMLDivElement, root: Root
const searchModels = vi.fn(async (query: string) =>
  query === 'nemotron' ? ['owner/model-a', 'owner/model-b'] : [],
)
const modelFiles = vi.fn(async (repository: string) => [
  {
    repository,
    revision: 'r1',
    name: repository.endsWith('model-b') ? 'c.gguf' : 'a.gguf',
    bytes: 1024,
    sha256: 'x',
  },
])

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  searchModels.mockClear()
  modelFiles.mockClear()
  window.nawaLocalModels = {
    searchModels,
    modelFiles,
  } as unknown as Window['nawaLocalModels']
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function renderDownloads() {
  await act(async () =>
    root.render(
      createElement(ModelDownloads, {
        snapshot: null,
        copy: localModelStrings.en,
        busy: false,
        downloading: false,
        perform: async (work: () => Promise<void>) => {
          await work()
        },
        download: vi.fn(),
        assign: vi.fn(),
        remove: vi.fn(),
      }),
    ),
  )
}

function selectByLabel(label: string) {
  return host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!
}

async function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function pick(select: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(select, value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

it('searches as the user types and shows repositories beside their GGUF files', async () => {
  await renderDownloads()
  expect(host.querySelectorAll('.lm-download-picker select')).toHaveLength(2)
  expect(selectByLabel('GGUF file').textContent).toContain('Select a repository')

  await type(host.querySelector<HTMLInputElement>('input[aria-label="Search models"]')!, 'nemo')
  await act(async () => {
    await vi.advanceTimersByTimeAsync(399)
  })
  expect(searchModels).not.toHaveBeenCalled()
  await type(host.querySelector<HTMLInputElement>('input[aria-label="Search models"]')!, 'nemotron')
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400)
  })
  expect(searchModels).toHaveBeenLastCalledWith('nemotron')
  const results = selectByLabel('Search results')
  expect([...results.options].map((option) => option.value)).toEqual([
    'owner/model-a',
    'owner/model-b',
  ])
  // The first result is selected and its files are already listed.
  expect(results.value).toBe('owner/model-a')
  expect([...selectByLabel('GGUF file').options].map((option) => option.value)).toEqual(['a.gguf'])

  await pick(results, 'owner/model-b')
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1)
  })
  expect(modelFiles).toHaveBeenLastCalledWith('owner/model-b')
  expect([...selectByLabel('GGUF file').options].map((option) => option.value)).toEqual(['c.gguf'])

  await type(host.querySelector<HTMLInputElement>('input[aria-label="Search models"]')!, 'zzz')
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400)
  })
  expect(selectByLabel('Search results').textContent).toContain('No repositories match yet')
  expect(selectByLabel('GGUF file').textContent).toContain('Select a repository')
})
