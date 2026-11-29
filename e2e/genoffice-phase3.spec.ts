import { test, expect, type Page } from '@playwright/test'
import { createServer, type ServerResponse } from 'node:http'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildBlankDocx } from '../packages/docx-engine/src'
import { createBlankPptx } from '../packages/pptx-engine/src'
import { buildEditFixture } from '../apps/sheets/tests/fixture-builder'
import { blankPdfBuffer } from '../apps/pdf/src/main/blank-pdf'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl, screenshotPath } from './helpers'

const A = 'PRIVATE_SKILL_A_GUIDANCE',
  B = 'PRIVATE_SKILL_B_GUIDANCE'
async function harness(name: string, all = false) {
  const root = await mkdtemp(join(tmpdir(), 'nawa-chat-skills-e2e-'))
  const skillA = join(root, 'style-a.md'),
    skillB = join(root, 'style-b.md')
  await writeFile(
    skillA,
    `---\nname: writing-style\ndescription: Word, Excel, PowerPoint, PDF, Markdown and HTML guidance\n---\nGive a short greeting for this request. ${A}\n`,
  )
  await writeFile(
    skillB,
    `---\nname: second-style\ndescription: Markdown greeting guidance\n---\nGive a short greeting for this request. ${B}\n`,
  )
  const files: Record<string, string> = { markdown: join(root, 'fixture.md') }
  await writeFile(files.markdown!, '# Skill fixture\n')
  if (all) {
    files.docs = join(root, 'fixture.docx')
    await writeFile(files.docs, await buildBlankDocx())
    files.sheets = join(root, 'fixture.xlsx')
    await writeFile(files.sheets, await buildEditFixture())
    files.slides = join(root, 'fixture.pptx')
    await writeFile(files.slides, await createBlankPptx())
    files.pdf = join(root, 'fixture.pdf')
    await writeFile(files.pdf, await blankPdfBuffer())
    files.html = join(root, 'fixture.html')
    await writeFile(files.html, '<!doctype html><html><body><h1>Skill fixture</h1></body></html>')
  }
  const requests: any[] = []
  let hold = false,
    release: (() => void) | null = null
  const server = createServer(async (request, response) => {
    if (!request.url?.includes('chat/completions')) {
      response.setHeader('Content-Type', 'application/json')
      response.end('{"input_tokens":100}')
      return
    }
    let raw = ''
    for await (const chunk of request) raw += chunk
    requests.push(JSON.parse(raw))
    const text = `Reply ${requests.length}`
    const finish = (out: ServerResponse) => {
      out.writeHead(200, { 'Content-Type': 'text/event-stream' })
      for (const [delta, reason] of [
        [{ role: 'assistant', content: text }, null],
        [{}, 'stop'],
      ] as const) {
        out.write(
          `data: ${JSON.stringify({ id: 'skill-test', choices: [{ index: 0, delta, finish_reason: reason }] })}\n\n`,
        )
      }
      out.end('data: [DONE]\n\n')
    }
    if (hold) {
      hold = false
      release = () => {
        finish(response)
        release = null
      }
    } else finish(response)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const port = (server.address() as { port: number }).port
  const launched = await launchShell({ onboardingSeen: true, videoDir: name }).catch(
    async (error) => {
      server.closeAllConnections()
      await new Promise<void>((done) => server.close(() => done()))
      throw error
    },
  )
  const shell = await waitForPageWithUrl(launched.app, '/shell/out/renderer/')
  await shell.evaluate(async (baseUrl) => {
    const settings = await window.aiOffice.getAiSettings()
    await window.aiOffice.setAiSettings({
      ...settings,
      defaultChatModelId: 'skill-test',
      chatModels: [
        {
          id: 'skill-test',
          name: 'Skill test',
          provider: 'custom',
          config: {
            baseUrl,
            model: 'skill-test',
            apiKey: 'test',
            policy: { contextTokens: 65_536, outputTokens: 4_096 },
          },
        },
      ],
    })
  }, `http://127.0.0.1:${port}/v1`)
  const pick = async (path: string) =>
    launched.app.evaluate(({ dialog }, selected) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [selected],
      })) as typeof dialog.showOpenDialog
    }, path)
  const open = async (kind: string) => {
    await shell.evaluate((path) => window.aiOffice.openPath(path), files[kind]!)
    const page = await waitForPageWithUrl(launched.app, `://${kind}/`)
    await expect(page.getByRole('button', { name: 'Skills', exact: true })).toBeVisible({
      timeout: 30_000,
    })
    await page.getByRole('combobox', { name: 'Chat model', exact: true }).selectOption('skill-test')
    return page
  }
  let appClosed = false
  const closeApp = async () => {
    if (!appClosed) {
      appClosed = true
      await closeAndSaveVideo(launched, name)
    }
  }
  const close = async () => {
    release?.()
    await closeApp()
    server.closeAllConnections()
    await new Promise<void>((done) => server.close(() => done()))
  }
  return {
    root,
    files,
    skillA,
    skillB,
    launched,
    shell,
    requests,
    pick,
    open,
    close,
    closeApp,
    hold: () => {
      hold = true
    },
    release: () => release?.(),
  }
}
async function attach(page: Page, id: string) {
  const button = page.getByRole('button', { name: 'Skills', exact: true })
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click()
  await page.getByRole('checkbox', { name: new RegExp(id) }).click()
  await page.locator('.ai-input-box textarea').first().click()
}
async function send(page: Page, text: string, reply: number) {
  await page.locator('.ai-input-box textarea').first().fill(text)
  await page.locator('.ai-input-box textarea').first().press('Enter')
  await expect(page.getByText(`Reply ${reply}`, { exact: true })).toBeVisible({ timeout: 30_000 })
}
async function importSkill(page: Page) {
  const button = page.getByRole('button', { name: 'Skills', exact: true })
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click()
  await page.getByRole('button', { name: 'Import skill file…', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: /writing-style/ })).toBeVisible()
}

