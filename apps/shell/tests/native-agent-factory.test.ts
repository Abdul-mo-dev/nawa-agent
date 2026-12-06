import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { configureMcpRuntime, createAgentNativeTools } from '../src/main/mcp/app-mcp'
import type { CliRunner } from '../src/main/mcp/cli-runner'

const directories: string[] = []
afterEach(() => {
  for (const path of directories.splice(0)) rmSync(path, { force: true, recursive: true })
})

it('constructs the production native factory and dispatches an approved creation to the existing CLI implementation', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'nawa-native-factory-'))
  directories.push(folder)
  const output = join(folder, 'report.docx')
  const run = vi.fn<CliRunner['run']>(async () => ({
    ok: true,
    code: 0,
    stdout: '',
    stderr: '',
    json: { status: 'ok', command: 'create', summary: 'Created', output_path: output },
  }))
  configureMcpRuntime({
    version: 'test',
    defaultSaveDir: () => folder,
    openPath: () => false,
    cliRunner: { run },
  })
  const tools = createAgentNativeTools(folder, new AbortController().signal)!
  expect(tools.definitions.some((tool) => tool.name === 'create_docx')).toBe(true)
  const result = await tools.execute(
    {
      id: 'call',
      name: 'create_docx',
      input: { title: 'Report', content: '# Report', path: output },
    },
    new AbortController().signal,
  )
  expect(JSON.parse(String(result))).toMatchObject({ path: output, summary: 'Created' })
  expect(run.mock.calls[0][0]).toEqual(
    expect.arrayContaining(['create', '--type', 'docx', '--out', output]),
  )
})

it('binds the host invocation lifetime to the production CLI adapter even when the outer turn is still live', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'nawa-native-cancel-'))
  directories.push(folder)
  const outer = new AbortController(),
    host = new AbortController()
  let captured: AbortSignal | undefined
  const run = vi.fn<CliRunner['run']>(
    (_args, options) =>
      new Promise((resolve) => {
        captured = options?.signal
        captured!.addEventListener(
          'abort',
          () => resolve({ ok: false, code: -1, stdout: '', stderr: 'Nawa cancelled' }),
          { once: true },
        )
      }),
  )
  configureMcpRuntime({
    version: 'test',
    defaultSaveDir: () => folder,
    openPath: () => false,
    cliRunner: { run },
  })
  const tools = createAgentNativeTools(folder, outer.signal)!
  const pending = expect(
    tools.execute(
      {
        id: 'call',
        name: 'create_docx',
        input: { title: 'Report', content: '# Report', path: join(folder, 'report.docx') },
      },
      host.signal,
    ),
  ).rejects.toThrow('cancelled')
  await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
  host.abort()
  expect(outer.signal.aborted).toBe(false)
  expect(captured?.aborted).toBe(true)
  await pending
})
