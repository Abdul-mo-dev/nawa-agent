import { expect, it, vi } from 'vitest'
import type { CliRunner } from '../src/main/mcp/cli-runner'

vi.mock('electron', () => ({ app: { isPackaged: false } }))

import { reviewWorkflowFile } from '../src/main/directory-actions/workflow-cli'

it('shows native quality findings in the Workspace review and rejects inconsistent reports', async () => {
  const detail = {
    issues: [{ level: 'warning', path: 'Data!A1', message: 'Formula has a cached error' }],
    counts: { error: 0, warning: 1, info: 0 },
  }
  const cli: CliRunner = {
    run: vi.fn(async () => ({
      ok: true,
      code: 0,
      stdout: '',
      stderr: '',
      json: { status: 'ok' as const, command: 'sheet check', summary: 'Checked workbook', detail },
    })),
  }
  const signal = new AbortController().signal
  const result = await reviewWorkflowFile('book.xlsx', false, signal, cli)
  expect(result.checked).toBe(true)
  expect(result.warnings).toContain('warning: Data!A1: Formula has a cached error')
  detail.counts.warning = 0
  const invalid = await reviewWorkflowFile('book.xlsx', false, signal, cli)
  expect(invalid.checked).toBe(false)
  expect(invalid.warnings).toContain('The Office checker returned inconsistent finding counts.')
})
