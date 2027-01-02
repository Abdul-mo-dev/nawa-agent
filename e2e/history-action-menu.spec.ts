import { test, expect, type Page, type Locator } from '@playwright/test'
import { join } from 'node:path'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { CHAT_LABELS } from '../packages/ui/src/ChatMessageActions'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl, screenshotPath } from './helpers'

async function expectCompactScrollbar(list: Locator) {
  const metrics = await list.evaluate((element) => {
    const bar = getComputedStyle(element, '::-webkit-scrollbar')
    const thumb = getComputedStyle(element, '::-webkit-scrollbar-thumb')
    return {
      width: bar.width,
      height: bar.height,
      inset: getComputedStyle(element).paddingInlineEnd,
      color: thumb.backgroundColor,
    }
  })
  expect(metrics).toMatchObject({ width: '5px', height: '5px', inset: '0px' })
  expect(metrics.color).not.toBe('rgba(0, 0, 0, 0)')
}

async function visibleActions(menu: Locator, history: Locator, count: number) {
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem')).toHaveCount(count)
  await expect
    .poll(() =>
      menu.evaluate((element) => {
        const rect = element.getBoundingClientRect()
        return (
          rect.left >= 7 &&
          rect.top >= 7 &&
          rect.right <= innerWidth - 7 &&
          rect.bottom <= innerHeight - 7 &&
          [...element.querySelectorAll('[role="menuitem"]')].every((item) => {
            const bounds = item.getBoundingClientRect()
            const hit = document.elementFromPoint(
              bounds.x + bounds.width / 2,
              bounds.y + bounds.height / 2,
            )
            return hit != null && item.contains(hit)
          })
        )
      }),
    )
    .toBe(true)
  expect(await history.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(
    true,
  )
}

async function actionFlow(
  page: Page,
  history: Locator,
  trigger: Locator,
  menu: Locator,
  lang: 'en' | 'ja' | 'ar',
  shot: string,
) {
  const labels = CHAT_LABELS[lang]
  await trigger.scrollIntoViewIfNeeded()
  await trigger.click()
  await visibleActions(menu, history, shot.startsWith('workspace-') ? 7 : 6)
  await expect(menu.getByRole('menuitem', { name: labels.exportJson, exact: true })).toBeVisible()
  await page.keyboard.press('End')
  await expect(menu.getByRole('menuitem').last()).toBeFocused()
  await page.screenshot({ path: screenshotPath(shot) })
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(history).toBeVisible()
  await expect(trigger).toBeFocused()
  await trigger.click()
  await menu.getByRole('menuitem', { name: labels.rename, exact: true }).click()
  await expect(menu).toHaveCount(0)
  const title = history.getByRole('textbox', { name: labels.title, exact: true })
  await title.fill('Renamed from visible actions')
  await history.getByRole('button', { name: labels.saveTitle, exact: true }).click()
  await expect(history.getByText('Renamed from visible actions', { exact: true })).toBeVisible()
}

for (const lang of ['en', 'ja', 'ar'] as const) {
  test(`history row actions escape list clipping in workspace and file chat (${lang})`, async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'nawa-history-menu-'))
    const folder = join(scratch, 'History menu fixture'),
      userDataDir = join(scratch, 'state')
    await mkdir(folder)
    await mkdir(userDataDir)
    await writeFile(
      join(userDataDir, 'workspace-folders.json'),
      JSON.stringify({ version: 1, roots: [folder] }),
    )
    const launched = await launchShell({
      onboardingSeen: true,
      userDataDir,
      lang,
      videoDir: `history-menu-${lang}`,
    })
    const { page } = launched
    try {
      await page.getByRole('treeitem', { name: 'History menu fixture', exact: true }).click()
      await expect(page.getByTestId('files-history')).toBeVisible()
      await page.evaluate(async (folder) => {
        for (let index = 0; index < 18; index++) {
          const record = await window.nawaHistory.create({
            folder,
            folderName: 'History menu fixture',
          })
          await window.nawaHistory.rename(record.id, `Conversation ${index + 1}`)
        }
      }, folder)
      await page.getByTestId('files-history').click()
      const workspaceHistory = page.locator('.nawa-history-panel')
      await expect
        .poll(() => workspaceHistory.locator('.nawa-history-row').count())
        .toBeGreaterThanOrEqual(18)
      await expectCompactScrollbar(workspaceHistory.locator('.nawa-history-rows'))
      await actionFlow(
        page,
        workspaceHistory,
        workspaceHistory.locator('.nawa-history-row-actions > button').last(),
        page.locator('.nawa-history-actions-menu'),
        lang,
        `workspace-history-actions-${lang}`,
      )
      await workspaceHistory.locator('.nawa-history-heading > button').click()

      await page.evaluate(
        (path) => window.aiOffice.openPath(path),
        join(__dirname, 'assets/justify-pagegap-fr.docx'),
      )
      const editor = await waitForPageWithUrl(launched.app, '://docs/')
      const newChat = editor.locator('.nawa-chat-header .nawa-chat-new')
      await expect(newChat).toBeVisible()
      await editor.locator('.nawa-chat-options-button').click()
      await editor.locator('.nawa-chat-options-menu').getByRole('menuitem').last().click()
      const diagnostics = editor.locator('dialog.nawa-chat-diagnostics')
      await expect(diagnostics).toBeVisible()
      await expect(diagnostics.locator('pre')).toHaveText('[]')
      await editor.keyboard.press('Escape')
      await expect(diagnostics).not.toBeVisible()
      for (let index = 0; index < 18; index++) await newChat.click()
      await editor.locator('.editor-chat-history-menu-anchor > button').click()
      const fileHistory = editor.locator('.chat-history-panel')
      await expect
        .poll(() => fileHistory.locator('.chat-history-row').count())
        .toBeGreaterThanOrEqual(18)
      await expectCompactScrollbar(fileHistory)
      await actionFlow(
        editor,
        fileHistory,
        fileHistory.locator('.chat-history-actions-anchor > button').last(),
        editor.locator('.chat-history-actions-menu'),
        lang,
        `file-history-actions-${lang}`,
      )
    } finally {
      await closeAndSaveVideo(launched, `history-menu-${lang}`)
    }
  })
}
