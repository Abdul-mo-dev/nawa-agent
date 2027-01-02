import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  closeAndSaveVideo,
  launchShell,
  screenshotPath,
  waitForPageWithUrl,
  closeSettingsPage,
  openSettingsPage,
} from './helpers'

test('Japanese, Arabic and English previews mirror chat placement and fit a narrow dark window', async () => {
  const launched = await launchShell({
    onboardingSeen: true,
    lang: 'ja',
    settings: { aiPanelSide: 'right' },
    videoDir: 'preview-languages',
  })
  const { page } = launched
  try {
    await page.evaluate(
      (path) => window.aiOffice.openPath(path),
      resolve('test-files/extended-formats/sample.msg'),
    )
    const pane = page.getByRole('region', { name: 'ファイルのプレビュー', exact: true })
    await expect(pane.getByRole('button', { name: 'ファイルを閉じる', exact: true })).toBeVisible()
    const bounds = (await page.locator('.file-preview-pane').boundingBox())!
    for (const [language, option, close, direction] of [
      ['言語', 'العربية', 'إغلاق الملف', 'rtl'],
      ['اللغة', 'English', 'Close file', 'ltr'],
    ] as const) {
      const settingsPage = await openSettingsPage(launched, { section: 'general' })
      await settingsPage.getByRole('button', { name: language, exact: true }).click()
      await settingsPage.getByRole('option', { name: option, exact: true }).click()
      await closeSettingsPage(launched, settingsPage)
      await expect(
        page.locator('.file-preview-toolbar').getByRole('button', { name: close, exact: true }),
      ).toBeVisible()
      await expect(page.locator('.file-preview-toolbar')).toHaveCSS('direction', direction)
      const next = (await page.locator('.file-preview-pane').boundingBox())!
      expect(next.width).toBe(bounds.width)
      const sidebar = (await page.getByTestId('shell-icon-rail').boundingBox())!,
        chat = (await page.locator('.file-preview-ai').boundingBox())!,
        content = (await page.locator('.file-preview-content').boundingBox())!
      expect(direction === 'rtl' ? sidebar.x >= next.x + next.width : sidebar.x < next.x).toBe(true)
      expect(direction === 'rtl' ? chat.x < content.x : chat.x > content.x).toBe(true)
      await page.screenshot({ path: screenshotPath(`preview-language-${direction}`) })
    }
    const draft = page.locator('.preview-assistant textarea')
    await draft.fill('Keep this draft beside the preview')
    const main = await launched.app.browserWindow(page)
    await main.evaluate((win) => {
      if (win.isMaximized()) win.unmaximize()
      win.setContentSize(960, 680)
    })
    await page.getByTestId('shell-destination-recent').click()
    const showChat = page.getByRole('button', { name: 'File chat', exact: true })
    await expect(showChat).toBeVisible()
    await expect(draft).toBeHidden()
    const preview = page.locator('.file-preview-pane')
    await expect
      .poll(async () => (await page.locator('.file-preview-content').boundingBox())!.width)
      .toBeCloseTo((await preview.boundingBox())!.width, 0)
    await showChat.click()
    await expect(draft).toBeFocused()
    await expect(draft).toHaveValue('Keep this draft beside the preview')
    await page.getByRole('button', { name: 'Hide assistant', exact: true }).click()
    await expect(showChat).toBeFocused()
    await showChat.click()
    await page.getByTestId('shell-destination-recent').click()
    await expect(draft).toBeVisible()
    await expect(draft).toHaveValue('Keep this draft beside the preview')
    await page.evaluate(() => window.aiOffice.setTheme('dark'))
    await launched.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(760, 640),
    )
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThan(800)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    )
    await expect(page.locator('.file-preview-message')).toBeVisible()
    await page.screenshot({ path: screenshotPath('preview-narrow-dark') })
  } finally {
    await closeAndSaveVideo(launched, 'preview-languages')
  }
})

