import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { CommandJob } from '../../shared/general-agent-api'

/** A grant applies to the directory object selected at send time, not a replacement at the same path. */
export function projectIdentity(cwd: string) {
  const root = realpathSync.native(cwd)
  const info = statSync(root, { bigint: true })
  if (!info.isDirectory()) throw new Error('Task folder unavailable.')
  return JSON.stringify([root, String(info.dev), String(info.ino)])
}

function terminate(child: ChildProcess) {
  if (!child.pid) return
  const fallback = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  if (process.platform === 'win32') {
    if (child.exitCode !== null || child.signalCode !== null) return
    execFile(
      join(process.env.SystemRoot ?? 'C:/Windows', 'System32/taskkill.exe'),
      ['/pid', String(child.pid), '/t', '/f'],
      { windowsHide: true, timeout: 5000 },
      (error) => {
        if (error) fallback()
      },
    )
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      fallback()
    }
  }
}

type Running = {
  job: CommandJob
  done: Promise<CommandJob>
  cancel: (status: 'cancelled' | 'timeout') => void
}
const logSize = 64000
export class TaskCommands {
  private readonly jobs = new Map<string, Running>()
  readonly project: string
  constructor(
    private readonly cwd: string,
    private readonly signal: AbortSignal,
    private readonly changed: (job: CommandJob) => void,
    private readonly failed: (error: unknown) => void,
  ) {
    this.project = projectIdentity(cwd)
  }
  assertFolder() {
    if (projectIdentity(this.cwd) !== this.project)
      throw new Error('Task folder changed. Start a new task.')
  }
  live() {
    return [...this.jobs.values()]
      .filter(({ job }) => job.status === 'running')
      .map(({ job }) => ({ ...job, tail: job.tail.slice(-2000) }))
  }
  get(id: unknown) {
    const entry = typeof id === 'string' ? this.jobs.get(id) : undefined
    if (!entry) throw new Error('Command does not belong to this task.')
    return entry
  }
  stop(id: unknown) {
    this.get(id).cancel('cancelled')
  }
  async drain(cancel = false) {
    if (cancel) for (const entry of this.jobs.values()) entry.cancel('cancelled')
    await Promise.all([...this.jobs.values()].map((entry) => entry.done))
  }
  start(command: unknown, seconds: unknown = 1800) {
    this.signal.throwIfAborted()
    this.assertFolder()
    if (
      typeof command !== 'string' ||
      !command.trim() ||
      command.length > 4096 ||
      command.includes('\0') ||
      typeof seconds !== 'number' ||
      !Number.isInteger(seconds) ||
      seconds < 1 ||
      seconds > 86400
    )
      throw new Error('Provide a command and a timeout of 1 to 86400 seconds.')
    if (this.live().length >= 3 || this.jobs.size >= 64)
      throw new Error('Command limit reached for this task.')
    const job: CommandJob = {
      id: randomUUID(),
      command,
      startedAt: Date.now(),
      status: 'running',
      exitCode: null,
      tail: '',
    }
    this.changed(job)
    const win = process.platform === 'win32'
    const shell = win
      ? join(
          process.env.SystemRoot ?? 'C:/Windows',
          'System32/WindowsPowerShell/v1.0/powershell.exe',
        )
      : '/bin/bash'
    const args = win
      ? ['-NoProfile', '-NonInteractive', '-Command', command]
      : ['--noprofile', '--norc', '-c', command]
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) => name.toUpperCase() !== 'NAWA_GOOGLE_CLIENT_SECRET',
      ),
    )
    const child = spawn(shell, args, {
      cwd: this.cwd,
      env,
      windowsHide: true,
      detached: !win,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let resolve!: (job: CommandJob) => void
    const done = new Promise<CommandJob>((finish) => {
      resolve = finish
    })
    let ended: 'cancelled' | 'timeout' | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const publish = () => {
      timer = undefined
      try {
        this.changed(job)
      } catch (error) {
        this.failed(error)
      }
    }
    const write = (data: string) => {
      const output = job.tail + data
      job.tail =
        output.length > logSize
          ? '[Earlier output omitted]\n' + output.slice(-logSize + 32)
          : output
      timer ??= setTimeout(publish, 500)
    }
    const cancel = (reason: 'cancelled' | 'timeout') => {
      if (ended || job.status !== 'running') return
      ended = reason
      terminate(child)
      // Detached descendants may keep inherited pipes open after the shell exits.
      child.stdout.destroy()
      child.stderr.destroy()
    }
    const abort = () => cancel('cancelled')
    this.signal.addEventListener('abort', abort, { once: true })
    const deadline = setTimeout(() => cancel('timeout'), seconds * 1000)
    child.stdout.setEncoding('utf8').on('data', write)
    child.stderr.setEncoding('utf8').on('data', write)
    child.on('error', (error) => write(error.message))
    child.once('close', (code) => {
      clearTimeout(deadline)
      clearTimeout(timer)
      this.signal.removeEventListener('abort', abort)
      job.exitCode = code
      job.status = ended ?? (code === 0 ? 'completed' : 'failed')
      publish()
      resolve(job)
    })
    const entry = { job, done, cancel }
    this.jobs.set(job.id, entry)
    if (this.signal.aborted) abort()
    return entry
  }
}
