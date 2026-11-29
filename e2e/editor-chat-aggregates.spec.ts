import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { buildEditFixture } from '../apps/sheets/tests/fixture-builder'
import { closeAndSaveVideo, launchShell, screenshotPath, waitForPageWithUrl } from './helpers'

async function fixture() {
  const zip = await JSZip.loadAsync(await buildEditFixture())
  const headers = ['id', 'name', 'email', 'city', 'date']
  const inline = (address: string, value: string) =>
    `<c r="${address}" t="inlineStr"><is><t>${value}</t></is></c>`
  const rows = [
    `<row r="1">${headers.map((value, i) => inline(`${String.fromCharCode(65 + i)}1`, value)).join('')}</row>`,
  ]
  for (let index = 0; index < 500; index++) {
    const row = index + 2
    rows.push(
      `<row r="${row}"><c r="A${row}"><v>${index + 1}</v></c>${inline(`B${row}`, `Person ${index + 1}`)}${inline(`C${row}`, `user${index + 1}@example.test`)}${inline(`D${row}`, 'City')}${inline(`E${row}`, index < 7 ? '2025-05-31' : '2025-06-01')}</row>`,
    )
  }
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:E501"/><sheetData>${rows.join('')}</sheetData></worksheet>`,
  )
  return zip.generateAsync({ type: 'nodebuffer' })
}

test('editor counts actual name/date fields without writing helper cells or depending on date display format', async () => {
  test.setTimeout(120_000)
  const root = await mkdtemp(join(tmpdir(), 'nawa-editor-aggregates-'))
  const source = join(root, 'records.xlsx')
  if (process.env.NAWA_EDITOR_AGGREGATE_SOURCE)
    await copyFile(process.env.NAWA_EDITOR_AGGREGATE_SOURCE, source)
  else await writeFile(source, await fixture())
  const original = await readFile(source)
  const calls: Record<string, unknown>[] = []
  const contexts: boolean[] = []
  const server = createServer(async (request, response) => {
    if (request.url !== '/v1/chat/completions') {
      request.resume()
      response.writeHead(404, { 'Content-Type': 'application/json' })
      response.end('{}')
      return
    }
    let raw = ''
    for await (const chunk of request) raw += chunk
    const body = JSON.parse(raw)
    const messages = body.messages as { role: string; content?: string }[]
    const lastUser = messages.findLastIndex((message) => message.role === 'user')
    const instruction = (messages[lastUser]?.content ?? '').split('\n')[0]
    const lastResult = messages.slice(lastUser + 1).findLast((message) => message.role === 'tool')
    let call: unknown,
      text = ''
    if (!lastResult) {
      contexts.push(
        (messages[lastUser].content ?? '').includes('"B1":"name"') &&
          (messages[lastUser].content ?? '').includes('"E1":"date"'),
      )
      const input = {
        column: 'name',
        ...(/how many name/i.test(instruction)
          ? {}
          : {
              filters: [
                { column: 'date', op: 'gte', type: 'date', value: '2025-05-01' },
                { column: 'date', op: 'lt', type: 'date', value: '2025-06-01' },
              ],
            }),
      }
      calls.push(input)
      call = {
        index: 0,
        id: `aggregate-${calls.length}`,
        type: 'function',
        function: { name: 'aggregate_range', arguments: JSON.stringify(input) },
      }
    } else {
      const result = lastResult.content ?? ''
      const count = /non-empty:\s*([\d,]+)/.exec(result)?.[1]
      text = count
        ? `${count} names${/how many name/i.test(instruction) ? ' in Data' : ' with dates in May 2025'}. No workbook edits were needed.`
        : `Aggregate failed: ${result}`
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.write(
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: call ? { role: 'assistant', tool_calls: [call] } : { role: 'assistant', content: text }, finish_reason: null }] })}\n\n`,
    )
    response.write(
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }] })}\n\n`,
    )
    response.end('data: [DONE]\n\n')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address() as { port: number }
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'editor-chat-aggregates' })
  try {
    await launched.page.evaluate(
      async ({ baseUrl, source }) => {
        const settings = await window.aiOffice.getAiSettings()
        await window.aiOffice.setAiSettings({
          ...settings,
          defaultChatModelId: 'aggregate-test',
          chatModels: [
            {
              id: 'aggregate-test',
              name: 'Aggregate test',
              provider: 'custom',
              config: {
                baseUrl,
                model: 'aggregate-fixture',
                apiKey: 'fixture',
                policy: { contextTokens: 65_536, outputTokens: 4096 },
              },
            },
          ],
        })
        await window.aiOffice.openPath(source)
      },
      { source, baseUrl: `http://127.0.0.1:${address.port}/v1` },
    )
    const page = await waitForPageWithUrl(launched.app, '://sheets/')
    await expect(page.locator('.app-shell')).toHaveAttribute('aria-busy', 'false', {
      timeout: 30_000,
    })
    await page
      .getByRole('combobox', { name: 'Chat model', exact: true })
      .selectOption('aggregate-test')
    for (const [question, answer] of [
      ['how many name in Data sheet', '500 names in Data'],
      ['who many in May 2025', '7 names with dates in May 2025'],
      ['use column date', '7 names with dates in May 2025'],
      ['the data format is general', '7 names with dates in May 2025'],
    ]) {
      const input = page.locator('.ai-input-box textarea').first()
      await input.fill(question)
      await input.press('Enter')
      await expect(page.locator('.ai-msg-assistant').last()).toContainText(answer, {
        timeout: 30_000,
      })
      await expect(page.locator('.ai-msg-streaming')).toHaveCount(0)
      await expect(page.locator('.ai-auto-applied')).toHaveCount(0)
    }
    expect(calls).toHaveLength(4)
    expect(contexts).toEqual([true, true, true, true])
    expect(await readFile(source)).toEqual(original)
    await page.screenshot({ path: screenshotPath('editor-chat-aggregates') })
  } finally {
    await closeAndSaveVideo(launched, 'editor-chat-aggregates')
    server.closeAllConnections()
    await new Promise<void>((done) => server.close(() => done()))
  }
})
