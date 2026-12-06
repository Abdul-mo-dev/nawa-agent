import { expect, it } from 'vitest'
import { isFinalAnswer, questionIndex, turnEnd } from '@nawa/ui'
import type { HistoryMessage } from '../src/shared/conversation-api'
import { workspaceMessageStates } from '../src/renderer/src/chat/workspace-message-state'

it('keeps turn action semantics for partial replies, receipts, old history and active turns', () => {
  const sequences = [
    [],
    ['q'],
    ['a'],
    ['q', 'a'],
    ['a', 'q'],
    ['q', 'a', 'empty'],
    ['q', 'empty', 'a', 'a', 'empty', 'q', 'empty'],
    ['a', 'empty', 'q', 'a', 'q'],
  ]
  for (const sequence of sequences)
    for (const busy of [false, true]) {
      const messages: HistoryMessage[] = sequence.map((value, index) => ({
        id: String(index),
        createdAt: index,
        role: value === 'q' ? 'user' : 'assistant',
        text: value === 'empty' ? '  ' : value,
      }))
      const expected = messages.map((message, index) => ({
        showActions:
          message.role === 'user' ||
          (isFinalAnswer(messages, index) &&
            !(busy && turnEnd(messages, index) === messages.length)),
        exchangeActions:
          message.role === 'assistant' ||
          !messages
            .slice(index + 1, turnEnd(messages, index))
            .some((item) => item.role === 'assistant' && !!item.text.trim()),
        deleteCount: messages
          .slice(questionIndex(messages, index))
          .filter((item) => item.role === 'user').length,
      }))
      expect(workspaceMessageStates(messages, busy)).toEqual(expected)
    }
})
