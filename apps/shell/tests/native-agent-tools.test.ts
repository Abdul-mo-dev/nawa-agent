import { resolve } from 'node:path'
import { z } from 'zod'
import { expect, it, vi } from 'vitest'
import { nativeAgentTools } from '../src/main/tools/native-agent-tools'

it('reuses native document handlers with exact non-overwriting destinations', async () => {
  const handler = vi.fn(() => ({ ok: true }))
  const tools = nativeAgentTools([{ name: 'create_docx', description: 'Create Word file', inputSchema: { title: z.string(), path: z.string().optional(), overwrite: z.boolean().optional() }, handler }])
  const path = resolve('report.docx')
  const signal = new AbortController().signal
  const run = (input: Record<string, unknown>) => tools.execute({ id: 'call', name: 'create_docx', input }, signal)
  await expect(run({ title: 'Report', path })).resolves.toBe('{"ok":true}')
  for (const input of [{ title: 'Report' }, { title: 'Report', path, overwrite: true }, { title: 'Report', path: resolve('report') }, { title: 'Report', path: 'relative.docx' }]) {
    await expect(run(input)).rejects.toThrow()
  }
  expect(handler).toHaveBeenCalledOnce()
})

it('requires an explicit live-document target and does not expose destructive session commands', async () => {
  const handler = vi.fn(() => ({ ok: true }))
  const tools = nativeAgentTools([
    { name: 'apply_ops', description: 'Edit live file', inputSchema: { document: z.string().optional() }, handler },
    { name: 'open_documents', description: 'Open documents', inputSchema: { action: z.string(), unsaved: z.string().optional() }, handler },
    { name: 'save_session', description: 'Save', handler },
  ])
  expect(tools.definitions.map((tool) => tool.name)).toEqual(['apply_ops', 'open_documents'])
  const signal = new AbortController().signal
  await expect(tools.execute({ id: '1', name: 'apply_ops', input: {} }, signal)).rejects.toThrow()
  await expect(tools.execute({ id: '2', name: 'open_documents', input: { action: 'close' } }, signal)).rejects.toThrow()
  await expect(tools.execute({ id: '3', name: 'apply_ops', input: { document: 'tab-id' } }, signal)).resolves.toBe('{"ok":true}')
  const cancelled = new AbortController(); cancelled.abort()
  await expect(tools.execute({ id: '4', name: 'apply_ops', input: { document: 'tab-id' } }, cancelled.signal)).rejects.toThrow()
  expect(handler).toHaveBeenCalledOnce()
})
