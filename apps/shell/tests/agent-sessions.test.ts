import { expect, it } from 'vitest'
import { activeSession } from '../src/renderer/src/navigation/agent-sessions'
import type { AgentChatSummary } from '../src/shared/general-agent-api'

const session = (id: string, runState?: AgentChatSummary['runState']): AgentChatSummary => ({
  id,
  title: id,
  cwd: '/work/' + id,
  modelId: 'local',
  updatedAt: 1,
  runState,
})

it('surfaces the most actionable active conversation first', () => {
  const waiting = activeSession([
    session('saving', 'saving'),
    session('running', 'running'),
    session('save-failed', 'save-failed'),
    session('waiting', 'waiting'),
  ])
  expect(waiting?.id).toBe('waiting')
  expect(activeSession([session('running', 'running'), session('saving', 'saving')])?.id).toBe(
    'saving',
  )
  expect(activeSession([session('running', 'running')])?.id).toBe('running')
  expect(activeSession([session('idle')])).toBeUndefined()
})
