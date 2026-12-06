/** @vitest-environment jsdom */
import { act, createElement, Fragment } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type {
  ChatArtifactReceipt,
  ChatArtifactResult,
  ChatArtifactScope,
} from '../src/shared/chat-artifacts'
import type { ChatActivity } from '../src/shared/chat-activity'
import { ArtifactResultsProvider } from '../src/renderer/src/chat/results/ArtifactResults'
import { ActivityTimeline } from '../src/renderer/src/chat/activity/ActivityTimeline'
import { RichResponse } from '../src/renderer/src/chat/rich/RichResponse'
import { LocaleProvider } from '../src/renderer/src/locale'

vi.mock('../src/renderer/src/chat/rich/VisualBlock', () => ({
  VisualBlock: ({ source }: { source: string }) => createElement('figure', {}, source),
}))

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
let listed: ChatArtifactResult[]
let list: ReturnType<typeof vi.fn>
let check: ReturnType<typeof vi.fn>
let preview: ReturnType<typeof vi.fn>
let open: ReturnType<typeof vi.fn>
let reveal: ReturnType<typeof vi.fn>
const scope: ChatArtifactScope = { mode: 'agent', chatId: 'chat', messageId: 'turn' }
const fingerprint = '1'.repeat(64)
const result = (overrides: Partial<ChatArtifactResult> = {}): ChatArtifactResult => ({
  id: 'output',
  reference: '/work/report.xlsx',
  name: 'report.xlsx',
  operation: 'created',
  tool: 'write',
  toolEntryId: 'tool',
  recordedAt: 100,
  fingerprint,
  checks: [
    { kind: 'readable', status: 'passed', checkedAt: 100, fingerprint },
    { kind: 'xlsx', status: 'not-checked', checkedAt: 100, fingerprint },
  ],
  availability: 'available',
  canOpen: true,
  ...overrides,
})
const activity: ChatActivity = {
  id: 'turn',
  status: 'completed',
  model: 'Local model',
  omitted: 0,
  scope: { kind: 'workingFolder', cwd: '/work' },
  taskOutcome: {
    version: 1,
    verification: 'unverified',
    tools: { completed: 1, failed: 0, blocked: 0, interrupted: 0 },
    requests: { failed: 0, interrupted: 0, recovered: 0 },
  },
  steps: [
    {
      id: 'tool',
      tool: 'write',
      kind: 'tool',
      status: 'completed',
      summary: 'Write file',
      targets: ['/work/report.xlsx'],
    },
  ],
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  listed = [result()]
  list = vi.fn(async () => structuredClone(listed))
  check = vi.fn(async () =>
    result({
      checks: [
        { kind: 'readable', status: 'passed', checkedAt: 200, fingerprint },
        { kind: 'xlsx', status: 'passed', checkedAt: 200, fingerprint },
      ],
    }),
  )
  preview = vi.fn(async () => ({ kind: 'file', name: 'report.xlsx', canOpen: true }))
  open = vi.fn(async () => {})
  reveal = vi.fn(async () => {})
  vi.stubGlobal('nawaChatArtifacts', {
    list,
    check,
    preview,
    open,
    reveal,
    openExternal: vi.fn(async () => {}),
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

async function render(
  options: {
    text?: string
    terminal?: boolean
    active?: boolean
    receipts?: ChatArtifactReceipt[]
    revision?: string
    cwd?: string
    turnId?: string | null
    lang?: 'en' | 'ja' | 'ar'
    status?: ChatActivity['status']
  } = {},
) {
  const terminal = options.terminal ?? true
  const turnId = options.turnId === null ? undefined : (options.turnId ?? 'turn')
  const lang = options.lang ?? 'en'
  await act(async () =>
    root.render(
      createElement(LocaleProvider, {
        initial: lang,
        children: createElement(ArtifactResultsProvider, {
          chatId: 'chat',
          turnId,
          cwd: options.cwd ?? '/work',
          receipts: options.receipts ?? listed,
          revision: options.revision ?? 'one',
          terminal,
          active: options.active,
          children: createElement(
            Fragment,
            {},
            createElement(ActivityTimeline, {
              activity: {
                ...activity,
                status: options.status ?? (terminal ? 'completed' : 'running'),
              },
            }),
            createElement(RichResponse, {
              text: options.text ?? 'The output is ready.',
              lang,
              scope: turnId ? { ...scope, messageId: turnId } : undefined,
            }),
          ),
        }),
      }),
    ),
  )
}

const button = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.getAttribute('aria-label') === label || item.textContent?.trim() === label,
  )!
const expand = () =>
  act(async () => host.querySelector<HTMLButtonElement>('.directory-activity-toggle')!.click())
const stateText = () => host.querySelector('.agent-result-state')?.textContent ?? ''

it('keeps recorded outputs discoverable after stopping even when the answer omits links', async () => {
  listed.push(result({ id: 'notes', reference: '/work/notes.md', name: 'notes.md', checks: [] }))
  await render({ text: 'Stopped after producing the files.', status: 'cancelled' })
  expect(host.querySelector('.directory-activity-toggle')?.textContent).toContain('Results · 2')
  expect(host.querySelector('.agent-results')).toBeNull()
  await expand()
  expect(host.querySelectorAll('.agent-result-row')).toHaveLength(2)
  expect(host.querySelectorAll('[data-chat-artifact]')).toHaveLength(2)
  expect(preview).not.toHaveBeenCalled()
  expect(stateText()).toContain('Some checks have not run')
  await act(async () => button('report.xlsx').click())
  expect(open).toHaveBeenCalledWith(scope, '/work/report.xlsx')
  await act(async () => button('Preview file').click())
  expect(preview).toHaveBeenCalledWith(scope, '/work/report.xlsx')
  expect(host.querySelector('.agent-outcome-verification')?.textContent).toContain(
    'No independent check',
  )
})

it('deduplicates known output cards across relative and Windows response references', async () => {
  listed = [result({ reference: 'C:\\Work\\Output\\report.xlsx' })]
  const duplicate = { ...listed[0], id: 'latest', recordedAt: 101 }
  await render({
    cwd: 'C:\\Work',
    receipts: [listed[0], duplicate],
    text: '[Report](./Output/report.xlsx)\n\n[Again](c:/work/output/report.xlsx)\n\nRead [report](Output/report.xlsx).',
  })
  expect(host.querySelector('.directory-activity-toggle')?.textContent).toContain('Results · 1')
  expect(host.querySelectorAll('.rich-response [data-chat-artifact]')).toHaveLength(0)
  await expand()
  expect(host.querySelectorAll('[data-chat-artifact]')).toHaveLength(1)
  await act(async () => button('Again').click())
  expect(open).toHaveBeenCalledWith(scope, 'C:\\Work\\Output\\report.xlsx')
})

it('runs explicit checks once, keeps focus and preserves a failed file with diagnostics', async () => {
  let complete!: (value: ChatArtifactResult) => void
  check.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve
      }),
  )
  await render()
  await expand()
  const trigger = button('Check file')
  trigger.focus()
  await act(async () => {
    trigger.click()
    trigger.click()
  })
  expect(check).toHaveBeenCalledTimes(1)
  expect(check).toHaveBeenCalledWith(scope, 'output')
  expect(trigger.disabled).toBe(true)
  await act(async () =>
    complete(
      result({
        checks: [
          { kind: 'readable', status: 'passed', checkedAt: 200, fingerprint },
          {
            kind: 'xlsx',
            status: 'failed',
            checkedAt: 200,
            fingerprint,
            details: ['Expected sheet is absent.'],
          },
        ],
      }),
    ),
  )
  expect(document.activeElement).toBe(trigger)
  expect(host.querySelectorAll('.agent-result-row')).toHaveLength(1)
  expect(stateText()).toContain('File checks need attention')
  expect(host.textContent).toContain('Expected sheet is absent.')
  expect(open).not.toHaveBeenCalled()
  expect(preview).not.toHaveBeenCalled()
})