test('imported instructions apply to one request in every editor and do not replay after reopening', async () => {
  test.setTimeout(240_000)
  const h = await harness('genoffice-skills-six-editors', true)
  try {
    let n = 0
    for (const kind of ['markdown', 'docs', 'sheets', 'slides', 'pdf', 'html']) {
      const page = await h.open(kind)
      if (kind === 'markdown') {
        await h.pick(h.skillA)
        await importSkill(page)
      }
      await attach(page, 'writing-style')
      await send(page, 'Greet me for this request.', ++n)
      expect(JSON.stringify(h.requests[n - 1].messages)).toContain(A)
      expect(h.requests[n - 1].tools.length).toBeGreaterThan(0)
      await expect(page.locator('.chat-skills-draft .chat-skill-chip')).toHaveCount(0)
      await send(page, 'Greet me again without attaching a skill.', ++n)
      expect(JSON.stringify(h.requests[n - 1])).not.toContain(A)
      await page.screenshot({ path: screenshotPath(`genoffice-chat-skills-${kind}`) })
    }
    await h.closeApp()
    const reopened = await launchShell({
      userDataDir: h.launched.userDataDir,
      openFile: h.files.markdown,
      videoDir: 'genoffice-skills-reopen',
    })
    try {
      const page = await waitForPageWithUrl(reopened.app, '://markdown/')
      await expect(page.locator('.chat-skill-chip')).toContainText('writing-style')
      await expect(page.locator('.chat-skills-draft .chat-skill-chip')).toHaveCount(0)
      await page.getByRole('button', { name: 'Skills', exact: true }).click()
      await expect(page.getByRole('checkbox', { name: /writing-style/ })).not.toBeChecked()
      await page.locator('.ai-input-box textarea').first().click()
      await send(page, 'Plain greeting after reopening', h.requests.length + 1)
      expect(JSON.stringify(h.requests.at(-1))).not.toContain(A)
      await page.screenshot({ path: screenshotPath('genoffice-chat-skills-reopen') })
    } finally {
      await closeAndSaveVideo(reopened, 'genoffice-skills-reopen')
    }
  } finally {
    await h.close()
  }
})

test('queued requests capture their own skills and Stop cancels a pending skill read', async () => {
  test.setTimeout(150_000)
  const h = await harness('genoffice-skills-queue-stop')
  try {
    const page = await h.open('markdown')
    await h.pick(h.skillA)
    await importSkill(page)
    await h.pick(h.skillB)
    await page.getByRole('button', { name: 'Import skill file…', exact: true }).click()
    await expect(page.getByRole('checkbox', { name: /second-style/ })).toBeVisible()
    await attach(page, 'writing-style')
    h.hold()
    await page.locator('.ai-input-box textarea').first().fill('First greeting')
    await page.locator('.ai-input-box textarea').first().press('Enter')
    await expect.poll(() => h.requests.length).toBe(1)
    await attach(page, 'second-style')
    await page.locator('.ai-input-box textarea').first().fill('Queued greeting')
    await page.locator('.ai-input-box textarea').first().press('Enter')
    await attach(page, 'writing-style')
    h.release()
    await expect(page.getByText('Reply 2', { exact: true })).toBeVisible({ timeout: 30_000 })
    expect(JSON.stringify(h.requests[0])).toContain(A)
    expect(JSON.stringify(h.requests[1])).toContain(B)
    expect(JSON.stringify(h.requests[1])).not.toContain(A)
    await expect(page.locator('.chat-skills-draft .chat-skill-chip')).toContainText('writing-style')
    await h.launched.app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('chat-skills:resolve')
      ipcMain.handle(
        'chat-skills:resolve',
        () =>
          new Promise((done) => {
            ;(globalThis as any).__releaseSkillRead = () =>
              done([{ name: 'writing-style', body: 'Pending skill body' }])
          }),
      )
    })
    await page.locator('.ai-input-box textarea').first().fill('Cancel this pending greeting')
    await page.locator('.ai-input-box textarea').first().press('Enter')
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
    await expect
      .poll(() => h.launched.app.evaluate(() => typeof (globalThis as any).__releaseSkillRead))
      .toBe('function')
    await page.getByRole('button', { name: 'Stop', exact: true }).click()
    await h.launched.app.evaluate(() => (globalThis as any).__releaseSkillRead?.())
    await page.waitForTimeout(300)
    expect(h.requests).toHaveLength(2)
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).not.toBeVisible()
    await send(page, 'Plain greeting after cancellation', 3)
    expect(JSON.stringify(h.requests[2])).not.toContain(A)
    expect(JSON.stringify(h.requests[2])).not.toContain(B)
    await page.screenshot({ path: screenshotPath('genoffice-chat-skills-stop') })
  } finally {
    await h.close()
  }
})
