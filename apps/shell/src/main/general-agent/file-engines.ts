import { mkdtemp, rm, writeFile, readFile, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, delimiter } from 'node:path'
import { z } from 'zod'
import { PDFDocument } from 'pdf-lib'
import { allowedTool, type AgentCapability } from '../../shared/agent-capabilities'
import { artifactPath } from '../chat-artifacts'
import {
  authorizePath,
  exists,
  hashFile,
  publishFile,
  safeName,
  samePath,
} from '../directory-actions/file-safety'
import { cliErrorMessage, type CliRunner } from '../mcp/cli-runner'
import { checkArtifactFormat, readArtifactSnapshot } from './output-checks'
import { projectIdentity } from './commands'
import type { PiTurn } from './pi'

const path = z.string().min(1).max(4096)
const output = {
  path: path.describe(
    'Destination inside the task folder, including extension. Prefer a new filename.',
  ),
  overwrite: z
    .boolean()
    .optional()
    .describe('Only true when the user requests replacing the existing destination.'),
}
const content = z.string().max(100000)
const schemas = {
  file_read: z.strictObject({
    path,
    sheet: z.string().min(1).max(80).optional(),
    range: z
      .string()
      .regex(/^[A-Za-z0-9:-]+$/)
      .max(40)
      .optional(),
    offset: z.number().int().min(0).optional(),
  }),
  file_guide: z.strictObject({
    engine: z.enum(['word', 'excel', 'slides']),
    operation: z
      .string()
      .regex(/^[a-z][a-z0-9_]*$/)
      .max(80)
      .optional(),
  }),
  file_apply: z.strictObject({
    ...output,
    source: path.optional(),
    ops: z
      .string()
      .min(2)
      .max(100000)
      .describe('JSON array of Nawa operations. Use file_guide first.'),
    images: z.array(path).max(8).optional(),
  }),
  file_convert: z.strictObject({ ...output, source: path }),
  file_text: z.strictObject({ ...output, content }),
  compose_pdf: z.strictObject({
    ...output,
    parts: z
      .array(
        z.strictObject({
          source: path.optional(),
          text: z.string().min(1).max(3000).optional(),
          pages: z.array(z.number().int().positive()).min(1).max(250).optional(),
        }),
      )
      .min(1)
      .max(20),
  }),
}
type Name = keyof typeof schemas
const descriptions: Record<Name, string> = {
  file_read:
    'Read closed DOCX, XLSX (sheet, A1 range and formats), PPTX or PDF (page range 1-5), Markdown, text or CSV. Use offset to continue.',
  file_guide:
    'Inspect the operation index or a specific op schema before using file_apply. Includes formulas, formatting, charts, slide layouts and images.',
  file_apply:
    'Edit a closed DOCX, XLSX or PPTX into a new copy using Nawa operations. Omit source to start blank. For images, list local PNG/JPG files in images and use their basenames in the operations.',
  file_convert:
    'Convert by source and destination extension. Examples: CSV to XLSX, XLSX to CSV, Markdown to DOCX or HTML, DOCX to Markdown, Office to PDF, PDF to DOCX/XLSX/PPTX. Some conversions require the desktop renderer.',
  file_text:
    'Create a UTF-8 Markdown, text or CSV file. Use file_convert to produce an Office document.',
  compose_pdf:
    'Create a PDF from ordered parts. Each part supplies either text for a new page (Latin text, up to 45 lines of 75 characters) or a PDF source with optional 1-based page numbers to extract or merge. For rich text use file_convert.',
}
const formats: Record<string, AgentCapability> = {
  '.docx': 'word',
  '.xlsx': 'excel',
  '.pptx': 'slides',
  '.pdf': 'pdf',
}
const commands: Record<string, string> = {
  '.docx': 'docs',
  '.xlsx': 'sheet',
  '.pptx': 'slides',
  '.pdf': 'pdf',
}
const textTypes = ['.md', '.txt', '.csv', '.tsv', '.html']
const extension = (value: string) => extname(value).toLowerCase()