it('marks changed and removed files without presenting earlier checks as current', async () => {
  listed = [result({ checks: [{ kind: 'xlsx', status: 'passed', checkedAt: 100, fingerprint }] })]
  await render()
  await expand()
  expect(stateText()).toContain('File checks passed')
  listed = [result({ ...listed[0], availability: 'changed' })]
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect(stateText()).toContain('Changed since checking')
  expect(stateText()).not.toContain('File checks passed')
  expect(host.querySelector('.agent-result-checks')?.textContent).toContain('Earlier check')
  listed = [result({ ...listed[0], availability: 'missing', canOpen: false })]
  await act(async () => button('Refresh results').click())
  expect(stateText()).toContain('File is missing')
  expect(button('report.xlsx').disabled).toBe(true)
  expect(button('Preview file').disabled).toBe(true)
  expect(button('Check file').disabled).toBe(true)
  expect(host.querySelectorAll('.agent-result-row')).toHaveLength(1)
})

it('invalidates current check wording when availability refresh fails and allows recovery', async () => {
  listed = [result({ checks: [{ kind: 'xlsx', status: 'passed', checkedAt: 100, fingerprint }] })]
  await render()
  await expand()
  list.mockRejectedValueOnce(new Error('Scope no longer available'))
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect(stateText()).toContain('Current availability could not be checked')
  expect(stateText()).not.toContain('File checks passed')
  expect(host.textContent).toContain('Could not load results.')
  await act(async () => button('Refresh results').click())
  expect(stateText()).toContain('File checks passed')
})

