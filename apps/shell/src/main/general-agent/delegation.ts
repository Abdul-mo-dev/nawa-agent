import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { runPiTurn, type PiTurn } from './pi'

type HostTools = NonNullable<PiTurn['hostTools']>
const roles = ['research', 'coding', 'analysis', 'documents'] as const
export const DELEGATE_TASK = 'delegate_task'

/** Specialists have their own short Pi session and only a read-only subset of the parent's tools. */
export function createDelegationTools(turn: PiTurn, parent: HostTools): HostTools {
  let count = 0
  return {
    definitions: [
      {
        name: DELEGATE_TASK,
        description:
          'Delegate a focused research, coding review, analysis or document drafting subtask to a separate specialist. Provide the necessary reference context. The specialist can return findings or proposed content but cannot execute commands, edit files, or delegate further. Its available reads retain the task approval policy. Up to three specialists per task.',
        parameters: {
          type: 'object',
          properties: {
            role: { type: 'string', enum: roles },
            task: { type: 'string', minLength: 1, maxLength: 3000 },
            context: { type: 'string', maxLength: 20_000 },
          },
          required: ['role', 'task'],
          additionalProperties: false,
        },
      },
    ],
    async execute(request, signal) {
      signal.throwIfAborted()
      const { role, task, context } = request.input
      if (
        request.name !== DELEGATE_TASK ||
        !roles.includes(role as (typeof roles)[number]) ||
        typeof task !== 'string' ||
        !task.trim() ||
        task.length > 3000 ||
        (context !== undefined && (typeof context !== 'string' || context.length > 20_000))
      )
        throw new Error('Invalid specialist task.')
      if (count >= 3) throw new Error('This task has reached its three-specialist limit.')
      count++
      const specialist = role as (typeof roles)[number]
      const prefix = `specialist-${randomUUID()}:`
      const sessionDir = join(turn.sessionDir, 'specialists', prefix.slice(0, -1))
      const permitted = new Set([
        'read_in_scope',
        'list_in_scope',
        ...(specialist === 'research' ? ['web_search', 'web_fetch'] : []),
      ])
      const definitions = parent.definitions.filter((tool) => permitted.has(tool.name))
      const available = new Set(definitions.map((tool) => tool.name))
      const lifetime = AbortSignal.any([signal, turn.signal, AbortSignal.timeout(90_000)])
      await mkdir(sessionDir, { recursive: true })
      lifetime.throwIfAborted()
      let text = ''
      await runPiTurn({
        cwd: turn.cwd,
        sessionDir,
        specialist,
        model: { ...turn.model, requestLimit: 6 },
        prompt: JSON.stringify({ task, referenceContext: context ?? '' }),
        signal: lifetime,
        approve: (call) =>
          available.has(call.name)
            ? turn.approve({ ...call, id: prefix + call.id }, lifetime)
            : Promise.resolve(false),
        onText: (delta) => {
          text += delta
          if (text.length > 60_000)
            throw new Error('Specialist output exceeds the 60,000-character limit.')
        },
        onTool: (event) => turn.onTool({ ...event, id: prefix + event.id }),
        onModel: (event) =>
          turn.onModel?.({
            ...event,
            id: prefix + event.id,
            ...(event.retry ? { retry: { ...event.retry, of: prefix + event.retry.of } } : {}),
          }),
        hostTools: {
          definitions,
          execute: (call, toolSignal) => {
            if (!available.has(call.name))
              throw new Error('Specialist tool is outside the delegated capability set.')
            return parent.execute({ ...call, id: prefix + call.id }, toolSignal)
          },
        },
      })
      lifetime.throwIfAborted()
      if (!text.trim()) throw new Error('Specialist returned no findings.')
      return JSON.stringify({ role: specialist, findings: text, verification: 'review-required' })
    },
  }
}
