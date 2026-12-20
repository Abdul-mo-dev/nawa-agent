import {
  ConversationMemory,
  isMemoryTool,
  type MemoryEntry,
  type ToolExecution,
} from '@nawa/agent-core'
import type { HistoryMessage, ConversationRecord } from '../../shared/conversation-api'
import type { HistoryRequest, DirectoryEvidence } from '../../shared/directory-evidence'
import { diagnosticText } from '../directory-actions/activity'
import { modelActionReceipt } from '../directory-actions/evidence'

/** Capture model-facing results separately from UI-only activity diagnostics. */
export function rememberTool(
  results: NonNullable<HistoryRequest['results']>,
  name: string,
  execution: ToolExecution,
) {
  if (isMemoryTool(name) || results.length >= 32) return
  const remaining = 64000 - results.reduce((sum, item) => sum + item.text.length, 0)
  if (remaining < 1) return
  const limit = Math.min(16000, remaining)
  const text = diagnosticText(execution.output, limit)
  results.push({
    name: name.slice(0, 160),
    text: text.slice(0, limit),
    failed: !!execution.isError,
    truncated: text.length > limit || execution.output.length > limit,
  })
}

type EvidenceRequest = { id: string; evidence: DirectoryEvidence[] }
export function turnMemory(
  messages: readonly HistoryMessage[],
  scope:
    | { snapshotHash: string }
    | {
        contextKey: string
        files?: readonly string[]
        verify: (requests: EvidenceRequest[]) => Promise<string[]>
        target?: string | undefined
      },
  record?: Pick<ConversationRecord, 'id' | 'activeVersionId'>,
) {
  const entries: MemoryEntry[] = []
  const evidence = new Map<string, EvidenceRequest>()
  const preview = 'snapshotHash' in scope
  for (const message of messages) {
    const request = message.request
    if (
      !request ||
      (preview
        ? message.snapshotHash !== scope.snapshotHash
        : message.contextKey !== scope.contextKey)
    )
      continue
    const turnId = request.id
    const at = message.createdAt
    if (request.phase === 'receipt' && request.action && !preview) {
      const action = modelActionReceipt(request.action)
      entries.push({
        turnId,
        at,
        id: message.id,
        kind: 'artifact',
        name: action.destination ?? action.path,
        text: JSON.stringify(action),
        status: action.status ?? 'committed',
      })
      continue
    }
    if (request.outcome !== 'completed' || message.error || message.streaming) continue
    if (request.phase === 'user' && message.role === 'user') {
      entries.push({ turnId, at, id: message.id, kind: 'user', text: message.text })
      if (!preview)
        for (const [index, path] of (message.scope?.files ?? []).entries()) {
          if (!scope.files?.includes(path) || (scope.target && path !== scope.target)) continue
          entries.push({
            turnId,
            at,
            id: message.id + ':file:' + index,
            kind: 'attachment',
            name: path,
            text: path,
            availability: 'selected at send time',
          })
        }
    }
    if (request.phase !== 'final' || message.role !== 'assistant') continue
    if (!preview) {
      if (
        !request.evidence?.length ||
        (scope.target && request.evidence.some((e) => e.path !== scope.target))
      )
        continue
      evidence.set(turnId, { id: turnId, evidence: request.evidence })
    }
    entries.push({ turnId, at, id: message.id, kind: 'assistant', text: message.text })
    for (const [index, result] of (request.results ?? []).entries())
      entries.push({
        turnId,
        at,
        id: message.id + ':tool:' + index,
        kind: 'tool',
        name: result.name,
        text: result.text,
        truncated: result.truncated,
        status: result.failed ? 'failed' : 'completed',
      })
  }
  return new ConversationMemory(
    entries,
    preview
      ? undefined
      : async (ids) => {
          const accepted: string[] = []
          for (const id of ids) {
            const request = evidence.get(id)
            if (request) accepted.push(...(await scope.verify([request])))
          }
          return accepted
        },
    record
      ? {
          conversationId: record.id,
          ...(record.activeVersionId ? { versionId: record.activeVersionId } : {}),
        }
      : undefined,
  )
}