test('preview tabs bind email and image chat to the displayed file and retain separate history', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nawa-preview-chat-'))
  const first = join(scratch, 'first.eml'),
    second = join(scratch, 'second.eml'),
    image = join(scratch, 'picture.png')
  const email = (marker: string) =>
    `Subject: ${marker}\r\nFrom: sender@example.com\r\nTo: reader@example.com\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${marker}\r\n${'Long email content 日本語 العربية.\r\n'.repeat(1000)}`
  await writeFile(first, email('FIRST_MESSAGE_1'))
  await writeFile(second, email('SECOND_MESSAGE_2'))
  await copyFile(resolve('test-files/extended-formats/sample.png'), image)
  const efforts: (string | undefined)[] = []
  let imageInputs = 0
  let ocrReads = 0
  const readPaths: string[] = []
  const server = createServer(async (request, response) => {
    let raw = ''
    for await (const chunk of request) raw += chunk
    const body = JSON.parse(raw)
    efforts.push(body.reasoning_effort)
    const messages = body.messages as {
      role: string
      content?: string | { type: string; text?: string; image_url?: { url: string } }[]
    }[]
    const user = messages.filter((message) => message.role === 'user').at(-1)!
    const content = Array.isArray(user.content)
      ? user.content.map((item) => item.text || '').join('\n')
      : user.content || ''
    const tool = messages.at(-1)?.role === 'tool' ? messages.at(-1) : undefined
    let answer = '',
      call = false
    if (content.includes('"kind":"image"')) {
      const parts = Array.isArray(user.content) ? user.content : []
      if (parts.some((part) => part.image_url?.url.startsWith('data:image/jpeg;base64,'))) {
        imageInputs++
        answer = 'IMAGE_VISIBLE_3: I received the open image.'
      } else if (!tool) call = true
      else {
        const result = JSON.parse(String(tool.content))
        if (/NAWA\s+OCR\s+TEST/i.test(result.text)) ocrReads++
        answer = 'IMAGE_OCR_4: ' + result.text
      }
    } else if (!tool) call = true
    else {
      const result = JSON.parse(String(tool.content))
      readPaths.push(result.path)
      answer = result.text.includes('FIRST_MESSAGE_1')
        ? 'Email content is FIRST_MESSAGE_1.'
        : 'Email content is SECOND_MESSAGE_2.'
    }
    const delta = call
      ? {
          role: 'assistant',
          content: '<think>private-preview-tool</think>',
          tool_calls: [
            {
              index: 0,
              id: 'preview_read',
              type: 'function',
              function: { name: 'read_preview', arguments: '{}' },
            },
          ],
        }
      : { role: 'assistant', content: '<think>private-preview-answer</think>' + answer }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.write(
      `data: ${JSON.stringify({ id: 'preview-test', choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`,
    )
    response.write(
      `data: ${JSON.stringify({ id: 'preview-test', choices: [{ index: 0, delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }] })}\n\n`,
    )
    response.end('data: [DONE]\n\n')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'preview-chat' })
  const { page } = launched
  try {
    await page.evaluate(async (baseUrl) => {
      const settings = await window.aiOffice.getAiSettings()
      await window.aiOffice.setAiSettings({
        ...settings,
        defaultChatModelId: 'preview-test',
        chatModels: [
          {
            id: 'preview-test',
            name: 'Preview test',
            provider: 'custom',
            config: {
              baseUrl,
              model: 'preview-test',
              apiKey: 'test',
              policy: {
                vision: true,
                reasoning: {
                  protocol: 'openai-effort',
                  levels: ['low', 'high'],
                  defaultLevel: 'default',
                },
              },
            },
          },
          {
            id: 'preview-text',
            name: 'Text preview test',
            provider: 'custom',
            config: { baseUrl, model: 'preview-test', apiKey: 'test', policy: { vision: false } },
          },
        ],
      })
    }, `http://127.0.0.1:${port}/v1`)
    const open = async (path: string) => {
      await page.evaluate((path) => window.aiOffice.openPath(path), path)
      await expect(page.locator('.file-preview-toolbar strong')).toHaveText(
        path.split(/[\\/]/).pop()!,
      )
      await expect(page.locator('.preview-assistant textarea')).toBeVisible()
    }
    const ask = async (answer: string, model = 'preview-test') => {
      const assistant = page.locator('.preview-assistant')
      const picker = assistant.getByRole('button', { name: 'Chat model', exact: true })
      await picker.click()
      await assistant
        .getByRole('menuitemradio', {
          name: model === 'preview-test' ? 'Preview test' : 'Text preview test',
          exact: true,
        })
        .click()
      if (model === 'preview-test') {
        await expect(assistant.getByText('Reasoning effort', { exact: true })).toBeVisible()
        await assistant.getByRole('menuitemradio', { name: 'High', exact: true }).click()
        await expect(picker).toContainText('High')
      }
      const start = efforts.length
      await assistant.locator('textarea').fill('What is in this open file?')
      await assistant.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(assistant.getByRole('log')).toContainText(answer, { timeout: 30000 })
      await expect(assistant.getByRole('log')).not.toContainText('private-preview-')
      expect(efforts.length).toBeGreaterThan(start)
      expect(new Set(efforts.slice(start))).toEqual(
        new Set([model === 'preview-test' ? 'high' : undefined]),
      )
    }
    await open(first)
    const source = page.locator('.file-preview-message'),
      pane = page.locator('.file-preview-pane')
    const assistant = page.locator('.preview-assistant')
    await expect(assistant.locator('.nawa-chat-header .nawa-chat-new')).toBeVisible()
    await expect(assistant.locator('.nawa-chat-header .nawa-chat-history')).toBeVisible()
    await expect(assistant.locator('.nawa-chat-header .nawa-chat-conversation')).toHaveCount(0)
    await expect(assistant.locator('.nawa-chat-header .nawa-chat-brand')).toHaveCount(0)
    await expect(assistant.locator('.ai-input-box .ai-send-btn')).toBeVisible()
    await expect(assistant.locator('textarea')).toHaveCSS('min-height', '38px')
    expect(
      Math.abs((await assistant.locator('.ai-input-box').boundingBox())!.height - 60),
    ).toBeLessThanOrEqual(1)
    const contextButton = assistant.locator('.nawa-composer-toolbar .nawa-composer-add')
    await contextButton.click()
    const contextMenu = page.getByRole('region', { name: 'Add context', exact: true })
    await expect(contextMenu).toBeVisible()
    await expect(contextMenu.locator('.chat-source-status-file strong')).toHaveAttribute(
      'title',
      first,
    )
    await page.keyboard.press('Escape')
    await expect(contextMenu).toHaveCount(0)
    await expect(contextButton).toBeFocused()
    const width = (await source.boundingBox())!.width
    await source.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    expect((await source.boundingBox())!.width).toBe(width)
    await expect(page.getByRole('dialog', { name: 'File preview' })).toHaveCount(0)
    await ask('Email content is FIRST_MESSAGE_1.')
    await open(second)
    await expect(page.locator('.preview-assistant [role="log"]')).not.toContainText(
      'FIRST_MESSAGE_1',
    )
    await ask('Email content is SECOND_MESSAGE_2.')
    expect(readPaths).toEqual([first, second])
    await open(image)
    await expect(pane.locator('img')).toHaveJSProperty('naturalWidth', 800)
    await ask('IMAGE_VISIBLE_3')
    expect(imageInputs).toBeGreaterThan(0)
    await ask('IMAGE_OCR_4', 'preview-text')
    expect(ocrReads).toBe(1)
    expect(imageInputs).toBe(1)
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.aiOfficeTabs
            .list()
            .then((tabs) => tabs.filter((tab) => tab.kind === 'preview').length),
        ),
      )
      .toBe(3)
    await page.screenshot({ path: screenshotPath('preview-image-assistant') })
    const textFile = join(scratch, 'notes.txt')
    await writeFile(textFile, 'TEXT_EDITOR_5')
    await page.evaluate((path) => window.aiOffice.openPath(path), textFile)
    const textEditor = await waitForPageWithUrl(launched.app, '://markdown/')
    await expect(textEditor.locator('.cm-content')).toContainText('TEXT_EDITOR_5')
    await expect(page.locator('.file-preview-pane')).toHaveCount(0)
    await open(first)
    await expect(page.locator('.preview-assistant [role="log"]')).toContainText(
      'Email content is FIRST_MESSAGE_1.',
    )
    await expect(page.locator('.preview-assistant [role="log"]')).not.toContainText(
      'SECOND_MESSAGE_2',
    )
    expect(
      await page.evaluate(() =>
        window.aiOfficeTabs
          .list()
          .then((tabs) => tabs.filter((tab) => tab.kind === 'preview').length),
      ),
    ).toBe(3)
    await page.screenshot({ path: screenshotPath('preview-email-assistant') })
    await pane.getByRole('button', { name: 'Close file', exact: true }).click()
    await expect(page.evaluate((path) => window.nawaFilePreview.read(path), first)).rejects.toThrow(
      'Open this file',
    )
    expect(await readFile(first, 'utf8')).toBe(email('FIRST_MESSAGE_1'))
    expect(await readFile(second, 'utf8')).toBe(email('SECOND_MESSAGE_2'))
    const snapshot = await page.evaluate((path) => window.nawaFilePreview.read(path), image)
    await writeFile(image, await readFile(resolve('test-files/extended-formats/sample.tiff')))
    await expect(
      page.evaluate(({ path, hash }) => window.nawaFilePreview.recognizeText(path, hash!), {
        path: image,
        hash: snapshot.sourceHash,
      }),
    ).rejects.toThrow('file changed')
  } finally {
    await closeAndSaveVideo(launched, 'preview-chat')
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
