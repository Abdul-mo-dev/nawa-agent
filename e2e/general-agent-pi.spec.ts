import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl, type LaunchedApp } from './helpers'

test('General agent on empty Home asks before executing a command, then returns its result to Pi', async () => {
  const shell = process.platform === 'win32' ? 'powershell' : 'bash'
  const command =
    process.platform === 'win32'
      ? "Set-Content -LiteralPath proof.txt -Value 'nawa-desktop-ok'; Get-Content -LiteralPath proof.txt"
      : "printf '%s\\n' 'nawa-desktop-ok' > proof.txt && cat proof.txt"
  let receivedOutput = false
  const model = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString())
    const result = body.messages.find((message: { role: string }) => message.role === 'tool')
    if (result) receivedOutput = JSON.stringify(result.content).includes('nawa-desktop-ok')
    const delta = result
      ? {
          role: 'assistant',
          content: receivedOutput ? 'The desktop command succeeded.' : 'The command failed.',
        }
      : {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'proof',
              type: 'function',
              function: {
                name: shell,
                arguments: JSON.stringify({ command }),
              },
            },
          ],
        }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const [update, reason] of [
      [delta, null],
      [{}, result ? 'stop' : 'tool_calls'],
    ]) {
      response.write(
        'data: ' +
          JSON.stringify({
            id: 'test',
            object: 'chat.completion.chunk',
            created: 1,
            model: body.model,
            choices: [{ index: 0, delta: update, finish_reason: reason }],
          }) +
          '\n\n',
      )
    }
    response.end('data: [DONE]\n\n')
  })
  let launched: LaunchedApp | undefined
  try {
    await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve))
    const address = model.address()
    if (!address || typeof address === 'string') throw new Error('Missing test model port.')
    launched = await launchShell({ onboardingSeen: true, videoDir: 'general-agent-pi' })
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
            id: 'pi-loopback',
            name: 'Local tool model',
            provider: 'custom',
            config: { apiKey: '', model: 'pi-fixture', baseUrl },
          },
        ]
        settings.defaultChatModelId = 'pi-loopback'
        await window.aiOffice.setAiSettings(settings)
      },
      'http://127.0.0.1:' + address.port + '/v1',
    )
    await page.screenshot({ path: test.info().outputPath('home.png') })
    await page.getByTestId('home-new-agent').click()
    await page
      .getByRole('textbox', { name: 'Message Pi…' })
      .fill('Create proof.txt with a shell command and check its contents.')
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    const approval = page.locator('.pi-approval')
    await expect(approval).toContainText('proof.txt')
    const timeline = page.locator('.pi-chat .directory-activity')
    await expect(timeline).toHaveCount(1)
    const disclosure = timeline.locator('.directory-activity-toggle')
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    await disclosure.click()
    await expect(timeline.locator('.directory-step.is-waiting')).toHaveCount(1)
    await page.screenshot({ path: test.info().outputPath('agent-review.png') })
    await disclosure.click()
    const route = page.getByTestId('shell-destination-files')
    await page.getByRole('combobox', { name: 'Chat mode', exact: true }).selectOption('workspace')
    await expect(approval).toBeHidden()
    await expect(page.locator('.ex-navigation .ex-run-state')).toHaveAccessibleName(/waiting/i)
    const note = join(launched.userDataDir, 'layout-note.md')
    await writeFile(note, '# Layout note\n')
    await page.evaluate((path) => window.aiOffice.openPath(path), note)
    const editor = await waitForPageWithUrl(launched.app, '://markdown/')
    await editor.locator('.doc-editor').click()
    await editor.keyboard.press('End')
    await editor.keyboard.type(' unsaved text')
    await expect(editor.locator('.doc-editor')).toContainText('unsaved text')
    await expect(page.locator('.ex-navigation .ex-run-state')).toHaveAccessibleName(/waiting/i)
    await route.click()
    await page.getByRole('combobox', { name: 'Chat mode', exact: true }).selectOption('agent')
    await expect(approval).toContainText('proof.txt')
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    const cwd = await page.evaluate(async () => (await window.nawaGeneralAgent.list())[0].cwd)
    const proof = join(cwd, 'proof.txt')
    expect(existsSync(proof)).toBe(false)
    for (const width of [1100, 1099, 720]) {
      await launched.app.evaluate(({ BrowserWindow }, value) => {
        BrowserWindow.getAllWindows()[0].setContentSize(value, 550)
      }, width)
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      if (!(await page.locator('.nawa-workspace-control-panel').isVisible()))
        await page.locator('.ex-file-controls .ex-assistant-toggle').click()
      await page.screenshot({ path: test.info().outputPath('agent-' + width + '.png') })
      await expect(
        approval.getByRole('button', { name: 'Allow once' }),
        'Allow once at width ' + width,
      ).toBeInViewport()
      await expect(approval.getByRole('button', { name: 'Deny' })).toBeInViewport()
      await expect(page.getByRole('button', { name: 'Stop task' })).toBeInViewport()
    }
    await approval.getByRole('button', { name: 'Allow once' }).click()
    await expect(page.locator('.pi-chat')).toContainText('The desktop command succeeded.')
    await disclosure.click()
    await expect(timeline.locator('.directory-step.is-completed')).toHaveCount(1)
    if (await page.locator('.nawa-workspace-control-panel.is-drawer').isVisible())
      await page.locator('.nawa-workspace-chat-header .ai-panel-collapse').click()
    await page.locator('.tab-bar .tab-item', { hasText: 'layout-note.md' }).click()
    await expect(editor.locator('.doc-editor')).toContainText('unsaved text')
    expect(await readFile(note, 'utf8')).toBe('# Layout note\n')
    await editor.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s')
    await expect.poll(() => readFile(note, 'utf8')).toContain('unsaved text')
    expect(receivedOutput).toBe(true)
    expect((await readFile(proof, 'utf8')).replace(/^\uFEFF/u, '').trim()).toBe('nawa-desktop-ok')
  } finally {
    model.closeAllConnections()
    await new Promise<void>((resolve) => model.close(() => resolve()))
    if (launched) await closeAndSaveVideo(launched, 'general-agent-pi')
  }
})