it('does not reload results for streamed text and refreshes when output receipts change', async () => {
  await render({ terminal: false })
  expect(list).not.toHaveBeenCalled()
  await expand()
  const calls = list.mock.calls.length
  for (let index = 0; index < 8; index++)
    await render({ terminal: false, text: `Streaming ${index}`, receipts: structuredClone(listed) })
  expect(list).toHaveBeenCalledTimes(calls)
  await render({ terminal: false, revision: 'two' })
  expect(list).toHaveBeenCalledTimes(calls + 1)
})

it('coalesces refresh notifications and ignores retired turn responses', async () => {
  await render()
  await expand()
  let finish!: (value: ChatArtifactResult[]) => void
  list.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const calls = list.mock.calls.length
  await act(async () => {
    for (let index = 0; index < 8; index++) window.dispatchEvent(new Event('focus'))
  })
  expect(list).toHaveBeenCalledTimes(calls + 1)
  await act(async () => finish(listed))
  expect(list).toHaveBeenCalledTimes(calls + 2)
  let old!: (value: ChatArtifactResult[]) => void
  list.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        old = resolve
      }),
  )
  await act(async () => window.dispatchEvent(new Event('focus')))
  listed = [result({ id: 'new-output', reference: '/work/new.md', name: 'new.md' })]
  await render({ turnId: 'new-turn' })
  await act(async () => old([result({ name: 'Retired output' })]))
  expect(host.querySelectorAll('[data-result-id="new-output"]')).toHaveLength(1)
  expect(host.textContent).not.toContain('Retired output')
})

it('localizes result controls and preserves Arabic direction and literal paths', async () => {
  await render({ lang: 'ar' })
  await expand()
  const section = host.querySelector<HTMLElement>('.agent-results')!
  expect(section.dir).toBe('rtl')
  expect(section.getAttribute('aria-label')).toBe('النتائج')
  expect(button('فحص الملف')).toBeTruthy()
  expect(button('معاينة الملف')).toBeTruthy()
  expect(button('إظهار في المجلد')).toBeTruthy()
  expect(section.querySelector('bdi.rich-response-filename')?.textContent).toBe('/work/report.xlsx')
})

it('refreshes availability only when its General Agent surface is active', async () => {
  await render({ active: false })
  expect(list).not.toHaveBeenCalled()
  await render({ active: true })
  expect(list).toHaveBeenCalledOnce()
  await expand()
  await render({ active: false })
  const calls = list.mock.calls.length
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect(list).toHaveBeenCalledTimes(calls)
  await render({ active: true })
  expect(list).toHaveBeenCalledTimes(calls + 1)
})

