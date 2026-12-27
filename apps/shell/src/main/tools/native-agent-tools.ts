import { z } from 'zod'
import { extname } from 'node:path'
import type { McpToolDefinition } from '../mcp/mcp-server'
import type { PiTurn } from '../general-agent/pi'
import { ToolRegistry } from './registry'
import { validAbsolute } from '../directory-actions/file-safety'

// The first shared native capability set deliberately excludes session creation,
// implicit saves and destructive close. The user reviews exact arguments in Pi.
const FILE_CREATE = new Set(['create_docx', 'create_xlsx', 'create_pptx'])
const FILE_READ = new Set(['read_docx', 'read_pdf'])
const LIVE = new Set([
  'read_document',
  'read_sheet',
  'read_deck',
  'insert_content',
  'replace_blocks',
  'apply_ops',
  'apply_sheet_ops',
  'apply_slide_ops',
])
export function nativeAgentTools(
  tools: readonly McpToolDefinition[],
  canListDocuments = true,
): NonNullable<PiTurn['hostTools']> {
  const native = new ToolRegistry(
    tools
      .filter(
        ({ name }) =>
          FILE_CREATE.has(name) ||
          FILE_READ.has(name) ||
          LIVE.has(name) ||
          (canListDocuments && name === 'open_documents'),
      )
      .map((tool) => {
        const shape = { ...tool.inputSchema }
        let description = tool.description
        if (FILE_CREATE.has(tool.name)) {
          shape.path = z.string().min(1).describe('Explicit absolute output path for a new file')
          shape.overwrite = z.literal(false).optional()
          description +=
            ' Supply the exact absolute path of a new file. Replacing existing files is not supported by this tool.'
        }
        if (LIVE.has(tool.name)) {
          shape.document = z
            .string()
            .min(1)
            .describe(
              canListDocuments
                ? 'Exact open tab ID or path returned by open_documents'
                : 'Known open tab ID or full path',
            )
          description += canListDocuments
            ? ' Explicitly identify the open document. Use open_documents to discover its tab ID.'
            : ' Use a known open tab ID or full path. Ask for the target if it is unknown.'
        }
        if (tool.name === 'open_documents') {
          shape.action = z.enum(['list', 'read'])
          delete shape.unsaved
          description =
            'List open Nawa documents or read live document contents, including unsaved changes. Use the exact tab ID for edits.'
        }
        const schema = z.strictObject(shape)
        return {
          ...tool,
          description,
          schema,
          parameters: z.toJSONSchema(schema, {
            io: 'input',
            target: 'draft-7',
            unrepresentable: 'any',
          }),
        }
      }),
  )
  return {
    definitions: native
      .list()
      .map(({ name, description, parameters }) => ({ name, description, parameters })),
    async execute({ name, input }, signal) {
      signal.throwIfAborted()
      const tool = native.get(name)
      const args = tool.schema.parse(input) as Record<string, unknown>
      if (FILE_CREATE.has(name) || FILE_READ.has(name)) validAbsolute(args.path)
      if (
        FILE_CREATE.has(name) &&
        extname(args.path as string).toLowerCase() !== `.${name.slice('create_'.length)}`
      )
        throw new Error('The output path must include the exact document extension.')
      const result = await tool.handler(args)
      // A live-editor operation may already have committed when Stop arrives.
      // Return its actual result; the run owner drains this invocation and records
      // the receipt before releasing the conversation. Cancellation cannot undo it.
      const text = JSON.stringify(result) ?? 'null'
      return text.length <= 120_000
        ? text
        : JSON.stringify({
            truncated: true,
            preview: text.slice(0, 100_000),
            message: 'Use a more specific read to retrieve the remaining content.',
          })
    },
  }
}
