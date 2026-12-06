// Modified for Nawa: product branding and upgrade compatibility.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cliErrorMessage,
  createCliRunner,
  MAX_CLI_OUTPUT_BYTES,
} from '../../src/main/mcp/cli-runner'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { force: true, recursive: true })
})
function script(body: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'nawa-cli-runner-'))
  directories.push(dir)
  const file = join(dir, 'child.js')
  writeFileSync(file, body)
  return file
}

describe('createCliRunner output cap', () => {
  it('kills a flooding child and bounds the buffered output', async () => {
    const runner = createCliRunner({
      executable: process.execPath,
      entry: script(
        `process.stdout.write('x'.repeat(${MAX_CLI_OUTPUT_BYTES + 1024 * 1024})); setInterval(() => {}, 1000)`,
      ),
    })
    const start = Date.now()
    const outcome = await runner.run(['ignored-arg'], { timeoutMs: 60_000 })
    expect(Date.now() - start).toBeLessThan(60_000)
    expect(outcome.ok).toBe(false)
    expect(outcome.stdout.length + outcome.stderr.length).toBeLessThanOrEqual(
      MAX_CLI_OUTPUT_BYTES + 2000,
    )
    expect(outcome.stderr).toContain('CLI output exceeded its safety limit.')
    expect(cliErrorMessage(outcome)).toContain('Nawa failed')
  }, 60_000)

  it('passes normal runs through uncapped', async () => {
    const runner = createCliRunner({
      executable: process.execPath,
      entry: script(`console.log(JSON.stringify({ status: 'ok', command: 'x', summary: 'fine' }))`),
    })
    const outcome = await runner.run(['ignored-arg'])
    expect(outcome.ok).toBe(true)
    expect(outcome.json).toMatchObject({ status: 'ok' })
  }, 30_000)

  it('does not resolve cancellation until the native child has exited', async () => {
    const entry = script(
      "require('node:fs').writeFileSync(process.argv[2], String(process.pid)); setInterval(() => {}, 1000)",
    )
    const pidPath = join(dirname(entry), 'child.pid')
    const stop = new AbortController()
    const runner = createCliRunner({ executable: process.execPath, entry })
    const running = runner.run([pidPath], { signal: stop.signal })
    await vi.waitFor(() => expect(existsSync(pidPath)).toBe(true))
    const pid = Number(readFileSync(pidPath, 'utf8'))
    stop.abort()
    const result = await running
    expect(result.ok).toBe(false)
    expect(result.stderr).toContain('cancelled')
    expect(() => process.kill(pid, 0)).toThrow()
  })
})
