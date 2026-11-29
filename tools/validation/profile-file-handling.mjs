// Modified for Nawa: reproducible large legitimate workbook and non-worksheet-part benchmarks.
import { spawn } from 'node:child_process'
import { access, mkdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cpus, totalmem } from 'node:os'
import JSZip from 'jszip'

const root = fileURLToPath(new URL('../../', import.meta.url))
const argumentsForProfile = process.argv.slice(2)
const enforceBudgets = argumentsForProfile.includes('--check')
const paths = argumentsForProfile.filter((argument) => argument !== '--check')
const output = resolve(paths[0] ?? join(root, '.task/file-handling-profile'))
await mkdir(output, { recursive: true })
const fixtures = resolve(paths[1] ?? join(output, 'fixtures'))
await mkdir(fixtures, { recursive: true })
async function fixture(name, { rows = 100_000, shared = 0, styles = 1 } = {}) {
  const path = join(fixtures, `${name}.xlsx`)
  try {
    await access(path)
    return path
  } catch {
    /* Generate only when the case does not exist. */
  }
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${shared ? '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' : ''}</Types>`,
  )
  zip.file(
    '_rels/.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  )
  zip.file(
    'xl/workbook.xml',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Profile" sheetId="1" r:id="rId1"/></sheets></workbook>',
  )
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${shared ? '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>' : ''}</Relationships>`,
  )
  const parts = []
  for (let r = 1; r <= rows; r++)
    parts.push(
      `<row r="${r}"><c r="A${r}" t="inlineStr"><is><t>Profile row ${r}</t></is></c><c r="B${r}"${shared ? ' t="s"' : ''}><v>${shared ? (r === 1 ? shared - 1 : r % shared) : r}</v></c><c r="C${r}"><v>${r * 2}</v></c><c r="D${r}"><v>${r * 3}</v></c><c r="E${r}"><v>${r * 4}</v></c></row>`,
    )
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:E${rows}"/><sheetData>${parts.join('')}</sheetData></worksheet>`,
  )
  if (shared)
    zip.file(
      'xl/sharedStrings.xml',
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${Array.from({ length: shared }, (_, i) => `<si><t>Shared entry ${i} ${'long text '.repeat(8)}</t></si>`).join('')}</sst>`,
    )
  zip.file(
    'xl/styles.xml',
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${styles}">${'<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>'.repeat(styles)}</cellXfs></styleSheet>`,
  )
  await writeFile(path, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
  return path
}
const cases = [
  {
    name: 'worksheet-500k-cells',
    path: await fixture('worksheet-500k-cells'),
    modes: ['index', 'attachment', 'native'],
  },
  {
    name: 'shared-strings-100k',
    path: await fixture('shared-strings-100k', { rows: 2_000, shared: 100_000 }),
    modes: ['index', 'attachment'],
  },
  {
    name: 'styles-100k',
    path: await fixture('styles-100k', { rows: 2_000, styles: 100_000 }),
    modes: ['index', 'attachment'],
  },
]
const report = {
  platform: process.platform,
  node: process.version,
  cpu: cpus()[0]?.model,
  totalMemoryBytes: totalmem(),
  generatedAt: new Date().toISOString(),
  results: [],
}
for (const item of cases)
  for (const mode of item.modes) {
    const result = await new Promise((done, fail) => {
      const child = spawn(
        process.execPath,
        [
          '--max-old-space-size=1536',
          join(root, 'node_modules/tsx/dist/cli.mjs'),
          join(root, 'tools/validation/file-handling-profile-worker.ts'),
          item.path,
          mode,
        ],
        { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
      )
      let stdout = '',
        stderr = ''
      const timeout = setTimeout(() => child.kill('SIGKILL'), 120_000)
      child.stdout.on('data', (chunk) => {
        stdout = (stdout + chunk).slice(-64_000)
      })
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk).slice(-8_000)
      })
      child.once('error', (error) => {
        clearTimeout(timeout)
        fail(error)
      })
      child.once('exit', (code, signal) => {
        clearTimeout(timeout)
        if (code !== 0)
          return fail(new Error(`${item.name}/${mode} failed (${code ?? signal}): ${stderr}`))
        try {
          done(JSON.parse(stdout.trim().split(/\r?\n/).at(-1)))
        } catch (error) {
          fail(error)
        }
      })
    })
    report.results.push({ fixture: item.name, ...result })
    await writeFile(join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n')
    console.log(
      `${item.name}/${mode}: ${result.elapsedMs.toFixed(0)} ms; peak ${(result.peakRssBytes / 1048576).toFixed(1)} MiB; event-loop delay ${result.eventLoopMaxDelayMs.toFixed(0)} ms`,
    )
  }
console.log(`Profile report: ${join(output, 'results.json')}`)

report.budgets = {
  maxNodePeakBytes: 384 * 1024 * 1024,
  maxNativePeakBytes: 384 * 1024 * 1024,
  maxEventLoopDelayMs: 250,
}
report.failures = []
for (const result of report.results) {
  const name = `${result.fixture}/${result.mode}`
  if (!(result.peakRssBytes > 0) || result.peakRssBytes > report.budgets.maxNodePeakBytes)
    report.failures.push(`${name}: Node peak memory exceeded or unavailable`)
  if (
    !Number.isFinite(result.eventLoopMaxDelayMs) ||
    result.eventLoopMaxDelayMs > report.budgets.maxEventLoopDelayMs
  )
    report.failures.push(`${name}: event-loop delay exceeded or unavailable`)
  if (
    result.mode === 'native' &&
    (!result.sidecarMemory ||
      result.sidecarMemory.kind === 'resident-sample' ||
      result.sidecarMemory.bytes > report.budgets.maxNativePeakBytes)
  )
    report.failures.push(`${name}: native lifetime peak memory exceeded or unavailable`)
}
await writeFile(join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n')
if (enforceBudgets && report.failures.length) throw new Error(report.failures.join('\n'))
