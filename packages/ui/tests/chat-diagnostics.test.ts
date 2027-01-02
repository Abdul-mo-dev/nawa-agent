/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi, afterEach } from 'vitest'
import { DiagnosticPreview } from '../src/ChatDiagnostics'
import { chatError } from '../src/chat-feedback'
import { clearDiagnostics, logRun, recentDiagnostics, supportReport } from '../src/chat-diagnostics'
import { transcriptMessages } from '../src/conversation'

it('keeps user examples but drops private blocks from older exported answers', () => {
  const user = { role: 'user' as const, text: '<think>example</think>' }
  expect(
    transcriptMessages([
      user,
      { role: 'assistant', text: '<analysis>private</analysis>' },
      { role: 'assistant', text: '<think>private</think>Answer' },
    ]),
  ).toEqual([user, { role: 'assistant', text: 'Answer' }])
})

afterEach(() => {
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const secret = 'PRIVATE_FIXTURE_413'
const run = {
  status: 'failed',
  id: secret,
  model: secret,
  startedAt: 100,
  finishedAt: 115,
  scope: { cwd: secret },
  steps: [
    { kind: 'model', status: 'failed', recoveredBy: secret, output: secret },
    { kind: 'tool', status: 'failed', input: secret, targets: [secret], facts: { secret } },
    { kind: secret, status: secret },
  ],
}
it('copies exactly the content-free report visible in the preview', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const report = JSON.stringify(supportReport('agent', run), null, 2)
  expect(report).not.toContain(secret)
  expect(JSON.parse(report)).toMatchObject({
    failed: 1,
    recovered: 1,
    stages: ['model', 'tool'],
    durationMs: 15,
  })
  const host = document.createElement('div'),
    root = createRoot(host)
  act(() => root.render(createElement(DiagnosticPreview, { lang: 'en', report })))
  await act(async () => host.querySelector('button')!.click())
  expect(writeText).toHaveBeenCalledExactlyOnceWith(host.querySelector('pre')!.textContent)
  act(() => root.unmount())
})
it('bounds the local event log and projects stored events again before sharing', () => {
  vi.useFakeTimers()
  localStorage.setItem('draft', secret)
  for (let i = 0; i < 105; i++) logRun('workspace', run, 'network')
  const rows = recentDiagnostics()
  expect(rows).toHaveLength(100)
  expect(JSON.stringify(rows)).not.toContain(secret)
  localStorage.setItem(
    'nawa.chat-diagnostics.v1',
    JSON.stringify([
      { ...rows[0], raw: secret, stages: [secret] },
      { ...rows[1], reference: secret },
    ]),
  )
  expect(recentDiagnostics()).toHaveLength(1)
  expect(JSON.stringify(recentDiagnostics())).not.toContain(secret)
  vi.advanceTimersByTime(8 * 86400000)
  expect(recentDiagnostics()).toEqual([])
  logRun('workspace', run)
  clearDiagnostics()
  expect(recentDiagnostics()).toEqual([])
  expect(localStorage.getItem('draft')).toBe(secret)
})
it('exports only displayed text and citation labels while omitting failed legacy messages', () => {
  const messages = [
    { role: 'user' as const, text: 'Question', draft: secret },
    {
      role: 'assistant' as const,
      text: 'Answer',
      activity: run,
      request: { results: [secret] },
      citations: [{ path: secret + '/report.pdf', locator: 'p. 4', excerpt: secret }],
    },
    { role: 'assistant' as const, text: secret, error: true },
    { role: 'assistant' as const, text: secret, isError: true },
  ]
  expect(transcriptMessages(messages)).toEqual([
    { role: 'user', text: 'Question' },
    { role: 'assistant', text: 'Answer', sources: [{ file: 'report.pdf', locator: 'p. 4' }] },
  ])
})
it.each(['en', 'ja', 'ar'] as const)('does not interpolate errors in %s', (lang) => {
  expect(chatError(lang, 'HTTP 401 ' + secret)).not.toContain(secret)
  expect(chatError(lang, secret)).not.toContain(secret)
  expect(chatError(lang, 'HTTP 429')).not.toEqual(chatError(lang, 'HTTP 401'))
})
