import { expect, it, vi } from 'vitest'
import { historyPrefix, mergeHistoryPrefix } from '../src/renderer/src/history/history-query'
import type { ConversationSummary } from '../src/shared/conversation-api'
import type { AgentChatSummary } from '../src/shared/general-agent-api'

it('merges chronological prefixes across runtimes instead of listing all agent rows first', async () => {
  const workspace: ConversationSummary[] = Array.from({ length: 120 }, (_, i) => ({
    id: `w${i}`,
    title: `Workspace ${i}`,
    folder: '/work',
    folderName: 'work',
    createdAt: 0,
    updatedAt: 300 - i * 2,
    messageCount: 2,
    modelId: '',
  }))
  const agent: AgentChatSummary[] = Array.from({ length: 120 }, (_, i) => ({
    id: `a${i}`,
    title: `Agent ${i}`,
    cwd: '/work',
    updatedAt: 299 - i * 2,
    modelId: '',
  }))
  const pageW = vi.fn(async (offset: number) => ({
    conversations: workspace.slice(offset, offset + 50),
    total: workspace.length,
  }))
  const pageA = vi.fn(async (offset: number) => ({
    conversations: agent.slice(offset, offset + 50),
    total: agent.length,
  }))
  const [w, a] = await Promise.all([historyPrefix(pageW, 100), historyPrefix(pageA, 100)])
  const combined = mergeHistoryPrefix(w.conversations, a.conversations, 100)
  expect(combined.slice(0, 4).map((row) => row.id)).toEqual(['w0', 'a0', 'w1', 'a1'])
  expect(combined.at(-1)?.id).toBe('a49')
  expect(pageW.mock.calls).toEqual([[0], [50]])
  expect(pageA.mock.calls).toEqual([[0], [50]])
})

it('stops fetching when a panel closes or the database returns an empty page', async () => {
  const page = vi.fn(async () => ({ conversations: [], total: 1000 }))
  expect(await historyPrefix(page, 100)).toEqual({ conversations: [], total: 1000 })
  expect(page).toHaveBeenCalledOnce()
  page.mockClear()
  await historyPrefix(page, 100, () => false)
  expect(page).not.toHaveBeenCalled()
})
