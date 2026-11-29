// Modified for Nawa: username/date chat filtering through the real editor and save path.
import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { buildEditFixture } from '../apps/sheets/tests/fixture-builder'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'

for (const rows of [5, 30_001]) {
  test(`open-file chat filters usernames and Excel dates, then saves all ${rows} rows`, async () => {
    test.setTimeout(180_000)
    const scratch = await mkdtemp(join(tmpdir(), 'nawa-chat-date-filter-'))
    const filePath = join(scratch, 'users.xlsx')
    const zip = await JSZip.loadAsync(await buildEditFixture())
    const serial = (Date.UTC(2026, 9, 30) - Date.UTC(1899, 11, 30)) / 86_400_000
    const body = [
      '<row r="1"><c r="A1" t="inlineStr"><is><t>Username</t></is></c><c r="B1" t="inlineStr"><is><t>Date</t></is></c></row>',
    ]
    for (let row = 2; row <= rows; row++) {
      const name = row === 2 || row === 4 || row === 5 ? 'alice' : 'bob'
      body.push(
        `<row r="${row}"><c r="A${row}" t="inlineStr"><is><t>${name}</t></is></c><c r="B${row}" s="1"><v>${row === 4 ? serial - 1 : serial}</v></c></row>`,
      )
    }
    zip.file(
      'xl/worksheets/sheet1.xml',
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:B${rows}"/><cols><col min="2" max="2" width="18" customWidth="1"/></cols><sheetData>${body.join('')}</sheetData></worksheet>`,
    )
    zip.file(
      'xl/styles.xml',
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>',
    )
    await writeFile(filePath, await zip.generateAsync({ type: 'nodebuffer' }))
    const calls: string[] = [],
      results: string[] = []
    let sheetId = '',
      projection = false
    const server = createServer(async (request, response) => {
      if (!request.url?.includes('chat/completions')) {
        response.setHeader('Content-Type', 'application/json')
        return response.end('{"input_tokens":100}')
      }
      let raw = ''
      for await (const chunk of request) raw += chunk
      const messages = JSON.parse(raw).messages as {
        role: string
        content?: string
        tool_calls?: { function: { name: string } }[]
      }[]
      const names = messages.flatMap((message) =>
        (message.tool_calls ?? []).map((call) => call.function.name),
      )
      const last = names.at(-1)
      const toolResult = messages.filter((message) => message.role === 'tool').at(-1)?.content ?? ''
      if (toolResult) results.push(toolResult)
      if (last === 'get_workbook_context') {
        sheetId = /Active sheet:.*?\(id=([^,)]+)/.exec(toolResult)?.[1] ?? ''
        projection = toolResult.includes('through complete column reads')
      }
      let name: string | undefined,
        input: Record<string, unknown> = {}
      if (!last) name = 'get_workbook_context'
      else if (last === 'get_workbook_context') {
        name = 'load_guide'
        input = { guides: ['data'] }
      } else if (last === 'load_guide') {
        name = 'read_range'
        input = { sheetId, range: 'A1:B5' }
      } else if (last === 'read_range' && !names.includes('propose_operations')) {
        name = 'propose_operations'
        input = {
          summary: 'Show alice on 2026-10-30 without deleting records',
          operations: [
            { op: 'set_filter', sheetId, range: `A1:B${rows}` },
            { op: 'set_filter_criteria', sheetId, column: 'A', values: ['alice'] },
            {
              op: 'set_filter_criteria',
              sheetId,
              column: 'B',
              values: [projection ? String(serial) : '2026-10-30'],
            },
          ],
        }
      } else if (last === 'propose_operations') {
        name = 'read_range'
        input = { sheetId, range: 'A1:B5' }
      }
      calls.push(name ?? 'answer')
      const delta = name
        ? {
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                id: `filter_${calls.length}`,
                type: 'function',
                function: { name, arguments: JSON.stringify(input) },
              },
            ],
          }
        : { role: 'assistant', content: 'Filtered alice on 2026-10-30 in the open workbook.' }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.write(
        `data: ${JSON.stringify({ id: 'filter-test', choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`,
      )
      response.write(
        `data: ${JSON.stringify({ id: 'filter-test', choices: [{ index: 0, delta: {}, finish_reason: name ? 'tool_calls' : 'stop' }] })}\n\n`,
      )
      response.end('data: [DONE]\n\n')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address() as { port: number }
    const launched = await launchShell({
      onboardingSeen: true,
      videoDir: `sheets-chat-date-${rows}`,
    })
    try {
      await launched.page.evaluate(async (baseUrl) => {
        const settings = await window.aiOffice.getAiSettings()
        await window.aiOffice.setAiSettings({
          ...settings,
          defaultChatModelId: 'filter-test',
          chatModels: [
            {
              id: 'filter-test',
              name: 'Filter test',
              provider: 'custom',
              config: {
                baseUrl,
                model: 'filter-test',
                apiKey: 'test',
                policy: { contextTokens: 65_536, outputTokens: 4_096 },
              },
            },
          ],
        })
      }, `http://127.0.0.1:${address.port}/v1`)
      await launched.page.evaluate((path) => window.aiOffice.openPath(path), filePath)
      const editor = await waitForPageWithUrl(launched.app, '://sheets/')
      await expect(editor.getByRole('button', { name: /^Save as/i }).first()).toBeEnabled({
        timeout: 30_000,
      })
      await editor.evaluate(() => window.dispatchEvent(new Event('nawa:models-changed')))
      const panel = editor.locator('.copilot')
      await expect(panel.getByRole('status')).toHaveText('Saved locally', { timeout: 30_000 })
      await panel
        .getByRole('combobox', { name: 'Chat model', exact: true })
        .selectOption('filter-test')
      await panel
        .locator('textarea')
        .fill(
          'Filter the open workbook to username alice and date 2026-10-30. Keep all other records in the file.',
        )
      await panel.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(panel).toContainText('Filtered alice on 2026-10-30 in the open workbook.', {
        timeout: 90_000,
      })
      expect(sheetId).toBeTruthy()
      expect(calls).toContain('propose_operations')
      expect(results.join('\n')).not.toMatch(/Rejected —|Error:/)
      expect(results.join('\n')).toContain('2026-10-30')
      await launched.app.evaluate(({ webContents }) => {
        webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().includes('://sheets/'))
          ?.send('menu:action', 'save')
      })
      await expect(async () => {
        const saved = await JSZip.loadAsync(await readFile(filePath))
        const sheet = await saved.file('xl/worksheets/sheet1.xml')!.async('text')
        expect(sheet).toContain(`<autoFilter ref="A1:B${rows}">`)
        expect(sheet).toContain('<filter val="alice"/>')
        expect(sheet).toContain(`<filter val="${projection ? serial : '2026-10-30'}"/>`)
        expect(sheet.match(/<row\b/g)).toHaveLength(rows)
        expect(sheet.match(/<row\b[^>]*\bhidden="1"/g)).toHaveLength(rows - 3)
        expect(sheet).not.toMatch(/<row r="(?:2|5)"[^>]*hidden="1"/)
        expect(sheet).toMatch(/<row r="3"[^>]*hidden="1"/)
        expect(sheet).toMatch(/<row r="4"[^>]*hidden="1"/)
        expect(sheet).toContain(`<v>${serial}</v>`)
      }).toPass({ timeout: 30_000 })
    } finally {
      await test.info().attach('filter-tool-results', {
        body: Buffer.from(JSON.stringify({ calls, results }, null, 2)),
        contentType: 'application/json',
      })
      await closeAndSaveVideo(launched, `sheets-chat-date-${rows}`)
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
}
