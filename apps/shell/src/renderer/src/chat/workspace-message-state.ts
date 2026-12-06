import type { HistoryMessage } from '../../../shared/conversation-api'

export interface WorkspaceMessageState {
  showActions: boolean
  exchangeActions: boolean
  deleteCount: number
}

/** Derive action availability once per transcript, rather than scanning it for every row. */
export function workspaceMessageStates(
  messages: readonly HistoryMessage[],
  busy: boolean,
): WorkspaceMessageState[] {
  const states: WorkspaceMessageState[] = []
  let remaining = messages.reduce((count, message) => count + Number(message.role === 'user'), 0)
  for (let start = 0; start < messages.length;) {
    let end = start + 1
    while (end < messages.length && messages[end]!.role !== 'user') end++
    const hasQuestion = messages[start]!.role === 'user'
    let lastAnswer = -1
    for (let index = start; index < end; index++) {
      if (messages[index]!.role === 'assistant' && messages[index]!.text.trim()) lastAnswer = index
    }
    for (let index = start; index < end; index++) {
      const user = messages[index]!.role === 'user'
      states.push({
        showActions:
          user || (index === lastAnswer && !(busy && hasQuestion && end === messages.length)),
        exchangeActions: !user || lastAnswer < 0,
        deleteCount: hasQuestion ? remaining : Number(messages.at(-1)?.role === 'user'),
      })
    }
    if (hasQuestion) remaining--
    start = end
  }
  return states
}