export function fileEngines(
  cwd: string,
  cli: CliRunner | undefined,
  caps?: readonly AgentCapability[],
  preview = false,
  listOpen?: () => Promise<readonly { filePath?: string }[]>,
): NonNullable<PiTurn['hostTools']> {
  const permitted = (key: AgentCapability) => !caps || caps.includes(key)
  const requireCap = (key: AgentCapability) => {
    if (!permitted(key)) throw new Error('Agent capability disabled: ' + key)
  }
  const domains = (['word', 'excel', 'slides'] as const).filter(permitted)
  const allowedFormats = Object.entries(formats)
    .filter(([, cap]) => permitted(cap))
    .map(([ext]) => ext)
    .join(', ')
  const officeRead = cli && allowedFormats
  const canUseSheet = cli && permitted('excel')
  const advertised = {
    ...schemas,
    file_read: canUseSheet
      ? schemas.file_read
      : schemas.file_read.omit({ sheet: true, range: true }),
    file_guide: domains.length
      ? schemas.file_guide.extend({ engine: z.enum(domains) })
      : schemas.file_guide,
  }
  const descriptionsForTask = {
    ...descriptions,
    file_read:
      'Read closed text files (Markdown, text, CSV, TSV, HTML)' +
      (officeRead ? ' and ' + allowedFormats : '') +
      (canUseSheet ? '. For XLSX specify sheet and A1 range' : '') +
      '. Use offset to continue.',
    file_guide: 'Inspect operation schemas for ' + domains.join(', ') + ' before file_apply.',
    file_apply:
      'Create or edit ' +
      domains.join(', ') +
      '. Omit source for a blank file. Use file_guide for operations. Supply local PNG/JPG files in images.',
    ...(caps && {
      file_convert:
        'Convert between permitted input and output formats. Respect enabled format capabilities. Text outputs require Write.',
    }),
    ...(!cli || !allowedTool(caps, 'file_convert')
      ? {
          file_text: 'Create a UTF-8 Markdown, text or CSV file.',
          compose_pdf: 'Create a PDF from text parts or permitted PDF sources.',
        }
      : {}),
  }
  const definitions = (Object.keys(schemas) as Name[])
    .filter(
      (name) =>
        allowedTool(caps, name) &&
        (cli || name === 'file_text' || name === 'compose_pdf' || name === 'file_read'),
    )
    .map((name) => ({
      name,
      description:
        descriptionsForTask[name] +
        (caps ? ' Enabled capabilities: ' + caps.join(', ') + '.' : '') +
        (preview ? ' Use bare filenames. Overwrite is disabled.' : ''),
      parameters: z.toJSONSchema(advertised[name], { io: 'input', target: 'draft-7' }),
    }))
  const resolve = (value: string) => {
    if (preview && !safeName(value)) throw new Error('Use a sample filename without folders.')
    return artifactPath({ base: cwd, roots: [cwd] }, value)
  }
  return {
    definitions,
    async execute({ name, input }, signal) {
      signal.throwIfAborted()
      if (!definitions.some((tool) => tool.name === name)) throw new Error('File tool unavailable.')
      const identity = projectIdentity(cwd)
      const stage = await realpath(await mkdtemp(join(tmpdir(), 'nawa-engine-')))
      const run = async (args: string[], stdin?: string) => {
        if (!cli || stage.includes(delimiter))
          throw new Error('The bundled file engine is unavailable.')
        signal.throwIfAborted()
        const result = await cli.run(args, {
          input: stdin,
          signal,
          cwd: stage,
          isolatedRoot: stage,
          maxOutputBytes: 8 * 1024 * 1024,
        })
        signal.throwIfAborted()
        if (!result.ok || result.json?.status !== 'ok')
          throw new Error(cliErrorMessage(result).slice(0, 2000))
        return result.json
      }
      let total = 0
      const source = async (value: string) => {
        requireCap('read')
        const file = resolve(value)
        const type = extension(file)
        if (formats[type]) requireCap(formats[type])
        else if (![...textTypes, '.png', '.jpg', '.jpeg'].includes(type))
          throw new Error('Unsupported input type.')
        const { bytes } = await readArtifactSnapshot(cwd, file, true, signal)
        if (!bytes || (total += bytes.length) > 48 * 1024 * 1024)
          throw new Error('Engine inputs are limited to 16 MiB each and 48 MiB combined.')
        return bytes
      }
      const stageSource = async (value: string) => {
        const file = join(stage, 'source' + extension(value))
        await writeFile(file, await source(value), { flag: 'wx' })
        return file
      }
      try {
        if (name === 'file_guide') {
          const { engine, operation } = schemas.file_guide.parse(input)
          requireCap(engine)
          const domain = { word: 'docs', excel: 'sheets', slides: 'slides' }[engine]
          const guide = await run(['guide', domain, operation ?? '--index'])
          return (operation ? JSON.stringify(guide.detail ?? guide.summary) : guide.summary).slice(
            0,
            48000,
          )
        }
        if (name === 'file_read') {
          const { path, sheet, range, offset = 0 } = schemas.file_read.parse(input)
          const ext = extension(path)
          const file = await stageSource(path)
          let text: string
          if (textTypes.includes(ext)) text = await readFile(file, 'utf8')
          else {
            if (!commands[ext]) throw new Error('Use an Office document, PDF or text file.')
            if (sheet?.startsWith('-')) throw new Error('Invalid sheet name.')
            const result = await run([
              commands[ext],
              'read',
              file,
              ...(ext === '.xlsx' ? ['--formats', ...(sheet ? ['--sheet', sheet] : [])] : []),
              ...(range ? ['--range', range] : []),
            ])
            text = JSON.stringify(result.detail ?? result.summary)
          }
          return JSON.stringify({
            text: text.slice(offset, offset + 32000),
            ...(text.length > offset + 32000 ? { nextOffset: offset + 32000 } : {}),
          })
        }

        const args = schemas[name as Exclude<Name, 'file_read' | 'file_guide'>].parse(input)
        const target = resolve(args.path)
        const ext = extension(target)
        const result = join(stage, 'result' + ext)
        const replace = !!args.overwrite
        if (formats[ext]) requireCap(formats[ext])
        else if (textTypes.includes(ext)) requireCap('write')
        else throw new Error('Unsupported output format.')
        if (preview && replace) throw new Error('File tests only create new copies.')
        const assertClosed = async () => {
          if (
            listOpen &&
            (await listOpen()).some((tab) => tab.filePath && samePath(tab.filePath, target))
          )
            throw new Error(
              'The destination is open in Nawa. Save to a new path or use the live editor.',
            )
        }
        await authorizePath([cwd], dirname(target))
        const previous = await exists(target)
        if (previous && !replace) throw new Error('File exists. Choose a new output path.')
        let hash: string | undefined
        if (previous) {
          requireCap('read')
          await assertClosed()
          await authorizePath([cwd], target)
          hash = await hashFile(target)
        }

        if ('parts' in args) {
          if (ext !== '.pdf') throw new Error('Choose a .pdf output.')
          const merged = await PDFDocument.create()
          for (const part of args.parts) {
            if (part.text !== undefined) {
              if (part.source || part.pages)
                throw new Error('Choose text or an existing PDF for each part.')
              const lines = part.text
                .replaceAll('\r', '')
                .split('\n')
                .flatMap((line) => line.match(/.{1,75}/gu) ?? [''])
              if (lines.length > 45 || merged.getPageCount() >= 500)
                throw new Error('Split the text across more pages.')
              const page = merged.addPage([612, 792])
              page.drawText(lines.join('\n'), { x: 36, y: 748, size: 11, lineHeight: 15 })
              continue
            }
            if (!part.source) throw new Error('Each part needs text or a PDF source.')
            if (extension(part.source) !== '.pdf') throw new Error('Choose a PDF input.')
            const pdf = await PDFDocument.load(await source(part.source))
            const pages = part.pages?.map((n) => n - 1) ?? pdf.getPageIndices()
            if (
              !pages.length ||
              pages.some((n) => n >= pdf.getPageCount()) ||
              pages.length + merged.getPageCount() > 500
            )
              throw new Error('Invalid page selection or more than 500 pages.')
            for (const page of await merged.copyPages(pdf, pages)) merged.addPage(page)
          }
          await writeFile(result, await merged.save())
        } else if ('content' in args) {
          if (!['.txt', '.md', '.csv', '.tsv'].includes(ext))
            throw new Error('Select a .txt, .md, .csv or .tsv output.')
          await writeFile(result, args.content, { flag: 'wx' })
        } else if ('ops' in args) {
          if (
            !['.xlsx', '.docx', '.pptx'].includes(ext) ||
            (args.source && extension(args.source) !== ext)
          )
            throw new Error('Use the same Office format for input and output.')
          const ops = JSON.parse(args.ops)
          if (
            !Array.isArray(ops) ||
            !ops.length ||
            ops.length > 500 ||
            ops.some((op) => !op || typeof op.op !== 'string')
          )
            throw new Error('Provide an array of 1–500 operations.')
          if (/https?:|file:|\\\\/i.test(JSON.stringify(ops)))
            throw new Error(
              'Use local images supplied through images, without URLs or network paths.',
            )
          for (const image of args.images ?? []) {
            if (!['.png', '.jpg', '.jpeg'].includes(extension(image)))
              throw new Error('Use PNG or JPEG images.')
            await writeFile(join(stage, basename(resolve(image))), await source(image), {
              flag: 'wx',
            })
          }
          if (!args.source && ext === '.pptx')
            await run(
              ['create', '--type', 'pptx', '--ops', '-', '--out', result],
              JSON.stringify(ops),
            )
          else {
            const file = args.source ? await stageSource(args.source) : join(stage, 'blank' + ext)
            if (!args.source) {
              const from = join(stage, ext === '.xlsx' ? 'table.json' : 'empty.md')
              await writeFile(from, ext === '.xlsx' ? '[[""]]' : ' ')
              await run(['create', '--type', ext.slice(1), '--from', from, '--out', file])
            }
            await run(
              [commands[ext], 'apply', file, '--ops', '-', '--out', result],
              JSON.stringify(ops),
            )
          }
        } else {
          const from = extension(args.source)
          if (!formats[from] && !textTypes.includes(from))
            throw new Error('Unsupported conversion.')
          if (preview && (ext === '.pdf' || ext === '.html' || from === '.html'))
            throw new Error('Renderer conversions are unavailable in file tests.')
          const file = await stageSource(args.source)
          if (
            ['.html', '.md'].includes(from) &&
            /https?:|file:|!\[|<img|<iframe/i.test(await readFile(file, 'utf8'))
          )
            throw new Error('Embedded external resources are not supported.')
          await run(['convert', file, '--to', ext.slice(1), '--out', result])
        }
        const snapshot = await readArtifactSnapshot(stage, result, true, signal)
        if (!snapshot.bytes) throw new Error('Output exceeds 16 MiB.')
        if (ext === '.pdf') await PDFDocument.load(snapshot.bytes)
        const check = await checkArtifactFormat(result, snapshot, { cli, signal })
        if (check && check.status !== 'passed')
          throw new Error('Output did not pass validation. ' + (check.details ?? []).join(' '))
        await publishFile(result, target, previous, async () => {
          signal.throwIfAborted()
          if (projectIdentity(cwd) !== identity) throw new Error('Working folder changed.')
          await authorizePath([cwd], dirname(target))
          if (previous) {
            await assertClosed()
            await authorizePath([cwd], target)
            if (hash !== (await hashFile(target)))
              throw new Error('Destination changed. Review again.')
          }
          signal.throwIfAborted()
        })
        return JSON.stringify({
          path: preview ? basename(target) : target,
          operation: previous ? 'modified' : 'created',
          bytes: snapshot.bytes.length,
          validation: check?.status ?? (ext === '.pdf' ? 'PDF opened' : 'readable'),
        })
      } finally {
        await rm(stage, { recursive: true, force: true })
      }
    },
  }
}
