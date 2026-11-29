// Modified for Nawa: use OS lifetime peak counters for native-process memory on Windows and Linux.
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'

export interface ProcessMemory {
  readonly kind: 'peak-working-set' | 'peak-rss' | 'resident-sample'
  readonly bytes: number
}
export async function readProcessMemory(pid: number): Promise<ProcessMemory | null> {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('Invalid process identifier.')
  try {
    if (process.platform === 'win32') {
      const { stdout } = await promisify(execFile)(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid}).PeakWorkingSet64`],
        { windowsHide: true, timeout: 10_000, maxBuffer: 8_192 },
      )
      const bytes = Number(stdout.trim())
      return Number.isFinite(bytes) && bytes > 0 ? { kind: 'peak-working-set', bytes } : null
    }
    if (process.platform === 'linux') {
      const status = await readFile(`/proc/${pid}/status`, 'utf8')
      const bytes = Number(/^VmHWM:\s+(\d+) kB/m.exec(status)?.[1]) * 1024
      return Number.isFinite(bytes) && bytes > 0 ? { kind: 'peak-rss', bytes } : null
    }
    const { stdout } = await promisify(execFile)('ps', ['-o', 'rss=', '-p', String(pid)], {
      timeout: 10_000,
      maxBuffer: 8_192,
    })
    const bytes = Number(stdout.trim()) * 1024
    return Number.isFinite(bytes) && bytes > 0 ? { kind: 'resident-sample', bytes } : null
  } catch {
    return null
  }
}