it('describes a pending format check without claiming it ran and exposes read failures without a hash', async () => {
  listed[0].checks[1] = { kind: 'xlsx', status: 'not-checked', checkedAt: 100 }
  await render()
  await expand()
  const format = [...host.querySelectorAll('.agent-result-checks li')].find(
    (item) => item.querySelector('strong')?.textContent === 'Workbook structure',
  )!
  expect(format.textContent).toContain('Not checked')
  expect(format.textContent).toContain('Recorded')
  expect(format.textContent).not.toContain('Earlier check')
  expect(button('Check file').getAttribute('aria-label')).toBe('Check file · report.xlsx')
  check.mockResolvedValueOnce(
    result({
      checks: [
        {
          kind: 'readable',
          status: 'failed',
          checkedAt: 200,
          details: ['Read permission denied.'],
        },
      ],
    }),
  )
  await act(async () => button('Check file').click())
  expect(stateText()).toContain('File checks need attention')
  expect(host.textContent).toContain('Read permission denied.')
})

it('asks for earlier messages when a paged turn has not loaded its saved scope', async () => {
  await render({ turnId: null })
  await expand()
  expect(list).not.toHaveBeenCalled()
  expect(host.textContent).toContain('Load earlier messages to view the results for this task.')
  expect(button('Refresh results').disabled).toBe(true)
  expect(host.querySelector('.agent-result-row')).toBeNull()
})

it.each(['py', 'ts', 'json'])(
  'reveals an existing .%s output independently of editor support',
  async (extension) => {
    listed = [
      result({
        reference: `/work/output.${extension}`,
        name: `output.${extension}`,
        canOpen: false,
        availability: extension === 'json' ? 'changed' : 'available',
      }),
    ]
    await render()
    await expand()
    expect(button(`output.${extension}`).disabled).toBe(true)
    const action = button('Show in folder')
    expect(action.disabled).toBe(false)
    expect(action.getAttribute('aria-label')).toBe(`Show in folder · output.${extension}`)
    await act(async () => action.click())
    expect(reveal).toHaveBeenCalledWith(scope, `/work/output.${extension}`)
    expect(open).not.toHaveBeenCalled()
  },
)

it.each(['missing', 'unavailable'] as const)(
  'disables Show in folder for %s outputs',
  async (availability) => {
    listed = [result({ availability, canOpen: false })]
    await render()
    await expand()
    expect(button('Show in folder').disabled).toBe(true)
    await act(async () => button('Show in folder').click())
    expect(reveal).not.toHaveBeenCalled()
  },
)

it('shows a concise reveal failure and lets the user retry without opening the file', async () => {
  reveal.mockRejectedValueOnce(new Error('Host could not reveal the file.'))
  await render()
  await expand()
  await act(async () => button('Show in folder').click())
  expect(host.textContent).toContain('Could not show this file in its folder.')
  expect(button('Show in folder').disabled).toBe(false)
  await act(async () => button('Show in folder').click())
  expect(reveal).toHaveBeenCalledTimes(2)
  expect(host.textContent).not.toContain('Could not show this file in its folder.')
  expect(open).not.toHaveBeenCalled()
})

it('ignores stale reveal failures and clears pending state after the result target changes', async () => {
  let reject!: (error: Error) => void
  reveal.mockImplementationOnce(
    () =>
      new Promise((_, failure) => {
        reject = failure
      }),
  )
  await render()
  await expand()
  const action = button('Show in folder')
  await act(async () => {
    action.click()
    action.click()
  })
  expect(reveal).toHaveBeenCalledTimes(1)
  expect(action.disabled).toBe(true)
  listed = [result({ reference: '/work/replacement.md', name: 'replacement.md' })]
  await act(async () => button('Refresh results').click())
  expect(button('Show in folder').disabled).toBe(false)
  await act(async () => reject(new Error('Previous result disappeared.')))
  expect(host.textContent).not.toContain('Could not show this file in its folder.')
  await act(async () => button('Show in folder').click())
  expect(reveal).toHaveBeenLastCalledWith(scope, '/work/replacement.md')
})
