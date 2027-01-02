import { computerDelegation, type ComputerHost } from './computer-delegation'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { runPiTurn, type PiTurn } from './pi'

type HostTools = NonNullable<PiTurn['hostTools']>
const readRoles = ['research', 'coding', 'analysis', 'documents'] as const
export const DELEGATE_TASK = 'delegate_task'

/** Only General Agent may delegate input. Read specialists keep their original tool set. */
export function createDelegationTools(
  turn: PiTurn,
  parent: HostTools,
  computerHost?: ComputerHost,
): HostTools {
  const servers = turn.mcpServers?.filter((s) => s.computer) ?? []
  const computerEnabled =
    !!computerHost && !turn.context?.capabilities && !turn.specialist && servers.length > 0
  const roles: string[] = computerEnabled ? [...readRoles, 'computer'] : [...readRoles]
  let count = 0
  return {
    definitions: [
      {
        name: DELEGATE_TASK,
        description:
          'Delegate research, coding review, analysis or document drafting to a read-only specialist. Provide only necessary context. Up to three specialists per task.' +
          (computerEnabled
            ? ' Use role computer to perform a requested browser or desktop task with approved computer tools. The task harness retains approvals and action limits. No recursive delegation.'
            : ''),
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
        typeof role !== 'string' ||
        !roles.includes(role) ||
        typeof task !== 'string' ||
        !task.trim() ||
        task.length > 3000 ||
        (context !== undefined && (typeof context !== 'string' || context.length > 20_000))
      )
        throw new Error('Invalid specialist task.')
      const remaining = turn.taskBudget
        ? Atomics.sub(turn.taskBudget.specialists, 0, 1)
        : 3 - count++
      if (remaining <= 0) throw new Error('This task has reached its three-specialist limit.')
      const specialist = role as NonNullable<PiTurn['specialist']>
      const computer =
        specialist === 'computer' && computerHost
          ? computerDelegation(computerHost, servers)
          : undefined
      const prefix = `specialist-${randomUUID()}:`
      const sessionDir = join(turn.sessionDir, 'specialists', prefix.slice(0, -1))
      const permitted = new Set([
        'read_in_scope',
        'list_in_scope',
        ...(specialist === 'research' ? ['web_search', 'web_search_detail', 'web_fetch'] : []),
      ])
      const definitions =
        computer?.tools.definitions ?? parent.definitions.filter((tool) => permitted.has(tool.name))
      const available = new Set(definitions.map((tool) => tool.name))
      const lifetime = AbortSignal.any([
        signal,
        turn.signal,
        ...(computer ? [] : [AbortSignal.timeout(90_000)]),
      ])
      await mkdir(sessionDir, { recursive: true })
      lifetime.throwIfAborted()
      let text = ''
      computer?.reset()
      try {
        await runPiTurn({
          cwd: turn.cwd,
          sessionDir,
          specialist,
          taskBudget: turn.taskBudget,
          onUsage: turn.onUsage,
          model: computer ? (turn.computerModel ?? turn.model) : { ...turn.model, requestLimit: 6 },
          mcpServers: computer ? servers : undefined,
          prompt: JSON.stringify({ task, referenceContext: context ?? '' }),
          signal: lifetime,
          approve: (call) => {
            if (!available.has(call.name) || (computer && !computer.accepts(call)))
              return Promise.resolve(false)
            const request = { ...call, id: prefix + call.id }
            return computer
              ? turn.approve(request, lifetime, 'computer')
              : turn.approve(request, lifetime)
          },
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
              return (computer?.tools ?? parent).execute(
                { ...call, id: prefix + call.id },
                toolSignal,
              )
            },
          },
        })
      } finally {
        computer?.reset()
      }
      lifetime.throwIfAborted()
      if (!text.trim()) throw new Error('Specialist returned no findings.')
      return JSON.stringify({ role: specialist, findings: text, verification: 'review-required' })
    },
  }
}
