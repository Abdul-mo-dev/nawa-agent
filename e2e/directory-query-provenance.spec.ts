import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { copyFile, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { DEFAULT_ANALYTICS_SETTINGS } from '../apps/shell/src/shared/analytics-api'
import { launchShell, closeAndSaveVideo, screenshotPath } from './helpers'

for (const mode of ['cooperative', 'incomplete-model recovery', 'contradicted count'] as const)
  test(`directory ${mode} retains exact queries and rechecks sources`, async () => {
    const incomplete = mode === 'incomplete-model recovery'
    test.setTimeout(120_000)
    const root = await mkdtemp(join(tmpdir(), 'nawa-query-provenance-'))
    const documents = join(root, 'Documents'),
      state = join(root, 'state')
    await mkdir(documents)
    await mkdir(join(state, 'analytics'), { recursive: true })
    const originalSource = process.env.NAWA_DIRECTORY_RECOVERY_SOURCE
    const filename = originalSource ? basename(originalSource) : 'employee-data.csv'
    const source = join(documents, filename)
    if (originalSource) await copyFile(originalSource, source)
    else
      await writeFile(
        source,
        'id,name,email,city,date\n' +
          Array.from(
            { length: 500 },
            (_, i) =>
              `${i + 1},Employee ${i + 1},user${i + 1}@example.test,Test city,${i < 7 ? '2025-05-30' : '2025-06-01'}\n`,
          ).join(''),
      )
    const originalBytes = await readFile(source)
    await writeFile(
      join(state, 'workspace-folders.json'),
      JSON.stringify({ version: 1, roots: [documents] }),
    )
    await writeFile(
      join(state, 'analytics/settings-v1.json'),
      JSON.stringify({
        ...DEFAULT_ANALYTICS_SETTINGS,
        allowAgentPreparation: true,
        allowAgentApproval: true,
      }),
    )
    let datasetId = '',
      sqlTable = ''
    let incompleteDrafts = 0
    const observations: { question: string; inspectAvailable: boolean; exactReceipt: boolean }[] =
      []
    const calculationCalls: unknown[] = []
    const modelRequests: unknown[] = []
    const server = createServer(async (request, response) => {
      if (request.url !== '/v1/chat/completions') {
        request.resume()
        response.writeHead(404, { 'Content-Type': 'application/json' })
        response.end('{"error":"Unsupported fixture endpoint"}')
        return
      }
      let raw = ''
      for await (const chunk of request) raw += chunk
      const body = JSON.parse(raw)
      modelRequests.push(body)
      const messages = body.messages as { role: string; content?: string }[]
      const lastUser = messages.findLastIndex(
        (message) =>
          message.role === 'user' &&
          /^(?:how many|how did you know|what was the the query)/i.test(message.content ?? ''),
      )
      const question = (messages[lastUser]?.content ?? '').split('\n')[0]
      const toolResult = messages.slice(lastUser + 1).findLast((message) => message.role === 'tool')
      const explain = /how did you know|query.*(?:used|use)/i.test(question)
      let call: Record<string, unknown> | undefined,
        text = ''
      if (question.includes('using the worksheet field')) {
        if (!toolResult) {
          call = {
            index: 0,
            id: 'inspect-sheet',
            type: 'function',
            function: { name: 'inspect_file', arguments: JSON.stringify({ path: source }) },
          }
        } else if (toolResult.content?.startsWith('{')) {
          const inspection = JSON.parse(toolResult.content)
          call = {
            index: 0,
            id: 'count-sheet',
            type: 'function',
            function: {
              name: 'query_file',
              arguments: JSON.stringify({
                inspectionId: inspection.id,
                tool: 'aggregate_range',
                arguments: {
                  column: 'name',
                  filters: [
                    { column: 'date', op: 'gte', type: 'date', value: '2025-05-01' },
                    { column: 'date', op: 'lt', type: 'date', value: '2025-06-01' },
                  ],
                },
              }),
            },
          }
        } else {
          text = 'I cannot supply the worksheet count.'
        }
      } else if (explain) {
        const context = messages.map((message) => message.content ?? '').join('\n')
        const exactReceipt =
          (mode !== 'contradicted count' || context.includes('COUNT(*) AS employee_count')) &&
          [
            '"receipts"',
            '"sql"',
            '"parameters"',
            '2025-05-01',
            '2025-06-01',
            '"gte"',
            '"lt"',
          ].every((value) => context.includes(value))
        observations.push({
          question,
          exactReceipt,
          inspectAvailable: body.tools.some(
            (tool: { function: { name: string } }) => tool.function.name === 'inspect_result',
          ),
        })
        text = /how did you know/i.test(question)
          ? 'I counted records using the date field, including May 1, 2025 and excluding June 1, 2025. That matched 7 records; the field does not establish active headcount.'
          : 'The recorded query_data request filtered c4 >= "2025-05-01" and c4 < "2025-06-01", with metrics [{"op":"count","as":"employee_count"}]. The saved receipt also contains the executed SQL and its bound parameters.'
      } else if (toolResult) {
        const result = JSON.parse(toolResult.content ?? '{}')
        const may = /may 2025/i.test(question)
        expect(result.rows[0].employee_count).toBe(may ? '7' : '500')
        const claimed = mode === 'contradicted count' ? 999 : may ? 7 : 500
        text = incomplete
          ? 'The dataset has a structural grain of one source data record. To find the number of employees, I will count the records in this dataset.'
          : `${claimed} included records. If each row represents one employee, that corresponds to ${claimed} employees${may ? ' with dates in May 2025' : ''}. [${result.id}:1](RAG:${result.id}:1)`
        if (incomplete) incompleteDrafts++
      } else {
        const input = {
          datasetIds: [datasetId],
          metrics: [{ op: 'count', as: 'employee_count' }],
          ...(/may 2025/i.test(question)
            ? {
                filters: [
                  { column: 'c4', op: 'gte', value: '2025-05-01' },
                  { column: 'c4', op: 'lt', value: '2025-06-01' },
                ],
              }
            : {}),
        }
        const rawSql = mode === 'contradicted count' && !/may 2025/i.test(question)
        const args = rawSql
          ? {
              datasetIds: [datasetId],
              sql: 'SELECT COUNT(*) AS employee_count FROM "' + sqlTable + '"',
            }
          : input
        calculationCalls.push(args)
        call = {
          index: 0,
          id: `query-${calculationCalls.length}`,
          type: 'function',
          function: { name: rawSql ? 'query_sql' : 'query_data', arguments: JSON.stringify(args) },
        }
      }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const delta = call
        ? { role: 'assistant', tool_calls: [call] }
        : { role: 'assistant', content: text }
      response.write(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`,
      )
      response.write(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }] })}\n\n`,
      )
      response.end('data: [DONE]\n\n')
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const address = server.address() as { port: number }
    const launched = await launchShell({
      userDataDir: state,
      onboardingSeen: true,
      videoDir: 'directory-query-provenance',
    })
    const { page } = launched
    try {
      const dataset = await page.evaluate(
        async ({ documents, source, baseUrl }) => {
          const settings = await window.aiOffice.getAiSettings()
          await window.aiOffice.setAiSettings({
            ...settings,
            defaultChatModelId: 'query-receipts',
            chatModels: [
              {
                id: 'query-receipts',
                name: 'Query receipts',
                provider: 'custom',
                config: { model: 'receipt-fixture', apiKey: 'fixture', baseUrl },
              },
            ],
          })
          window.dispatchEvent(new Event('nawa:models-changed'))
          const run = await window.nawaDirectory.begin({
            opened: documents,
            files: [source],
            directories: [],
          })
          try {
            await window.nawaDirectory.analytics(run, 'prepare', {})
            const catalog = (await window.nawaDirectory.analytics(run, 'discover', {})) as {
              datasets: { id: string; sqlTable: string }[]
            }
            return catalog.datasets[0]
          } finally {
            await window.nawaDirectory.cancel(run)
          }
        },
        { documents, source, baseUrl: `http://127.0.0.1:${address.port}/v1` },
      )
      datasetId = dataset.id
      sqlTable = dataset.sqlTable
      await page.getByTestId('shell-destination-files').click()
      await page.getByRole('treeitem', { name: 'Documents', exact: true }).click()
      await page
        .locator('.ex-tree-file')
        .filter({ hasText: filename })
        .getByRole('checkbox')
        .check()
      const panel = page.locator('.nawa-workspace-control-panel')
      if (!(await panel.isVisible())) await page.getByTestId('shell-show-chat').click()
      await panel
        .getByRole('combobox', { name: 'Chat model', exact: true })
        .selectOption('query-receipts')
      for (const [question, answer] of [
        [
          `how many employees in ${incomplete ? filename.replace('employee-data', 'emoloyee-date') : filename}`,
          mode === 'contradicted count' ? '500' : '500 included source records',
        ],
        ['how many in May 2025', '7 included source records'],
        ['how did you know', 'field does not establish active headcount'],
        ['what was the the query that did you used', 'The recorded query_data request'],
      ]) {
        if (
          mode === 'contradicted count' &&
          question === 'what was the the query that did you used'
        ) {
          await page.reload()
          await page
            .locator('.ex-tree-file')
            .filter({ hasText: filename })
            .getByRole('checkbox')
            .check()
        }
        await panel.getByRole('textbox', { name: 'Message Nawa' }).fill(question)
        await panel.getByRole('button', { name: 'Send', exact: true }).click()
        await expect(panel.locator('.ws-chat-assistant').last()).toContainText(answer, {
          timeout: 30_000,
        })
        await expect(panel.locator('.ws-chat-assistant').last().locator('summary')).toHaveText(
          'Sources: Current',
        )
      }
      await page.reload()
      await expect(panel.locator('.ws-chat-assistant').last()).toContainText(
        'The recorded query_data request',
      )
      await expect(panel.locator('.ws-chat-assistant').last().locator('summary')).toHaveText(
        'Sources: Current',
      )
      await page.screenshot({
        path: screenshotPath(
          incomplete
            ? 'directory-answer-recovery'
            : mode === 'contradicted count'
              ? 'directory-count-mismatch'
              : 'directory-query-provenance',
        ),
      })
      expect(await readFile(source)).toEqual(originalBytes)
      expect(calculationCalls).toHaveLength(2)
      expect(incompleteDrafts).toBe(incomplete ? 2 : 0)
      {
        const recovered = panel
          .locator('.ws-chat-assistant')
          .filter({ hasText: 'Verified calculation' })
        await expect(recovered).toHaveCount(2)
        await expect(recovered.first()).toContainText('employee_count')
        await expect(recovered.first()).toContainText('500')
        await expect(recovered.first()).not.toContainText('I will count')
        await expect(recovered.first()).not.toContainText('999 included records')
        await expect(recovered.first().locator('summary')).toHaveText('Sources: Current')
      }
      if (mode === 'cooperative') {
        // Reload clears the selection. A new read requires selecting the workbook again.
        await page
          .locator('.ex-tree-file')
          .filter({ hasText: filename })
          .getByRole('checkbox')
          .check()
        await panel
          .getByRole('textbox', { name: 'Message Nawa' })
          .fill('how many names in May 2025 using the worksheet field?')
        await panel.getByRole('button', { name: 'Send', exact: true }).click()
        const reply = panel.locator('.ws-chat-assistant').last()
        await expect(reply).toContainText('include hidden rows', { timeout: 30_000 })
        await expect(reply.locator('tbody tr').first().getByRole('cell')).toHaveText([
          /\S+/,
          'B2:B501',
          /^name$/i,
          '7',
          '7',
          '7',
        ])
        await expect(reply.locator('summary')).toHaveText('Sources: Current')
        expect(await readFile(source)).toEqual(originalBytes)
      }
      expect(observations).toHaveLength(2)
      expect(observations.every((value) => value.exactReceipt && value.inspectAvailable)).toBe(true)
    } finally {
      await writeFile(
        test.info().outputPath('model-requests.json'),
        JSON.stringify(modelRequests, null, 2),
      )
      await closeAndSaveVideo(launched, 'directory-query-provenance')
      await new Promise<void>((done, fail) =>
        server.close((error) => (error ? fail(error) : done())),
      )
    }
  })

test('Prepare & export records an incomplete request when the model never exports', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nawa-export-review-'))
  const documents = join(root, 'Documents'),
    state = join(root, 'state')
  await mkdir(documents)
  await mkdir(state)
  await writeFile(join(documents, 'orders.csv'), 'id,amount\nA,20\nB,30\n')
  await writeFile(
    join(state, 'workspace-folders.json'),
    JSON.stringify({ version: 1, roots: [documents] }),
  )
  const requests: { messages: { content?: string }[] }[] = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    requests.push(JSON.parse(raw))
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(
      'data: ' +
        JSON.stringify({
          choices: [
            {
              index: 0,
              delta: { role: 'assistant', content: 'Preparation and export are complete.' },
              finish_reason: null,
            },
          ],
        }) +
        '\n\n',
    )
    res.end(
      'data: ' +
        JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) +
        '\n\ndata: [DONE]\n\n',
    )
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address() as { port: number }
  const app = await launchShell({
    userDataDir: state,
    onboardingSeen: true,
    videoDir: 'directory-export-incomplete',
  })
  try {
    const page = app.page
    await page.evaluate(
      async (baseUrl) => {
        const settings = await window.aiOffice.getAiSettings()
        await window.aiOffice.setAiSettings({
          ...settings,
          defaultChatModelId: 'export-review',
          chatModels: [
            {
              id: 'export-review',
              name: 'Export review',
              provider: 'custom',
              config: { model: 'fixture', apiKey: 'fixture', baseUrl },
            },
          ],
        })
        window.dispatchEvent(new Event('nawa:models-changed'))
      },
      'http://127.0.0.1:' + address.port + '/v1',
    )
    await page.getByTestId('shell-destination-files').click()
    await page.getByRole('treeitem', { name: 'Documents', exact: true }).click()
    await page
      .locator('.ex-tree-file')
      .filter({ hasText: 'orders.csv' })
      .getByRole('checkbox')
      .check()
    const panel = page.locator('.nawa-workspace-control-panel')
    if (!(await panel.isVisible())) await page.getByTestId('shell-show-chat').click()
    await panel
      .getByRole('combobox', { name: 'Chat model', exact: true })
      .selectOption('export-review')
    await page.getByRole('button', { name: 'Chat context', exact: true }).click()
    await page
      .getByRole('region', { name: 'Chat context', exact: true })
      .getByRole('button', { name: 'Prepare & export', exact: true })
      .click()
    await expect(panel.locator('.ws-chat-assistant').last()).toContainText(
      'The SQLite export did not finish.',
    )
    await expect.poll(() => requests.length).toBe(2)
    expect(
      requests[1].messages.some(
        (m) =>
          typeof m.content === 'string' &&
          m.content.includes('clicked Prepare & export request is unfinished'),
      ),
    ).toBe(true)
    await expect
      .poll(async () => {
        const result = await page.evaluate(async () => {
          const id = Object.keys(localStorage)
            .filter((k) => k.startsWith('nawa.history-active:'))
            .map((k) => localStorage.getItem(k))
            .find(Boolean)
          if (!id) return ''
          const history = await window.nawaHistory.get(id)
          return history.messages.at(-1)?.request?.outcome
        })
        return result
      })
      .toBe('incomplete')
    expect(await readdir(documents)).toEqual(['orders.csv'])
  } finally {
    await closeAndSaveVideo(app, 'directory-export-incomplete')
    await new Promise<void>((done) => server.close(() => done()))
  }
})
