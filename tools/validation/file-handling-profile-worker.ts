// Modified for Nawa: isolated extraction/native-engine memory and event-loop measurements.
import { readFile } from 'node:fs/promises'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { readProcessMemory } from '../../apps/sheets/scripts/process-memory'
import { resolve } from 'node:path'
import { xlsxToText } from '../../packages/file-parse/src/xlsx'
import { XlsxSidecarClient } from '../../apps/sheets/src/main/xlsx-sidecar-client'

async function main(): Promise<void> {
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
  const [file, mode] = process.argv.slice(2)
  if (!file || !['index', 'attachment', 'native'].includes(mode ?? ''))
    throw new Error('Pass a workbook path and index/attachment/native mode.')
  const source = await readFile(file)
  const reader = process.env.NAWA_PROFILE_XLSX_READER
    ? ((await import(pathToFileURL(resolve(process.env.NAWA_PROFILE_XLSX_READER)).href))
        .xlsxToText as typeof xlsxToText)
    : xlsxToText
  const delay = monitorEventLoopDelay({ resolution: 10 })
  delay.enable()
  await wait(30)
  const baseline = process.memoryUsage().rss
  const started = performance.now()
  let textChars: number | undefined
  let outputSha256: string | undefined
  let sidecarMemory: { kind: string; bytes: number } | null = null
  let nativeTiming:
    { openMs: number; firstViewportMs: number; indexMs: number; cells: number } | undefined
  if (mode === 'native') {
    const executable = process.platform === 'win32' ? 'xlsx-sidecar.exe' : 'xlsx-sidecar'
    const client = new XlsxSidecarClient(
      resolve('apps/sheets/native/xlsx-engine/target/release', executable),
    )
    let id: string | undefined
    try {
      const opened = await client.open(resolve(file))
      id = opened.sessionId
      const openedAt = performance.now()
      const sheet = opened.sheets[0]!
      const viewportAt = performance.now()
      const first = await client.readRange({
        sessionId: id,
        sheetId: sheet.id,
        range: {
          startRow: 0,
          endRow: Math.min(99, sheet.rowCount - 1),
          startColumn: 0,
          endColumn: Math.min(9, sheet.columnCount - 1),
        },
      })
      const viewportMs = performance.now() - viewportAt
      const indexAt = performance.now()
      for (let attempt = 0; attempt < 600; attempt++) {
        const bottom = await client.readRange({
          sessionId: id,
          sheetId: sheet.id,
          range: {
            startRow: sheet.rowCount - 1,
            endRow: sheet.rowCount - 1,
            startColumn: 0,
            endColumn: Math.min(9, sheet.columnCount - 1),
          },
        })
        if (bottom.indexingComplete || (bottom.indexedThroughRow ?? -1) >= sheet.rowCount - 1) break
        if (attempt === 599) throw new Error('Native indexing timed out')
        await wait(10)
      }
      nativeTiming = {
        openMs: openedAt - started,
        firstViewportMs: viewportMs,
        indexMs: performance.now() - indexAt,
        cells: first.cells.length,
      }
      const pid = client.getProcessId()
      sidecarMemory = pid ? await readProcessMemory(pid) : null
      if (!sidecarMemory) throw new Error('Native peak-memory measurement was unavailable')
    } finally {
      if (id) await client.close(id).catch(() => undefined)
      client.stop()
    }
  } else {
    const text = await reader(source, mode === 'index' ? { maxChars: 2_000 } : {})
    outputSha256 = createHash('sha256').update(text).digest('hex')
    if (file.includes('shared-strings') && !text.includes('Shared entry 99999'))
      throw new Error('A high shared-string index was lost')
    if (
      mode === 'attachment' &&
      file.includes('worksheet-500k') &&
      !text.includes('Profile row 100000')
    )
      throw new Error('Full extraction lost the last row')
    textChars = text.length
    if (!text.includes('Profile row')) throw new Error('Profile extraction lost its marker')
  }
  const elapsedMs = performance.now() - started
  await wait(30)
  delay.disable()
  const peakBytes = process.resourceUsage().maxRSS * 1024
  process.stdout.write(
    JSON.stringify({
      mode,
      inputBytes: source.length,
      inputSha256: createHash('sha256').update(source).digest('hex'),
      implementation: process.env.NAWA_PROFILE_XLSX_READER ? 'baseline' : 'streamed',
      outputSha256,
      elapsedMs,
      baselineRssBytes: baseline,
      peakRssBytes: peakBytes,
      rssGrowthBytes: Math.max(0, peakBytes - baseline),
      eventLoopMaxDelayMs: Number(delay.max) / 1e6,
      textChars,
      sidecarMemory,
      nativeTiming,
    }) + '\n',
  )
}
void main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
