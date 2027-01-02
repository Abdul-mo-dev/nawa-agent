import { chatFailure, type ChatFailure } from './chat-feedback'

type Panel = 'agent' | 'workspace' | 'preview' | 'editor'
const panels = ['agent', 'workspace', 'preview', 'editor']
const statuses = ['completed', 'failed', 'cancelled', 'incomplete', 'waiting', 'running']
const stages = ['preparation', 'model', 'tool', 'native', 'approval', 'validation', 'storage']
type Run = {
  status: string
  startedAt?: number | undefined
  finishedAt?: number | undefined
  steps: readonly { kind: string; status: string; recoveredBy?: string | undefined }[]
}
const count = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(999999999, Math.max(0, Math.round(value)))
    : 0
const key = 'nawa.chat-diagnostics.v1'
const limit = 100
const retention = 7 * 86400000
/** No request IDs, arbitrary fields, tool names, exception text or payloads cross this boundary. */
export function supportReport(panel: Panel, run: Run) {
  return {
    panel: panels.includes(panel) ? panel : 'unknown',
    status: statuses.includes(run.status) ? run.status : 'unknown',
    ...(run.startedAt !== undefined && run.finishedAt !== undefined
      ? { durationMs: count(run.finishedAt - run.startedAt) }
      : {}),
    steps: count(run.steps.length),
    failed: count(run.steps.filter((step) => step.status === 'failed' && !step.recoveredBy).length),
    recovered: count(run.steps.filter((step) => !!step.recoveredBy).length),
    stages: stages.filter((kind) => run.steps.some((step) => step.kind === kind)),
  }
}
type Event = ReturnType<typeof supportReport> & {
  at: number
  code?: ChatFailure
  reference: string
}
function project(event: Event, now: number): Event[] {
  if (
    !event ||
    !Number.isSafeInteger(event.at) ||
    event.at < now - retention ||
    event.at > now ||
    !panels.includes(event.panel) ||
    !statuses.includes(event.status) ||
    typeof event.reference !== 'string' ||
    !/^R-[0-9a-f]{8}$/.test(event.reference)
  )
    return []
  return [
    {
      at: event.at,
      reference: event.reference,
      panel: event.panel,
      status: event.status,
      ...(event.code ? { code: chatFailureCode(event.code) } : {}),
      ...(event.durationMs !== undefined ? { durationMs: count(event.durationMs) } : {}),
      steps: count(event.steps),
      failed: count(event.failed),
      recovered: count(event.recovered),
      stages: stages.filter((stage) => Array.isArray(event.stages) && event.stages.includes(stage)),
    },
  ]
}
function chatFailureCode(value: ChatFailure) {
  return [
    'request',
    'model',
    'network',
    'busy',
    'changed',
    'access',
    'save',
    'full',
    'history',
    'stopped',
    'export',
  ].includes(value)
    ? value
    : 'request'
}
export function recentDiagnostics(): Event[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const rows: unknown = JSON.parse(raw)
    const now = Date.now()
    const events = Array.isArray(rows) ? rows.slice(-limit).flatMap((row) => project(row, now)) : []
    if (JSON.stringify(events) !== raw) localStorage.setItem(key, JSON.stringify(events))
    return events
  } catch {
    return []
  }
}
export function clearDiagnostics() {
  localStorage.removeItem(key)
}
export function logRun(panel: Panel, run: Run, code?: ChatFailure) {
  try {
    const at = Date.now()
    const event = {
      ...supportReport(panel, run),
      at,
      reference: 'R-' + crypto.randomUUID().slice(0, 8),
      ...(code ? { code } : {}),
    }
    localStorage.setItem(
      key,
      JSON.stringify([...recentDiagnostics(), ...project(event, at)].slice(-limit)),
    )
  } catch {
    /* Local storage is optional. Reporting must never break chat. */
  }
}
export function logChatFailure(panel: Panel, error: unknown) {
  logRun(panel, { status: 'failed', steps: [] }, chatFailure(error))
}
