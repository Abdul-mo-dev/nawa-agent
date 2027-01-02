import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { closeAndSaveVideo, launchShell, type LaunchedApp } from './helpers'

test('build, test, refine and use a specialist from Agents', async () => {
  const requests: { messages: unknown[]; tools?: unknown[] }[] = []
  const model = createServer(async (req, res) => {
    const parts: Buffer[] = []
    for await (const part of req) parts.push(Buffer.from(part))
    const body = JSON.parse(Buffer.concat(parts).toString())
    requests.push(body)
    const content = JSON.stringify(body.messages).includes('Help the user design a specialized')
      ? JSON.stringify({
          name: 'Copy coach',
          instructions: JSON.stringify(body.messages).includes('Limit the changes')
            ? 'Always suggest three edits.'
            : 'Suggest edits in plain English.',
          reply: 'Your coach is ready.',
        })
      : 'Here is a clearer sentence.'
    const testTool =
      JSON.stringify(body.messages).includes('Make a sample note') &&
      !body.messages.some((m: { role: string }) => m.role === 'tool')
    const call = {
      index: 0,
      id: 'note',
      type: 'function',
      function: {
        name: 'file_text',
        arguments: JSON.stringify({ path: 'demo.md', content: 'Test note' }),
      },
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const [delta, finish_reason] of [
      [testTool ? { role: 'assistant', tool_calls: [call] } : { role: 'assistant', content }, null],
      [{}, testTool ? 'tool_calls' : 'stop'],
    ])
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'creator',
            object: 'chat.completion.chunk',
            model: body.model,
            created: 1,
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          '\n\n',
      )
    res.end('data: [DONE]\n\n')
  })
  let launched: LaunchedApp | undefined
  try {
    await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve))
    const address = model.address()
    if (!address || typeof address === 'string') throw new Error('Missing model port')
    const folder = await mkdtemp(join(tmpdir(), 'nawa-specialist-'))
    await writeFile(join(folder, 'report.csv'), 'name,amount\nA,10\n')
    launched = await launchShell({
      onboardingSeen: true,
      settings: { defaultSaveDir: folder },
      videoDir: 'agent-creator',
    })
    const { page } = launched
    if (await page.evaluate(async () => (await window.nawaRuntimeSetup!.inspect()).offer))
      await page
        .getByRole('dialog')
        .filter({ has: page.locator('.runtime-setup') })
        .locator('header button')
        .click()
    await page.evaluate(
      async (baseUrl) => {
        const settings = await window.aiOffice.getAiSettings()
        settings.chatModels = [
          {
            id: 'creator-test',
            name: 'Local model',
            provider: 'custom',
            config: { apiKey: '', model: 'fixture', baseUrl },
          },
        ]
        settings.defaultChatModelId = 'creator-test'
        await window.aiOffice.setAiSettings(settings)
      },
      'http://127.0.0.1:' + address.port + '/v1',
    )
    await page.screenshot({ path: test.info().outputPath('home.png') })
    await page.getByTestId('shell-destination-agents').click()
    await page.getByTestId('agent-creator-card').click()
    const panel = page.getByRole('dialog', { name: 'Agent Creator' })
    const build = panel.getByPlaceholder('Describe your agent or request a change…')
    const trial = panel.getByPlaceholder('Try a request…')
    await build.fill('Make me a copy editor')
    await build.press('Enter')
    await expect(panel.getByLabel('Agent name')).toHaveValue('Copy coach')
    await trial.fill('Please improve this sentence.')
    await trial.press('Enter')
    await expect(panel.getByRole('log', { name: 'Test chat' })).toContainText(
      'Here is a clearer sentence.',
    )
    expect(JSON.stringify(requests[1].messages)).toContain('Suggest edits in plain English.')
    expect(JSON.stringify(requests[1].messages)).not.toContain('Make me a copy editor')
    expect(requests[1].tools ?? []).toHaveLength(0)
    await page.screenshot({ path: test.info().outputPath('creator.png') })
    await build.fill('Limit the changes to three edits')
    await build.press('Enter')
    await expect(panel.getByRole('textbox', { name: 'Instructions' })).toHaveValue(
      'Always suggest three edits.',
    )
    expect(JSON.stringify(requests[2].messages)).toContain('Make me a copy editor')
    expect(JSON.stringify(requests[2].messages)).not.toContain('Please improve this sentence.')
    await expect(panel.getByRole('log', { name: 'Test chat' })).not.toContainText(
      'Here is a clearer sentence.',
    )
    await panel.locator('.creator-caps summary').click()
    for (const name of ['Search attached files', 'Data analysis']) {
      const toggle = panel.getByRole('checkbox', { name, exact: true })
      await expect(toggle).not.toBeChecked()
      await toggle.check()
    }
    await panel.getByLabel('Read files', { exact: true }).uncheck()
    await expect(panel.getByLabel('Search attached files')).toBeDisabled()
    await expect(panel.getByLabel('Data analysis')).not.toBeChecked()
    await panel.getByLabel('Read files', { exact: true }).check()
    await panel.getByLabel('Search attached files').check()
    await panel.getByLabel('Data analysis').check()
    await panel.getByLabel('Write text files').check()
    await panel.getByLabel('Excel').uncheck()
    await panel.getByLabel('Test file tools').check()
    await trial.fill('Make a sample note')
    await trial.press('Enter')
    await expect(panel.getByRole('group', { name: 'Review file operation' })).toContainText(
      'demo.md',
    )
    await panel.getByRole('button', { name: 'Deny', exact: true }).click()
    await expect(panel.getByRole('log', { name: 'Test chat' })).toContainText(
      'Here is a clearer sentence.',
    )
    await expect(panel.locator('.creator-samples span')).not.toContainText('demo.md')
    await panel.getByRole('button', { name: 'Clear test' }).click()
    await trial.fill('Make a sample note')
    await trial.press('Enter')
    await expect(panel.getByRole('group', { name: 'Review file operation' })).toContainText(
      'demo.md',
    )
    await panel.getByRole('button', { name: 'Allow once' }).click()
    await expect(panel.locator('.creator-samples')).toContainText('demo.md')
    await panel.locator('.creator-samples summary').click()
    await expect(panel.locator('.creator-samples pre')).toContainText('Test note')
    await page.screenshot({ path: test.info().outputPath('file-test.png') })
    await panel.getByRole('button', { name: 'Save agent' }).click()
    await expect(panel.getByRole('button', { name: 'Start chat' })).toBeVisible()
    await panel.getByRole('button', { name: 'Close' }).click()
    await page.getByTestId('shell-destination-recent').click()
    await page.locator('.ex-explorer-address').dblclick()
    await page.locator('.ex-explorer-address input').fill(folder)
    await page.locator('.ex-explorer-address input').press('Enter')
    await page
      .locator('.ex-file-row')
      .filter({ hasText: 'report.csv' })
      .getByRole('checkbox')
      .check()
    await page.getByTestId('shell-destination-agents').click()
    await page.getByRole('button', { name: /Copy coach.*Start chat/ }).click()
    await page
      .getByRole('textbox', { name: 'Message Nawa', exact: true })
      .fill('Improve this sentence')
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    await expect(page.locator('.pi-chat')).toContainText('Here is a clearer sentence.', {
      timeout: 55_000,
    })
    expect(JSON.stringify(requests.at(-1)?.messages)).toContain('Always suggest three edits.')
    // Compact model contexts expose additional authorized tools through the selector.
    const tools = requests.at(-1)?.tools as {
      function: {
        name: string
        parameters: { properties?: { names?: { items: { enum: string[] } } } }
      }
    }[]
    const available = new Set(
      tools.flatMap(({ function: tool }) =>
        tool.name === 'select_task_tools'
          ? (tool.parameters.properties?.names?.items.enum ?? [])
          : [tool.name],
      ),
    )
    for (const name of [
      'search_contents',
      'discover_datasets',
      'query_data',
      'query_sql',
      'inspect_result',
    ])
      expect(available).toContain(name)
    for (const name of [
      'prepare_data',
      'propose_table_policy',
      'export_sqlite',
      'create_xlsx',
      'apply_sheet_ops',
      'powershell',
      'bash',
      'start_command',
      'web_search',
    ])
      expect(available).not.toContain(name)
    await page.getByTestId('shell-destination-agents').click()
    await page.getByRole('button', { name: 'Edit Copy coach' }).click()
    await expect(panel.getByRole('textbox', { name: 'Instructions' })).toHaveValue(
      'Always suggest three edits.',
    )
    await panel.locator('.creator-caps summary').click()
    await expect(panel.getByLabel('Search attached files')).toBeChecked()
    await expect(panel.getByLabel('Data analysis')).toBeChecked()
    await panel.getByRole('textbox', { name: 'Instructions' }).fill('Explain each suggestion.')
    await panel.getByRole('button', { name: 'Save agent' }).click()
    await expect(panel.getByRole('status')).toContainText('Agent saved')
    await panel.getByRole('button', { name: 'Delete agent' }).click()
    await expect(panel).toContainText('Existing chats will keep their instructions')
    await panel.getByRole('button', { name: 'Delete agent' }).click()
    await expect(panel).not.toBeVisible()
    await expect(page.getByRole('button', { name: 'Edit Copy coach' })).toHaveCount(0)
  } finally {
    if (launched) await closeAndSaveVideo(launched, 'agent-creator')
    model.close()
  }
})
