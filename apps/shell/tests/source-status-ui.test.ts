/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  SourceStatusBar,
  SourceManagementPanel,
  AnswerSourceStatus,
} from '../src/renderer/src/SourceStatus'

vi.mock('../src/renderer/src/locale', () => ({
  useI18n: () => ({ lang: 'en', dateLocale: 'en-US' }),
}))
let host: HTMLDivElement, root: Root
let changed: () => void
const statuses = vi.fn(),
  checkEvidence = vi.fn(),
  receipts = vi.fn(),
  locate = vi.fn(),
  forgetReceipts = vi.fn()
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.defineProperty(window, 'aiOffice', {
    configurable: true,
    value: {
      onFolderChanged: (callback: () => void) => {
        changed = callback
        return () => {}
      },
    },
  })
  Object.defineProperty(window, 'nawaSources', {
    configurable: true,
    value: { statuses, checkEvidence, receipts, locate, forgetReceipts },
  })
  for (const mock of [statuses, checkEvidence, receipts, locate, forgetReceipts]) mock.mockReset()
  localStorage.clear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})
const button = (label: string) =>
  [...host.querySelectorAll('button')].find((item) => item.textContent === label)
const managedSource = {
  path: '/work/source.csv',
  source: { kind: 'file', availability: 'available', verificationBasis: 'metadata', checkedAt: 1 },
  access: 'attached',
  search: { status: 'stale' },
  analysis: { state: 'needs-review' },
  errors: [],
}

it('keeps chat source details read-only, allows locating a missing source, and closes before management handoff', async () => {
  statuses.mockResolvedValue([
    managedSource,
    { ...managedSource, path: '/old/missing.csv', access: 'detached' },
  ])
  locate.mockResolvedValue({ path: '/work/missing.csv', previousPath: '/old/missing.csv' })
  const events = vi.spyOn(window, 'dispatchEvent')
  const paths = ['/work/source.csv', '/old/missing.csv']
  await act(async () => root.render(createElement(SourceStatusBar, { paths })))
  const trigger = host.querySelector<HTMLButtonElement>('.chat-source-menu-button')!
  await act(async () => trigger.click())
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(host.textContent).toContain('Needs table review')
  expect(button('Recheck sources')).toBeDefined()
  for (const label of [
    'Refresh search and tables',
    'Review table data',
    'Saved analysis',
    'Delete saved analysis',
  ])
    expect(button(label)).toBeUndefined()
  await act(async () => button('Locate source')!.click())
  expect(locate).toHaveBeenCalledExactlyOnceWith('/old/missing.csv')
  expect(
    events.mock.calls.map(([event]) => [event.type, (event as CustomEvent).detail]),
  ).toContainEqual([
    'nawa:source-located',
    { path: '/work/missing.csv', previousPath: '/old/missing.csv' },
  ])
  await act(async () => button('Manage in RAG & Analytics')!.click())
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(
    events.mock.calls.map(([event]) => [event.type, (event as CustomEvent).detail]),
  ).toContainEqual(['nawa:manage-sources', { paths }])
  expect(receipts).not.toHaveBeenCalled()
  expect(forgetReceipts).not.toHaveBeenCalled()
  expect(
    events.mock.calls.some(([event]) =>
      ['nawa:prepare-source', 'nawa:review-source'].includes(event.type),
    ),
  ).toBe(false)
})

