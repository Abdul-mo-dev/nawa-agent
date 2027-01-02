import type { ConversationSummary } from '../../../shared/conversation-api'
import type { AgentChatSummary } from '../../../shared/general-agent-api'

export interface HistoryPage<T> {
  conversations: T[]
  total: number
}
export interface UnifiedHistoryRow {
  chatKind?: ConversationSummary['chatKind']
  specialistName?: string | null
  id: string
  key: string
  mode: 'workspace' | 'agent'
  title: string
  folder: string | null
  folderName: string
  updatedAt: number
  messageCount?: number
  runState?: AgentChatSummary['runState']
}

/** Fetch only the prefix needed to merge two independently sorted, bounded feeds. */
export async function historyPrefix<T extends { id: string }>(
  page: (offset: number) => Promise<HistoryPage<T>>,
  count: number,
  alive: () => boolean = () => true,
): Promise<HistoryPage<T>> {
  const conversations: T[] = []
  const seen = new Set<string>()
  let total = Infinity,
    offset = 0
  while (alive() && conversations.length < count && offset < total) {
    const next = await page(offset)
    total = next.total
    if (!next.conversations.length) break
    offset += next.conversations.length
    for (const row of next.conversations)
      if (!seen.has(row.id)) {
        seen.add(row.id)
        conversations.push(row)
      }
  }
  return { conversations, total: Number.isFinite(total) ? total : 0 }
}

export function mergeHistoryPrefix(
  workspace: ConversationSummary[],
  agent: AgentChatSummary[],
  count: number,
): UnifiedHistoryRow[] {
  const rows: UnifiedHistoryRow[] = [
    ...workspace.map((row) => ({ ...row, key: `workspace:${row.id}`, mode: 'workspace' as const })),
    ...agent.map((row) => ({
      ...row,
      key: `agent:${row.id}`,
      mode: 'agent' as const,
      folder: row.cwd,
      folderName: row.cwd,
    })),
  ]
  return rows
    .sort((a, b) => b.updatedAt - a.updatedAt || b.key.localeCompare(a.key))
    .slice(0, count)
}
