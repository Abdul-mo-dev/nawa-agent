import { expect, test, type Locator } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchShell, closeAndSaveVideo, createNewFile, waitForPageWithUrl } from './helpers'

test('workspace and editor use independent reasoning choices when sending', async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), 'nawa-chat-reasoning-'))
  const folder = join(userDataDir, 'Research')
  await mkdir(folder)
  await writeFile(
    join(userDataDir, 'workspace-folders.json'),
    JSON.stringify({ version: 1, roots: [folder] }),
  )
  const requests: string[] = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const part of req) raw += part
    requests.push(JSON.parse(raw).reasoning_effort)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const delta of [
      { reasoning_content: 'private-native' },
      { content: '<thi' },
      { content: 'nk>private-inline</thi' },
      { content: 'nk>' },
      {
        content: [
          { type: 'reasoning', text: 'private-block' },
          { type: 'text', text: 'Request received.' },
        ],
      },
    ]) {
      res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta }] }) + '\n\n')
    }
    res.end('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
  })
  const launched = await launchShell({
    userDataDir,
    onboardingSeen: true,
    lang: 'en',
    videoDir: 'reasoning',
  })
  const { page } = launched
  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as { port: number }
    await page.evaluate(
      async (baseUrl) => {
        const settings = await window.aiOffice.getAiSettings()
        await window.aiOffice.setAiSettings({
          ...settings,
          chatModels: [
            {
              id: 'test-model',
              name: 'Analysis',
              provider: 'custom',
              config: {
                model: 'test-model',
                baseUrl,
                apiKey: 'test',
                policy: {
                  contextTokens: 131072,
                  reasoning: {
                    protocol: 'openai-effort',
                    levels: ['low', 'high'],
                    defaultLevel: 'default',
                  },
                },
              },
            },
          ],
        })
      },
      'http://127.0.0.1:' + port + '/v1',
    )
    async function send(panel: Locator, level: 'Low' | 'High') {
      const picker = panel.getByRole('button', { name: 'Chat model', exact: true })
      await expect(picker).not.toContainText(/Low|High/)
      await picker.click()
      await panel.getByRole('menuitemradio', { name: 'Analysis', exact: true }).click()
      await panel.getByRole('menuitemradio', { name: level, exact: true }).click()
      await expect(picker).toContainText(level)
      const start = requests.length
      const draft = panel.locator('.ai-input-box textarea')
      await draft.fill('Say hello')
      await draft.press('Enter')
      await expect(panel).toContainText('Request received.')
      await expect(panel).not.toContainText(/private-|<think>/)
      expect(new Set(requests.slice(start))).toEqual(new Set([level.toLowerCase()]))
    }
    await page.getByRole('treeitem', { name: 'Research', exact: true }).click()
    const workspace = page.locator('.nawa-workspace-panel[aria-label="Workspace chat"]')
    await send(workspace, 'High')
    await expect
      .poll(() =>
        page.evaluate(async (folder) => {
          const { conversations } = await window.nawaHistory.list({ folder })
          if (!conversations[0]) return []
          const data = await window.nawaHistory.export(conversations[0].id)
          return data.conversation.messages
            .filter((m) => m.role === 'assistant' && m.text)
            .map((m) => m.text)
        }, folder),
      )
      .toEqual(['Request received.'])
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            document.body.dataset.copied = text
          },
        },
      })
    })
    await workspace.locator('.chat-message-actions button[aria-label="Copy"]').last().click()
    await expect(page.locator('body')).toHaveAttribute('data-copied', 'Request received.')
    await page.getByTestId('shell-destination-recent').click()
    await page.getByRole('treeitem', { name: 'Research', exact: true }).click()
    await expect(workspace).toContainText('Request received.')
    await expect(workspace).not.toContainText(/private-|<think>/)
    await expect(workspace.getByRole('button', { name: 'Chat model', exact: true })).toContainText(
      'High',
    )
    await createNewFile(page, 'Document')
    const editor = await waitForPageWithUrl(launched.app, '://docs/')
    await send(editor.locator('.nawa-chat-panel'), 'Low')
  } finally {
    server.close()
    await closeAndSaveVideo(launched, 'reasoning')
  }
})
