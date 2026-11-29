// Modified for Nawa: real mind-map tools, interaction, exports and native save paths.
import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { buildBlankDocx } from '../packages/docx-engine/src'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl, screenshotPath } from './helpers'

const tree = {
  label: 'Project review',
  children: [
    { label: 'Overview', block: 0, children: [{ label: 'Delivery', block: 1 }] },
    { label: 'Risk controls', block: 2, children: [{ label: 'Verification', block: 3 }] },
  ],
}

for (const kind of ['docs', 'markdown'] as const) {
  test(`${kind} mind maps export, insert, undo and survive file save/reopen`, async () => {
    test.setTimeout(120_000)
    const scratch = await mkdtemp(join(tmpdir(), 'nawa-mindmap-'))
    const path = join(scratch, `review.${kind === 'docs' ? 'docx' : 'md'}`)
    if (kind === 'docs') {
      const zip = await JSZip.loadAsync(await buildBlankDocx())
      const xml = await zip.file('word/document.xml')!.async('string')
      const section = /<w:sectPr[\s\S]*?<\/w:sectPr>/.exec(xml)?.[0] ?? ''
      const body = [
        'Project review',
        'Delivery remains on schedule.',
        'Risk controls',
        'Verification protects the release.',
      ]
        .map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`)
        .join('')
      zip.file(
        'word/document.xml',
        xml.replace(/<w:body>[\s\S]*?<\/w:body>/, `<w:body>${body}${section}</w:body>`),
      )
      await writeFile(path, await zip.generateAsync({ type: 'nodebuffer' }))
    } else {
      await writeFile(
        path,
        '# Project review\n\nDelivery remains on schedule.\n\n## Risk controls\n\nVerification protects the release.\n',
      )
    }
    const requests: any[] = []
    const server = createServer(async (request, response) => {
      if (!request.url?.includes('chat/completions')) {
        response.setHeader('Content-Type', 'application/json')
        response.end('{"input_tokens":100}')
        return
      }
      let raw = ''
      for await (const chunk of request) raw += chunk
      const body = JSON.parse(raw)
      requests.push(body)
      const messages = body.messages as any[]
      const lastUser = messages.findLastIndex((message) => message.role === 'user')
      const hasResult = messages.slice(lastUser + 1).some((message) => message.role === 'tool')
      const delta = hasResult
        ? { role: 'assistant', content: 'The interactive map is ready.' }
        : {
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                id: `map-${requests.length}`,
                type: 'function',
                function: { name: 'generate_mindmap', arguments: JSON.stringify({ root: tree }) },
              },
            ],
          }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.write(
        `data: ${JSON.stringify({ id: 'mindmap-test', choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`,
      )
      response.write(
        `data: ${JSON.stringify({ id: 'mindmap-test', choices: [{ index: 0, delta: {}, finish_reason: hasResult ? 'stop' : 'tool_calls' }] })}\n\n`,
      )
      response.end('data: [DONE]\n\n')
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const port = (server.address() as { port: number }).port
    let launched: Awaited<ReturnType<typeof launchShell>> | undefined
    let closed = false
    try {
      launched = await launchShell({ onboardingSeen: true, videoDir: `mindmap-${kind}` })
      const shell = await waitForPageWithUrl(launched.app, '/shell/out/renderer/')
      await shell.evaluate(async (baseUrl) => {
        const settings = await window.aiOffice.getAiSettings()
        await window.aiOffice.setAiSettings({
          ...settings,
          defaultChatModelId: 'mindmap-test',
          chatModels: [
            {
              id: 'mindmap-test',
              name: 'Mind map test',
              provider: 'custom',
              config: {
                baseUrl,
                model: 'mindmap-test',
                apiKey: '',
                policy: { contextTokens: 65_536, outputTokens: 4096 },
              },
            },
          ],
        })
      }, `http://127.0.0.1:${port}/v1`)
      await shell.evaluate((file) => window.aiOffice.openPath(file), path)
      const page = await waitForPageWithUrl(launched.app, `://${kind}/`)
      const editor = page.locator('.ProseMirror').first()
      await expect(editor).toContainText('Verification protects the release.')
      await page
        .getByRole('combobox', { name: 'Chat model', exact: true })
        .selectOption('mindmap-test')
      await page.locator('.ai-starter').filter({ hasText: 'Create a mind map' }).click()
      const composer = page.locator('.ai-composer textarea')
      await expect(composer).toHaveValue(/mind map/)
      await composer.press('Enter')
      const card = page.locator('.ai-mindmap')
      await expect(card).toBeVisible()
      await expect(page.getByText('The interactive map is ready.', { exact: true })).toBeVisible()
      expect(
        requests[0].tools.some((tool: any) => tool.function?.name === 'generate_mindmap'),
      ).toBe(true)
      expect(
        requests[1].messages.findLast((message: any) => message.role === 'tool').content,
      ).toContain('5 nodes')
      await expect(card.locator('.ai-mindmap-node')).toHaveCount(5)
      const rootToggle = card.locator('.ai-mindmap-node.root .ai-mindmap-toggle')
      await rootToggle.click()
      await expect(card.locator('.ai-mindmap-node')).toHaveCount(1)
      await rootToggle.focus()
      await page.keyboard.press('Enter')
      await expect(card.locator('.ai-mindmap-node')).toHaveCount(5)
      await card.getByRole('button', { name: 'Zoom in', exact: true }).click()
      await card.getByRole('button', { name: 'Fit map to view', exact: true }).click()
      await card.locator('.ai-mindmap-node[aria-label="Risk controls"] .ai-mindmap-badge').click()
      expect(await page.evaluate(() => window.getSelection()?.toString())).toContain(
        'Risk controls',
      )
      await card.locator('.ai-mindmap-node[aria-label="Risk controls"]').click()
      await expect(composer).toHaveValue('Tell me about "Risk controls" in this document')
      expect(requests).toHaveLength(2)

      // Capture download blobs while exercising the real serializer/canvas, without OS download dialogs.
      await page.evaluate(() => {
        const state = window as unknown as {
          mapExports: Record<string, { mime: string; size: number; text: string; base64: string }>
        }
        state.mapExports = {}
        const blobs = new Map<string, Blob>()
        const createUrl = URL.createObjectURL.bind(URL)
        URL.createObjectURL = (value) => {
          const url = createUrl(value)
          if (value instanceof Blob) blobs.set(url, value)
          return url
        }
        const click = HTMLAnchorElement.prototype.click
        HTMLAnchorElement.prototype.click = function () {
          if (!this.download.startsWith('mindmap.')) return click.call(this)
          const name = this.download
          const blob = blobs.get(this.href)!
          void Promise.resolve(blob).then(async (blob) => {
            state.mapExports[name] = {
              mime: blob.type,
              size: blob.size,
              text: name.endsWith('.svg') ? await blob.text() : '',
              base64: name.endsWith('.png')
                ? btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())))
                : '',
            }
          })
        }
      })
      await card.getByRole('button', { name: 'Export SVG', exact: true }).click()
      const exports = () => page.evaluate(() => (window as any).mapExports)
      await expect
        .poll(async () => (await exports())['mindmap.svg']?.size ?? 0)
        .toBeGreaterThan(100)
      const lightSvg = (await exports())['mindmap.svg'].text
      await page.evaluate(() => {
        document.documentElement.setAttribute('data-theme', 'dark')
        delete (window as any).mapExports['mindmap.svg']
      })
      await card.getByRole('button', { name: 'Export SVG', exact: true }).click()
      await expect.poll(async () => (await exports())['mindmap.svg']?.text).toBe(lightSvg)
      expect(lightSvg).toContain('fill="#ffffff"')
      expect(lightSvg).not.toContain('var(--')
      await page.screenshot({ path: screenshotPath(`genoffice-mindmap-${kind}-dark`) })
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'))
      await card.getByRole('button', { name: 'Export PNG', exact: true }).click()
      await expect
        .poll(async () => (await exports())['mindmap.png']?.size ?? 0)
        .toBeGreaterThan(100)
      expect((await exports())['mindmap.png'].mime).toBe('image/png')
      await writeFile(
        screenshotPath(`genoffice-mindmap-${kind}-export`),
        Buffer.from((await exports())['mindmap.png'].base64, 'base64'),
      )
      await page.screenshot({ path: screenshotPath(`genoffice-mindmap-${kind}`) })

      await card.getByRole('button', { name: 'Insert into document', exact: true }).click()
      if (kind === 'docs') await expect(editor.locator('img[src^="data:image/png"]')).toHaveCount(1)
      else
        await expect(
          editor.locator('[data-type="codeBlock"], pre, .mermaid-block'),
        ).not.toHaveCount(0)
      await expect(editor).toContainText('Delivery remains on schedule.')
      await expect(editor).toContainText('Verification protects the release.')
      await editor.focus()
      await page.keyboard.press('ControlOrMeta+z')
      if (kind === 'docs') await expect(editor.locator('img[src^="data:image/png"]')).toHaveCount(0)
      else await expect(editor.locator('pre')).toHaveCount(0)
      await card.getByRole('button', { name: 'Insert into document', exact: true }).click()
      if (kind === 'docs') await expect(editor.locator('img[src^="data:image/png"]')).toHaveCount(1)
      await page.keyboard.press('ControlOrMeta+s')
      await expect
        .poll(async () => {
          if (kind === 'markdown') return (await readFile(path, 'utf8')).includes('```mermaid')
          const zip = await JSZip.loadAsync(await readFile(path))
          return Object.keys(zip.files).some(
            (name) => name.startsWith('word/media/') && name.endsWith('.png'),
          )
        })
        .toBe(true)
      await card.locator('.ai-mindmap-node[aria-label="Risk controls"] .ai-mindmap-badge').click()
      await expect(card.getByRole('status')).toContainText('document has changed')
      if (kind === 'markdown')
        await expect(
          editor.locator('.md-codeblock[data-diagram="rendered"] .md-diagram-preview svg'),
        ).toBeVisible()
      const profile = launched.userDataDir
      await closeAndSaveVideo(launched, `mindmap-${kind}`)
      closed = true
      launched = await launchShell({
        userDataDir: profile,
        openFile: path,
        videoDir: `mindmap-${kind}-reopen`,
      })
      closed = false
      const reopened = await waitForPageWithUrl(launched.app, `://${kind}/`)
      const reopenedShell = await waitForPageWithUrl(launched.app, '/shell/out/renderer/')
      const recoveredSettings = await reopenedShell.evaluate(() => window.aiOffice.getAiSettings())
      expect(recoveredSettings.defaultChatModelId).toBe('mindmap-test')
      expect(recoveredSettings.chatModels?.some((model) => model.id === 'mindmap-test')).toBe(true)
      await expect(reopened.locator('.ProseMirror').first()).toContainText(
        'Verification protects the release.',
      )
      if (kind === 'docs') await expect(reopened.locator('.ProseMirror img')).not.toHaveCount(0)
      else {
        expect(await readFile(path, 'utf8')).toContain('    Risk controls')
        await expect(
          reopened.locator('.md-codeblock[data-diagram="rendered"] .md-diagram-preview svg'),
        ).toBeVisible()
      }
      await expect(reopened.locator('.ai-mindmap')).toHaveCount(0)
      await reopened.screenshot({ path: screenshotPath(`genoffice-mindmap-${kind}-reopen`) })
      // Default may be displayed in the picker; it must resolve the saved model configuration.
      await reopened.locator('.ai-composer textarea').fill('Create a fresh mind map')
      await reopened.locator('.ai-composer textarea').press('Enter')
      await expect(reopened.locator('.ai-mindmap')).toBeVisible()
      await expect.poll(() => requests.length).toBe(4)
      await expect(
        reopened.getByText('The interactive map is ready.', { exact: true }).last(),
      ).toBeVisible()
    } finally {
      if (launched && !closed) await closeAndSaveVideo(launched, `mindmap-${kind}-final`)
      server.closeAllConnections()
      await new Promise<void>((done) => server.close(() => done()))
    }
  })
}
