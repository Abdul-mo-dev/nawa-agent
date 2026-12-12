import { expect, it } from 'vitest'
import type { AgentEntry } from '../src/shared/general-agent-api'
import { knownModelRecoveries, summarizeAgentOutcome } from '../src/shared/general-agent-outcome'
import { describeAgentAction } from '../src/main/general-agent/action-description'

const receipt = (
  id: string,
  role: 'tool' | 'model',
  status: NonNullable<AgentEntry['activity']>['status'],
  retry?: string,
): AgentEntry => ({
  id,
  role,
  text: '',
  tool: role === 'tool' ? 'write' : 'model_request',
  activity: { status, ...(retry ? { retry: { of: retry, reason: 'context-recovery' } } : {}) },
})

it('keeps unrelated same-name calls unresolved and never treats assistant claims as verification', () => {
  const entries: AgentEntry[] = [
    receipt('tool-failed', 'tool', 'failed'),
    receipt('tool-success', 'tool', 'completed'),
    receipt('request-failed', 'model', 'failed'),
    receipt('request-success', 'model', 'completed'),
    {
      id: 'answer',
      role: 'assistant',
      text: 'Everything was verified and the failures recovered.',
    },
  ]
  expect(knownModelRecoveries(entries).size).toBe(0)
  expect(summarizeAgentOutcome(entries)).toEqual({
    version: 1,
    verification: 'unverified',
    tools: { completed: 1, failed: 1, blocked: 0, interrupted: 0 },
    requests: { failed: 1, interrupted: 0, recovered: 0 },
  })
})

it('recognizes only a known successful model retry chain and preserves all individual attempts', () => {
  const entries = [
    receipt('one', 'model', 'failed'),
    receipt('two', 'model', 'incomplete', 'one'),
    receipt('three', 'model', 'completed', 'two'),
  ]
  expect([...knownModelRecoveries(entries)]).toEqual([
    ['two', 'three'],
    ['one', 'three'],
  ])
  expect(summarizeAgentOutcome(entries).requests).toEqual({
    failed: 0,
    interrupted: 0,
    recovered: 2,
  })
  expect(entries.map((entry) => entry.activity?.status)).toEqual([
    'failed',
    'incomplete',
    'completed',
  ])
  expect(summarizeAgentOutcome(entries.slice(0, 2)).requests).toEqual({
    failed: 1,
    interrupted: 1,
    recovered: 0,
  })
})

it('ignores retry references to tools, absent or future receipts, and cancelled attempts', () => {
  const entries = [
    receipt('tool', 'tool', 'failed'),
    receipt('cancelled', 'model', 'cancelled'),
    receipt('from-tool', 'model', 'completed', 'tool'),
    receipt('from-missing', 'model', 'completed', 'missing'),
    receipt('from-future', 'model', 'completed', 'future'),
    receipt('future', 'model', 'failed'),
    receipt('from-cancelled', 'model', 'completed', 'cancelled'),
  ]
  expect(knownModelRecoveries(entries).size).toBe(0)
  expect(summarizeAgentOutcome(entries).tools.failed).toBe(1)
})

it('retains completed actions beside denied, interrupted and legacy unknown results', () => {
  const denied = receipt('denied', 'tool', 'cancelled')
  denied.activity!.decision = 'denied'
  expect(
    summarizeAgentOutcome([
      receipt('written', 'tool', 'completed'),
      denied,
      receipt('stopped', 'tool', 'cancelled'),
      { id: 'legacy', role: 'tool', tool: 'write', text: 'Old result' },
    ]),
  ).toMatchObject({
    verification: 'unverified',
    tools: { completed: 1, failed: 0, blocked: 1, interrupted: 2 },
  })
})

it('does not clear tool attention when an explicitly linked model retry recovers', () => {
  const denied = receipt('denied', 'tool', 'cancelled')
  denied.activity!.decision = 'denied'
  const outcome = summarizeAgentOutcome([
    receipt('failed-action', 'tool', 'failed'),
    denied,
    receipt('interrupted', 'tool', 'cancelled'),
    receipt('request', 'model', 'failed'),
    receipt('recovered', 'model', 'completed', 'request'),
  ])
  expect(outcome.tools).toEqual({ completed: 0, failed: 1, blocked: 1, interrupted: 1 })
  expect(outcome.requests).toEqual({ failed: 0, interrupted: 0, recovered: 1 })
  expect(outcome.verification).toBe('unverified')
})

it('describes known targets without copying command arguments, content, URL credentials or unknown payloads', () => {
  expect(
    describeAgentAction('write', { path: 'notes\u202e.txt', content: 'private content' }),
  ).toEqual({ kind: 'writeFile', target: 'notes\\u202e.txt' })
  expect(
    describeAgentAction('bash', {
      command: 'curl --header "Authorization: private-token" https://example.test',
    }),
  ).toEqual({ kind: 'command', target: 'curl' })
  expect(
    describeAgentAction('web_fetch', {
      url: 'https://user:password@example.test/report?token=secret#private',
    }),
  ).toEqual({ kind: 'readWeb', target: 'https://example.test/report' })
  expect(
    describeAgentAction('mcp_call_tool', {
      server: 'Reports',
      tool: 'find_report',
      arguments: { key: 'secret' },
    }),
  ).toEqual({ kind: 'connectedTool', target: 'Reports / find_report' })
  expect(
    describeAgentAction('connections_send_mail', {
      accountId: 'chosen-account',
      service: 'gmail',
      to: ['private@example.test'],
      body: 'Private message content',
      accessToken: 'must-not-appear',
    }),
  ).toEqual({ kind: 'connectedTool', target: 'gmail / chosen-account' })
  expect(
    describeAgentAction('unknown', { path: 'should-not-guess', secret: 'secret' }),
  ).toBeUndefined()
  expect(describeAgentAction('web_search', { query: 'sensitive query' })).toEqual({
    kind: 'searchWeb',
  })
})
