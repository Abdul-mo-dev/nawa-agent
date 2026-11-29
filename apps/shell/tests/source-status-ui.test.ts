/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SourceStatusBar, AnswerSourceStatus } from '../src/renderer/src/SourceStatus'

vi.mock('../src/renderer/src/locale', () => ({ useI18n: () => ({ lang: 'en' }) }))
let host: HTMLDivElement, root: Root
let changed: () => void
const statuses = vi.fn(),
  checkEvidence = vi.fn()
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
    value: { statuses, checkEvidence, receipts: vi.fn(), locate: vi.fn(), forgetReceipts: vi.fn() },
  })
  statuses.mockReset()
  checkEvidence.mockReset()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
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
