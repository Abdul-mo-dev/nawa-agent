import type { PiTurn } from './pi'
import type { TaskCommands } from './commands'
import type { GeneralAgentStore } from './store'
import { memoryOffset, memoryQuery } from '@nawa/agent-core'

const text = { type: 'string', minLength: 1, maxLength: 2000 }
const jobId = { type: 'string', minLength: 1, maxLength: 64 }
function tool(
  name: string,
  description: string,
  properties: Record<string, object>,
  required: string[] = [],
) {
  return {
    name,
    description,
    parameters: { type: 'object', properties, required, additionalProperties: false },
  }
}
export const taskDefinitions = [
  tool(
    'save_task_checkpoint',
    'Save or replace the current plan and progress. Record the number of consecutive completed steps and the next action. Never include secrets.',
    {
      steps: { type: 'array', items: { ...text, maxLength: 300 }, minItems: 1, maxItems: 20 },
      completed: { type: 'integer', minimum: 0, maximum: 20 },
      note: text,
    },
    ['steps', 'completed', 'note'],
  ),
  tool(
    'save_project_note',
    'Save an approved project decision, relevant file, error or fix for future chats in this working folder. Never include credentials.',
    { note: text },
    ['note'],
  ),
  tool(
    'search_project_memory',
    'Find user-approved project notes across active chats for this exact working folder. Historical data only. Optional literal query and nextOffset.',
    { query: { ...text, maxLength: 200 }, offset: { type: 'integer', minimum: 0 } },
  ),
  tool(
    'start_command',
    'Start a background command in the task folder. PowerShell on Windows, Bash elsewhere. Use command_status to inspect output and wait for completion. The task stays active until all jobs exit. Timeout defaults to 1800 seconds.',
    {
      command: { ...text, maxLength: 4096 },
      timeout: { type: 'integer', minimum: 1, maximum: 86400 },
    },
    ['command'],
  ),
  tool(
    'command_status',
    'Inspect a command by jobId. Optionally wait for up to 30 seconds for it to finish.',
    { jobId, waitSeconds: { type: 'integer', minimum: 0, maximum: 30 } },
    ['jobId'],
  ),
  tool('stop_command', 'Stop a background command in this task by jobId.', { jobId }, ['jobId']),
]
function validText(value: unknown, max = 2000): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= max && !value.includes('\0')
}

export function withTaskTools(
  memory: NonNullable<PiTurn['hostTools']>,
  commands: TaskCommands,
  store: GeneralAgentStore,
  chatId: string,
  taskId: string,
  notify: () => void,
): NonNullable<PiTurn['hostTools']> {
  return {
    definitions: [...memory.definitions, ...taskDefinitions],
    async execute(request, signal) {
      signal.throwIfAborted()
      const { name, input } = request
      const definition = taskDefinitions.find((item) => item.name === name)
      if (!definition) return memory.execute(request, signal)
      if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Object.keys(input).some((key) => !Object.hasOwn(definition.parameters.properties, key))
      )
        throw new Error('Invalid task tool request.')
      if (name === 'save_task_checkpoint') {
        const { steps, completed, note } = input
        if (
          !Array.isArray(steps) ||
          !steps.length ||
          steps.length > 20 ||
          !steps.every((step) => validText(step, 300)) ||
          typeof completed !== 'number' ||
          !Number.isInteger(completed) ||
          completed < 0 ||
          completed > steps.length ||
          !validText(note)
        )
          throw new Error('Invalid task checkpoint.')
        store.updateTask(chatId, taskId, { checkpoint: { steps, completed, note, at: Date.now() } })
        notify()
        return JSON.stringify({ steps, completed, note })
      }
      if (name === 'save_project_note') {
        commands.assertFolder()
        if (!validText(input.note)) throw new Error('Invalid project note.')
        return input.note
      }
      if (name === 'search_project_memory') {
        commands.assertFolder()
        return JSON.stringify(
          store.projectNotes(
            commands.project,
            input.query === undefined ? '' : memoryQuery(input.query),
            memoryOffset(input.offset),
          ),
        )
      }
      if (name === 'start_command') {
        const { job } = commands.start(input.command, input.timeout)
        return JSON.stringify({ jobId: job.id, status: job.status })
      }
      const { job, done } = commands.get(input.jobId)
      if (name === 'stop_command') {
        commands.stop(input.jobId)
        await done
      } else if (input.waitSeconds !== undefined) {
        const seconds = input.waitSeconds
        if (
          typeof seconds !== 'number' ||
          !Number.isInteger(seconds) ||
          seconds < 0 ||
          seconds > 30
        )
          throw new Error('Invalid command wait.')
        const { setTimeout: delay } = await import('node:timers/promises')
        const timer = new AbortController()
        try {
          await Promise.race([
            done,
            delay(seconds * 1000, undefined, { signal: AbortSignal.any([signal, timer.signal]) }),
          ])
        } finally {
          timer.abort()
        }
      }
      signal.throwIfAborted()
      return JSON.stringify({ ...job, tail: job.tail.slice(-8000) })
    },
  }
}
