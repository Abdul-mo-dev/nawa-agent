import type { ActivityStatus } from './directory-activity'

export interface ScheduleInput {
  id?: string
  title: string
  chatId: string
  prompt: string
  frequency: 'once' | 'daily' | 'weekly'
  /** Local wall time, as entered in a datetime-local control. */
  start: string
}

export interface ScheduledTask extends ScheduleInput {
  id: string
  enabled: boolean
  nextRun: number | null
  chatTitle: string
  cwd: string
  modelId: string
  unavailable: boolean
  runs: { startedAt: number; status: ActivityStatus; error?: string | null }[]
}

export function localMinute(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    date.getFullYear() +
    '-' +
    pad(date.getMonth() + 1) +
    '-' +
    pad(date.getDate()) +
    'T' +
    pad(date.getHours()) +
    ':' +
    pad(date.getMinutes())
  )
}

/** Skip missed repeats while retaining local clock time across DST changes. */
export function nextOccurrence(
  { start, frequency }: Pick<ScheduleInput, 'start' | 'frequency'>,
  after: number,
): number | null {
  const first = new Date(start)
  if (!Number.isFinite(first.getTime()) || localMinute(first) !== start)
    throw new Error('Choose a valid local date and time.')
  if (first.getTime() > after) return first.getTime()
  if (frequency === 'once') return null
  const days = frequency === 'weekly' ? 7 : 1
  const periods = Math.max(1, Math.floor((after - first.getTime()) / (days * 86_400_000)))
  const candidate = new Date(first)
  candidate.setDate(first.getDate() + periods * days)
  if (candidate.getTime() <= after) {
    candidate.setTime(first.getTime())
    candidate.setDate(first.getDate() + (periods + 1) * days)
  }
  return candidate.getTime()
}
