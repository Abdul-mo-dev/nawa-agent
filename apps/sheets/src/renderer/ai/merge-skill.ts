// Modified for Nawa: product branding and upgrade compatibility.
/**
 * AI-driven workbook merging: the user
 * attaches spreadsheet files in the chat and asks the assistant to combine
 * them. The heavy lifting stays engine-side — the tool imports every sheet of
 * the chosen attachments into the current workbook through the same pipeline
 * as Data ▸ Merge Workbooks, and the model then works on the merged data with
 * the normal workbook tools (and create_document for new output files).
 */
import type { AgentSkill } from '@nawa/agent-core'
import type { AttachmentMeta } from '../../shared/desktop-api'
import type { MergeSourcesResult } from '../merge-workbooks'

export const SPREADSHEET_ATTACHMENT_EXTS = new Set([
  'xlsx',
  'xltx',
  'xlsm',
  'xltm',
  'xls',
  'csv',
  'tsv',
])

const MERGE_SYSTEM_PROMPT = `## Merging attached spreadsheets
When the user attaches spreadsheet files (xlsx/xltx/xlsm/xltm/xls/csv/tsv) and explicitly asks to import, merge, combine or consolidate them into this workbook:
- Call merge_attached_workbooks FIRST. It imports every sheet of the chosen attachments into the current workbook engine-side (fast, exact) and reports the new sheet names. Never reconstruct spreadsheet contents from read_attachment text for merging — that path is lossy and slow.
- Afterwards the data IS in the current workbook: use get_workbook_context / read_range / aggregate_range on the reported sheets, and create_document to emit new files if the user wants separate outputs.
- Formulas in the sources arrive as their computed values; report unavailable caches or import warnings rather than claiming recalculation.
- Read-only questions about attachments do not authorize importing sheets into this workbook. Use available read tools and report any coverage limit; do not merge merely to answer a question.`

/** attachment indexes that are spreadsheets (the tool's default selection) */
export function spreadsheetAttachmentIndexes(list: readonly AttachmentMeta[]): number[] {
  const indexes: number[] = []
  for (let index = 0; index < list.length; index += 1) {
    const attachment = list[index]
    if (attachment && SPREADSHEET_ATTACHMENT_EXTS.has(attachment.ext)) indexes.push(index)
  }
  return indexes
}

export interface MergeSkillDeps {
  getAttachments(): readonly AttachmentMeta[]
  mergePaths(paths: string[]): Promise<MergeSourcesResult>
}

export function createMergeSkill(deps: MergeSkillDeps): AgentSkill {
  return {
    id: 'workbook-merge',
    systemPrompt: MERGE_SYSTEM_PROMPT,
    tools: [
      {
        name: 'merge_attached_workbooks',
        description:
          'Import every sheet of the attached spreadsheet files (xlsx/xltx/xlsm/xltm/xls/csv/tsv) into the current workbook, engine-side. ' +
          'Returns the created sheet names. Changes the current workbook: use only for a requested import/merge, before restructuring the imported data; ' +
          'never rebuild attachment contents cell-by-cell from text.',
        inputSchema: {
          type: 'object',
          properties: {
            indexes: {
              type: 'array',
              items: { type: 'integer' },
              description:
                'Attachment indexes to merge (0-based, from the attachment list). Omit to merge every spreadsheet attachment.',
            },
          },
          required: [],
        },
      },
    ],
    executeTool: async (call) => {
      if (call.name !== 'merge_attached_workbooks') {
        return { output: `Unknown tool: ${call.name}`, isError: true, summary: call.name }
      }
      const list = deps.getAttachments()
      const requested = Array.isArray((call.input as { indexes?: unknown }).indexes)
        ? ((call.input as { indexes: unknown[] }).indexes.filter(
            (value) => Number.isInteger(value) && (value as number) >= 0,
          ) as number[])
        : spreadsheetAttachmentIndexes(list)
      const paths: string[] = []
      const skipped: string[] = []
      for (const index of requested) {
        const attachment = list[index]
        if (!attachment) {
          skipped.push(`#${index} (no such attachment)`)
        } else if (!SPREADSHEET_ATTACHMENT_EXTS.has(attachment.ext)) {
          skipped.push(`${attachment.name} (not a spreadsheet)`)
        } else {
          paths.push(attachment.path)
        }
      }
      if (paths.length === 0) {
        return {
          output:
            'No spreadsheet attachments to merge. Ask the user to attach an Excel workbook, Excel template, XLS or CSV file first.',
          isError: true,
          summary: 'merge: no sources',
        }
      }
      try {
        const result = await deps.mergePaths(paths)
        const lines = [
          `Merged ${result.importedSheets} sheets from ${result.files} files into the current workbook.`,
          `New sheets: ${result.sheetNames.join(', ')}`,
          'Source formulas were imported as computed values.',
        ]
        if (skipped.length > 0) lines.push(`Skipped: ${skipped.join('; ')}`)
        return {
          output: lines.join('\n'),
          summary: `merged ${result.importedSheets} sheets`,
        }
      } catch (error: unknown) {
        return {
          output: `Merge failed: ${error instanceof Error ? error.message : String(error)}`,
          isError: true,
          summary: 'merge failed',
        }
      }
    },
  }
}
