import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rm, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { PDFDocument } from 'pdf-lib'
import { solidPng } from '@nawa/pptx-engine'
import type { AgentToolCall } from '@nawa/agent-core'
import type { CliRunner } from '../mcp/cli-runner'
import { decodeCapabilities, engineWriters } from '../../shared/agent-capabilities'
import type { FileTest, FileTestResult } from '../../shared/specialist'
import { fileEngines } from './file-engines'

/** One private, short-lived test directory per trusted desktop document. */
export class FileTestSession {
  private active?: {
    id: string
    directory: string
    controller: AbortController
    engines: ReturnType<typeof fileEngines>
    running?: Promise<FileTestResult>
  }
  private generation = 0
  constructor(private readonly cli?: CliRunner) {}

  async close(id?: unknown) {
    if (id !== undefined && this.active?.id !== id) return
    this.generation++
    const session = this.active
    this.active = undefined
    if (!session) return
    session.controller.abort()
    await session.running?.catch(() => {})
    await rm(session.directory, { recursive: true, force: true })
  }

  async start(raw: unknown): Promise<FileTest> {
    const caps = decodeCapabilities(raw)
    const cleanup = this.close()
    const generation = this.generation
    await cleanup
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'nawa-file-test-')))
    try {
      const pdf = await PDFDocument.create()
      for (const label of ['First page', 'Second page']) pdf.addPage().drawText(label)
      await writeFile(join(directory, 'sample.pdf'), await pdf.save())
      await writeFile(join(directory, 'sample.png'), solidPng(400, 200, [40, 100, 170]))
      await writeFile(
        join(directory, 'sales.csv'),
        'Month,Sales\nJanuary,120\nFebruary,180\nMarch,210\n',
      )
      await writeFile(
        join(directory, 'notes.md'),
        '# Project notes\n\nThe team shipped three releases in March.\n',
      )
      const id = randomUUID()
      const files = await readdir(directory)
      const engines = fileEngines(directory, this.cli, caps, true)
      if (generation !== this.generation) throw new Error('File test closed.')
      this.active = { id, directory, controller: new AbortController(), engines }
      return {
        id,
        files,
        tools: engines.definitions.map(({ name, description, parameters }) => ({
          name,
          description,
          inputSchema: parameters as Record<string, unknown>,
        })),
      }
    } catch (error) {
      await rm(directory, { recursive: true, force: true })
      throw error
    }
  }

  async approve(id: unknown, raw: unknown): Promise<FileTestResult> {
    const session = this.active
    if (!session || id !== session.id || session.running)
      throw new Error('File test unavailable or busy.')
    const call = raw as AgentToolCall
    if (
      !call ||
      typeof call.name !== 'string' ||
      !call.input ||
      typeof call.input !== 'object' ||
      JSON.stringify(call.input).length > 120000
    )
      throw new Error('Invalid file test call.')
    const signal = session.controller.signal
    const execute = async () => {
      if ((await readdir(session.directory)).length >= 20 && engineWriters.includes(call.name))
        throw new Error('Clear the test before generating more files.')
      const output = await session.engines.execute(
        { id: randomUUID(), name: call.name, input: call.input },
        signal,
      )
      if (typeof output !== 'string') throw new Error('Unexpected tool response.')
      const files = await readdir(session.directory)
      let preview: string | undefined
      if (engineWriters.includes(call.name)) {
        const path = JSON.parse(output).path
        try {
          // Display only. The model receives the receipt and must request approval to read content.
          const result = await fileEngines(session.directory, this.cli, undefined, true).execute(
            { id: randomUUID(), name: 'file_read', input: { path } },
            signal,
          )
          preview = JSON.parse(String(result)).text.slice(0, 8000)
        } catch {
          preview = output
        }
      }
      signal.throwIfAborted()
      return { output, files, preview }
    }
    session.running = execute()
    try {
      return await session.running
    } finally {
      session.running = undefined
    }
  }
}