it('keeps preparation, review, and confirmed saved-analysis deletion in source management', async () => {
  statuses.mockResolvedValue([managedSource])
  receipts.mockResolvedValue([
    {
      id: 'result-1',
      createdAt: 1,
      operation: 'sum',
      sources: [],
      summary: 'Total: 42',
      rows: [],
      warnings: [],
    },
  ])
  forgetReceipts.mockResolvedValue(undefined)
  const events = vi.spyOn(window, 'dispatchEvent')
  await act(async () =>
    root.render(createElement(SourceManagementPanel, { paths: [managedSource.path] })),
  )
  expect(host.querySelector('.nawa-source-management')).not.toBeNull()
  expect(host.querySelector('.chat-source-menu-button')).toBeNull()
  expect(button('Manage in RAG & Analytics')).toBeUndefined()
  await act(async () => button('Refresh search and tables')!.click())
  await act(async () => button('Review table data')!.click())
  expect(events.mock.calls.map(([event]) => [event.type, (event as CustomEvent).detail])).toEqual([
    ['nawa:prepare-source', { path: managedSource.path, mode: 'all' }],
    ['nawa:review-source', { path: managedSource.path }],
  ])
  await act(async () => button('Saved analysis')!.click())
  expect(receipts).toHaveBeenCalledExactlyOnceWith(managedSource.path)
  expect(host.textContent).toContain('Total: 42')
  await act(async () => button('Delete saved analysis')!.click())
  expect(forgetReceipts).not.toHaveBeenCalled()
  expect(host.textContent).toContain(
    'Conversation text, prepared tables and exported SQLite files will be kept.',
  )
  await act(async () => button('Cancel')!.click())
  expect(forgetReceipts).not.toHaveBeenCalled()
  await act(async () => button('Delete saved analysis')!.click())
  await act(async () => button('Delete')!.click())
  expect(forgetReceipts).toHaveBeenCalledExactlyOnceWith(managedSource.path, true)
  expect(host.textContent).toContain('No saved analysis for this source.')
  expect(host.textContent).not.toContain('Total: 42')
})
it('shows separate search, table-review and background states, and verifies only on explicit recheck', async () => {
  statuses.mockResolvedValue([
    {
      path: '/work/source.csv',
      source: {
        kind: 'file',
        availability: 'available',
        verificationBasis: 'metadata',
        checkedAt: 1,
      },
      access: 'attached',
      search: { status: 'stale' },
      analysis: { state: 'needs-review' },
      background: { search: { state: 'paused' }, analysis: { state: 'retrying', retryAt: 1000 } },
      errors: [],
    },
  ])
  await act(async () =>
    root.render(createElement(SourceStatusBar, { paths: ['/work/source.csv'] })),
  )
  expect(statuses).toHaveBeenLastCalledWith(['/work/source.csv'], false)
  expect(host.textContent).toContain('1 Changed')
  expect(host.textContent).toContain('Needs table review')
  expect(host.textContent).toContain('Paused')
  const button = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === 'Recheck sources',
  )!
  await act(async () => button.click())
  expect(statuses).toHaveBeenLastCalledWith(['/work/source.csv'], true)
})
it('keeps analytical generations in answer rechecks and invalidates the displayed status on file notifications', async () => {
  const evidence = [
    {
      path: '/work/source.csv',
      hash: 'a'.repeat(64),
      analytics: [
        {
          path: '/work/source.csv',
          hash: 'a'.repeat(64),
          datasetId: 'dataset',
          generation: 'original-policy',
        },
      ],
    },
  ]
  checkEvidence.mockResolvedValue([{ path: evidence[0]!.path, state: 'changed', checkedAt: 5 }])
  await act(async () => root.render(createElement(AnswerSourceStatus, { evidence, at: 1 })))
  await act(async () => host.querySelector('button')!.click())
  expect(checkEvidence).toHaveBeenCalledWith(evidence)
  expect(host.querySelector('summary')?.textContent).toContain('Earlier source version')
  act(() => changed())
  expect(host.querySelector('summary')?.textContent).toContain('Unchecked')
})

it('automatically verifies a newly displayed answer instead of leaving verified answers unchecked', async () => {
  const evidence = [{ path: '/work/employees.xlsx', hash: 'a'.repeat(64) }]
  checkEvidence.mockResolvedValue([{ path: evidence[0].path, state: 'current', checkedAt: 5 }])
  await act(async () => root.render(createElement(AnswerSourceStatus, { evidence, at: 1 })))
  expect(checkEvidence).toHaveBeenCalledExactlyOnceWith(evidence)
  expect(host.querySelector('summary')?.textContent).toContain('Current')
})

it('never treats an empty source check as verified', async () => {
  checkEvidence.mockResolvedValue([])
  await act(async () =>
    root.render(
      createElement(AnswerSourceStatus, {
        evidence: [{ path: '/work/employees.xlsx', hash: 'a'.repeat(64) }],
        at: 1,
      }),
    ),
  )
  expect(host.querySelector('summary')?.textContent).toContain('Unavailable')
})

it('ignores an in-flight verification after a file notification invalidates that evidence', async () => {
  let complete!: (value: unknown) => void
  checkEvidence.mockReturnValue(
    new Promise((resolve) => {
      complete = resolve
    }),
  )
  await act(async () =>
    root.render(
      createElement(AnswerSourceStatus, {
        evidence: [{ path: '/work/employees.xlsx', hash: 'a'.repeat(64) }],
        at: 1,
      }),
    ),
  )
  act(() => changed())
  await act(async () =>
    complete([{ path: '/work/employees.xlsx', state: 'current', checkedAt: 5 }]),
  )
  expect(host.querySelector('summary')?.textContent).toContain('Unchecked')
  expect(host.querySelector('button')?.disabled).toBe(false)
})
