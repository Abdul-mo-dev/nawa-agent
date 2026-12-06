import { expect, test, type Locator } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell, type LaunchedApp } from './helpers'

const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jh1sAAAAASUVORK5CYII=',
  'base64',
)
const richAnswer = [
  '### Delivery report',
  '',
  '| Check | Result |',
  '| --- | --- |',
  '| Review | Ready |',
  '',
  '```mermaid',
  'flowchart LR',
  '  draft[Draft] --> review[Review]',
  '```',
  '',
  '```html',
  '<section class="report"><strong>Release ready</strong></section>',
  '```',
  '',
  '```css',
  '.report { color: rgb(24, 90, 110); padding: 12px; min-height: 900px; }',
  '```',
  '',
  '![Local proof](proof.png)',
  '',
  '[Read the report](artifact:report.txt)',
  '',
  '[Review notes](artifact:notes.md)',
  '',
  '[Sales CSV](artifact:sales.csv)',
  '',
  '[Sales TSV](artifact:summary.tsv)',
  '',
  '[Project website](https://example.org/project)',
  '',
  '![Hosted proof](https://assets.example.org/demo.png)',
  '',
  'End of report.',
].join('\n')

test('Workspace and General Agent render the same inline report, including after reopening', async () => {
  test.setTimeout(120_000)
  const root = await mkdtemp(join(tmpdir(), 'nawa-inline-response-'))
  const documents = join(root, 'Documents')
  await mkdir(documents)
  async function seed(folder: string) {
    await writeFile(join(folder, 'proof.png'), pixel)
    await writeFile(
      join(folder, 'report.txt'),
      'The saved report is ready for review.\n' +
        Array.from({ length: 48 }, (_, i) => `Detail ${i + 1}`).join('\n'),
    )
    await writeFile(join(folder, 'notes.md'), '# Notes\n\n**Approved for testing**')
    await writeFile(join(folder, 'sales.csv'), 'Region,Result\n"Tokyo, Japan",17\n')
    await writeFile(join(folder, 'summary.tsv'), 'Region\tResult\nOsaka\t23\n')
  }
  await seed(documents)
  const piQuestion = 'Display the inline release report in General Agent.'
  const workspaceQuestion = 'Display the inline release report in Workspace Chat.'
  const prompts: { conversation: string; instructions: string }[] = []
  const model = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString())
    prompts.push({
      conversation: JSON.stringify(
        body.messages?.filter((m: { role: string }) => m.role === 'user'),
      ),
      instructions: JSON.stringify(
        body.messages?.filter(
          (m: { role: string }) => m.role === 'system' || m.role === 'developer',
        ),
      ),
    })
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const [content, finish_reason] of [
      [richAnswer.slice(0, 96), null],
      [richAnswer.slice(96), null],
      ['', 'stop'],
    ]) {
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'report',
            object: 'chat.completion.chunk',
            created: 1,
            model: 'local-test',
            choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason }],
          }) +
          '\n\n',
      )
    }
    res.end('data: [DONE]\n\n')
  })
  let launched: LaunchedApp | undefined
  try {
    await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve))
    const address = model.address()
    if (!address || typeof address === 'string') throw new Error('Missing loopback model.')
    launched = await launchShell({
      onboardingSeen: true,
      settings: { defaultSaveDir: documents },
      videoDir: 'chat-inline-response',
    })
    const { page } = launched
    if (await page.evaluate(async () => (await window.nawaRuntimeSetup!.inspect()).offer))
      await page
        .getByRole('dialog')
        .filter({ has: page.locator('.runtime-setup') })
        .locator('header button')
        .click()
    const session = await page.evaluate(
      async (baseUrl) => {
        const settings = await window.aiOffice.getAiSettings()
        settings.chatModels = [
          {
            id: 'inline-report',
            name: 'Inline report',
            provider: 'custom',
            config: { baseUrl, model: 'local-test', apiKey: '' },
          },
        ]
        settings.defaultChatModelId = 'inline-report'
        await window.aiOffice.setAiSettings(settings)
        window.dispatchEvent(new Event('nawa:models-changed'))
        const { id, cwd } = await window.nawaGeneralAgent.create()
        return { id, cwd }
      },
      'http://127.0.0.1:' + address.port + '/v1',
    )
    let remoteLoads = 0
    await page.route('https://assets.example.org/demo.png', async (route) => {
      remoteLoads++
      await route.fulfill({ contentType: 'image/png', body: pixel })
    })
    async function checkReply(reply: Locator) {
      await expect(reply).toContainText('End of report.')
      await expect(reply.getByRole('cell', { name: 'Ready' })).toBeVisible()
      await expect(reply.getByRole('link', { name: 'Project website' })).toHaveAttribute(
        'href',
        'https://example.org/project',
      )
      const html = reply.frameLocator('iframe[sandbox="allow-same-origin"]').first()
      await expect(html.getByText('Release ready', { exact: true })).toHaveCSS(
        'color',
        'rgb(24, 90, 110)',
      )
      const htmlPreview = reply.getByRole('figure', { name: 'HTML preview' })
      const resize = htmlPreview.getByRole('button', { name: 'Collapse preview' })
      await expect(resize).toHaveAttribute('aria-expanded', 'true')
      await expect(resize).toHaveText('')
      const frame = htmlPreview.locator('.chat-visual-frame')
      await expect(frame).toHaveCSS('border-width', '0px')
      await expect
        .poll(() => frame.evaluate((element) => element.clientHeight))
        .toBeGreaterThanOrEqual(924)
      await resize.click()
      const expand = htmlPreview.getByRole('button', { name: 'Expand preview' })
      await expect(expand).toHaveAttribute('aria-expanded', 'false')
      await expect(frame).toBeHidden()
      await expand.click()
      await expect
        .poll(() => frame.evaluate((element) => element.clientHeight))
        .toBeGreaterThanOrEqual(924)
      const localImage = reply.locator('.rich-response-image-host')
      await localImage.scrollIntoViewIfNeeded()
      await expect
        .poll(() =>
          localImage
            .getByRole('img', { name: 'Local proof' })
            .evaluateAll((images) =>
              images.some((el) => (el as HTMLImageElement).naturalWidth === 1),
            ),
        )
        .toBe(true)
      const diagram = reply.getByRole('figure', { name: 'Mermaid diagram' })
      await diagram.scrollIntoViewIfNeeded()
      await expect
        .poll(() =>
          diagram
            .getByRole('img', { name: 'Mermaid diagram' })
            .evaluateAll((images) =>
              images.some((img) => (img as HTMLImageElement).naturalWidth > 1),
            ),
        )
        .toBe(true)
      const artifact = async (name: string, ext: string) => {
        const card = reply.getByRole('region', { name, exact: true })
        await card.scrollIntoViewIfNeeded()
        await expect(card.getByRole('button', { name: 'Close preview' })).toHaveAttribute(
          'aria-expanded',
          'true',
        )
        await expect(card.locator('.ex-document-icon text')).toHaveText(ext)
        return card
      }
      const card = await artifact('Read the report', 'TXT')
      await expect(card).toHaveCSS('padding', '0px')
      await expect(card).toHaveCSS('border-width', '0px')
      await expect(card).toContainText('The saved report is ready for review.')
      const openReport = card.getByRole('button', { name: 'Read the report', exact: true })
      await expect(openReport).toBeEnabled()
      await expect(openReport.locator('.ex-document-icon text')).toHaveText('TXT')
      const fileContent = card.locator('.rich-response-filecontent')
      await expect
        .poll(() => fileContent.evaluate((element) => element.clientHeight))
        .toBeGreaterThan(900)
      const notes = await artifact('Review notes', 'MD')
      await expect(notes.locator('.ai-md strong')).toHaveText('Approved for testing')
      const csv = await artifact('Sales CSV', 'CSV')
      await expect(csv.getByRole('cell', { name: 'Tokyo, Japan' })).toBeVisible()
      await expect(csv.getByRole('cell', { name: '17' })).toBeVisible()
      const tsv = await artifact('Sales TSV', 'TSV')
      await expect(tsv.getByRole('cell', { name: 'Osaka' })).toBeVisible()
      await expect(tsv.getByRole('cell', { name: '23' })).toBeVisible()
    }
    await page.getByTestId('shell-destination-files').click()
    await page.getByRole('treeitem', { name: 'Documents', exact: true }).click()
    const panel = page.locator('.nawa-workspace-control-panel')
    if (!(await panel.isVisible()))
      await page.locator('.ex-file-controls .ex-assistant-toggle').click()
    await page.getByRole('combobox', { name: 'Chat mode', exact: true }).selectOption('agent')
    const pi = page.locator('.pi-chat')
    await pi.getByRole('textbox', { name: 'Message Pi…' }).fill(piQuestion)
    await pi.getByRole('button', { name: 'Send message' }).click()
    const piReply = pi.locator('[data-chat-rich-response]').last()
    await checkReply(piReply)
    await expect
      .poll(() =>
        page.evaluate(async (id) => (await window.nawaGeneralAgent.get(id)).cwd, session.id),
      )
      .toBe(documents)
    const history = page.locator('.ex-quick-nav .nawa-chat-history')
    await history.click()
    const agentHistory = page.getByRole('dialog', { name: 'Agent conversations', exact: true })
    await expect(agentHistory.locator(`[data-conversation-id="${session.id}"]`)).toHaveAttribute(
      'aria-current',
      'true',
    )
    await page.keyboard.press('Escape')
    expect(remoteLoads).toBe(0)

    await page.getByRole('combobox', { name: 'Chat mode', exact: true }).selectOption('workspace')
    for (const name of ['report.txt', 'proof.png', 'notes.md', 'sales.csv', 'summary.tsv'])
      await page.locator('.ex-file-row').filter({ hasText: name }).getByRole('checkbox').check()
    const ws = page.locator('.nawa-workspace-panel[aria-label="Workspace chat"]')
    await ws
      .getByRole('combobox', { name: 'Chat model', exact: true })
      .selectOption('inline-report')
    await ws.getByRole('textbox', { name: 'Message Nawa' }).fill(workspaceQuestion)
    await ws.getByRole('button', { name: 'Send', exact: true }).click()
    const workspaceReply = ws.locator('[data-chat-rich-response]').last()
    await checkReply(workspaceReply)
    expect(remoteLoads).toBe(0)
    await ws.getByRole('button', { name: /Load image from/ }).click()
    await expect.poll(() => remoteLoads).toBe(1)
    // The HTTPS server supplies no Access-Control-Allow-Origin header.
    await expect
      .poll(() =>
        workspaceReply
          .locator('img[alt="Hosted proof"]')
          .evaluateAll((images) =>
            images.some((img) => (img as HTMLImageElement).naturalWidth === 1),
          ),
      )
      .toBe(true)
    for (const question of [piQuestion, workspaceQuestion]) {
      const requests = prompts.filter((prompt) => prompt.conversation.includes(question))
      expect(requests.length).toBeGreaterThan(0)
      expect(
        requests.some(
          (prompt) =>
            prompt.instructions.includes('fenced mermaid diagram') &&
            prompt.instructions.includes('artifact:relative/path'),
        ),
      ).toBe(true)
    }
    const modelCalls = prompts.length
    await page.reload()
    await checkReply(workspaceReply)
    await expect(ws.getByRole('button', { name: /Load image from/ })).toBeVisible()
    await page.getByRole('combobox', { name: 'Chat mode', exact: true }).selectOption('agent')
    await history.click()
    await expect(agentHistory.locator(`[data-conversation-id="${session.id}"]`)).toHaveAttribute(
      'aria-current',
      'true',
    )
    await page.keyboard.press('Escape')
    await page
      .locator('.nawa-workspace-chat-header')
      .getByRole('button', { name: 'New agent chat' })
      .click()
    await expect(pi.locator('[data-chat-rich-response]')).toHaveCount(0)
    await history.click()
    await agentHistory.locator(`[data-conversation-id="${session.id}"]`).click()
    await checkReply(piReply)
    await expect(pi.getByRole('button', { name: /Load image from/ })).toBeVisible()
    expect(remoteLoads).toBe(1)
    expect(prompts).toHaveLength(modelCalls)
    const reportCard = piReply.getByRole('region', { name: 'Read the report', exact: true })
    await reportCard.getByRole('button', { name: 'Close preview' }).click()
    await reportCard.getByRole('button', { name: 'Read the report', exact: true }).click()
    await expect
      .poll(() =>
        page.evaluate(
          async (path) => {
            return (await window.aiOfficeTabs.list()).some((tab) => tab.filePath === path)
          },
          join(documents, 'report.txt'),
        ),
      )
      .toBe(true)
  } finally {
    if (launched) await closeAndSaveVideo(launched, 'chat-inline-response')
    model.closeAllConnections()
    await new Promise<void>((done) => model.close(() => done()))
  }
})
