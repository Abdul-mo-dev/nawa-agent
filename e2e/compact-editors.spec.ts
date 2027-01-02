import { expect, test } from '@playwright/test'
import { closeAndSaveVideo, createNewFile, launchShell, waitForPageWithUrl } from './helpers'

for (const [kind, appId, lang] of [
  ['Document', 'docs', 'en'],
  ['Spreadsheet', 'sheets', 'ja'],
  ['Presentation', 'slides', 'ar'],
  ['PDF', 'pdf', 'ar'],
  ['Markdown', 'markdown', 'ja'],
  ['HTML', 'html', 'en'],
] as const) {
  test(`${kind} keeps the document and chat usable beside Files`, async () => {
    const session = await launchShell({ onboardingSeen: true, lang, videoDir: 'compact-' + appId })
    const { page, app } = session
    try {
      const main = await app.browserWindow(page)
      await main.evaluate((win) => {
        if (win.isMaximized()) win.unmaximize()
        win.setContentSize(1360, 820)
      })
      await createNewFile(page, kind)
      const editor = await waitForPageWithUrl(app, '://' + appId + '/')
      const draft = editor.locator('.ai-composer textarea').first()
      const rail = editor.locator('.ai-rail, .expand-copilot').first()
      const collapse = editor.locator('.ai-panel-collapse').first()
      const fits = () =>
        editor.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
      await expect(draft).toBeVisible({ timeout: 30000 })
      await draft.fill('Keep this draft across resizes')
      await page.getByTestId('shell-destination-recent').click()
      await main.evaluate((win) => win.setContentSize(960, 680))
      await expect(rail).toBeVisible()
      await expect.poll(fits).toBe(true)
      await expect(editor.locator('.zoom-slider').first()).toHaveAccessibleName(/.+/)
      if (appId === 'docs' || appId === 'slides') {
        const file = editor.locator('.ribbon-tab-file')
        await file.click()
        const menu = editor.locator('.file-menu')
        await expect(menu).toBeInViewport({ ratio: 0.98 })
        await expect(menu.locator('button').last()).toBeInViewport()
        await file.click()
        await expect(menu).toBeHidden()
      }
      if (appId !== 'html' && appId !== 'markdown') {
        const tabs = editor.locator('.ribbon-tabs').first()
        // A vertical mouse wheel must reach off-screen tabs without panning the page.
        await expect.poll(() => tabs.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
        const moved = await tabs.evaluate((el) => {
          el.scrollLeft = 0
          el.dispatchEvent(
            new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 120 }),
          )
          return Math.abs(el.scrollLeft)
        })
        expect(moved).toBeGreaterThan(0)
        await expect.poll(fits).toBe(true)
      }
      await rail.click()
      await expect(draft).toBeVisible()
      await expect(draft).toHaveValue('Keep this draft across resizes')
      await expect.poll(fits).toBe(true)
      await collapse.click()
      await expect(rail).toBeVisible()
      await main.evaluate((win) => win.setContentSize(1360, 820))
      await expect.poll(() => editor.evaluate(() => innerWidth)).toBeGreaterThan(640)
      await expect(rail).toBeVisible()
      await rail.click()
      await main.evaluate((win) => win.setContentSize(960, 680))
      await expect(rail).toBeVisible()
      await page.getByTestId('shell-destination-recent').click()
      await expect(draft).toBeVisible()
      await expect(draft).toHaveValue('Keep this draft across resizes')
    } finally {
      await closeAndSaveVideo(session, 'compact-' + appId)
    }
  })
}
