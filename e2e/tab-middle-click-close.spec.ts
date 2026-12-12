import { test, expect } from '@playwright/test'
import { createNewFile, launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'

test.describe('tab bar', () => {
  test('middle-clicking a tab closes it', async () => {
    const launched = await launchShell({ onboardingSeen: true, videoDir: 'tab-middle-click-close' })
    const { app, page } = launched
    try {
      await createNewFile(page, 'Document')
      const editorTab = page.locator('.tab-bar .tab-item:not(.tab-home)')
      await expect(editorTab).toHaveCount(1)
      await waitForPageWithUrl(app, '://docs/')

      await page.getByTestId('shell-show-chat').click({ button: 'middle' })
      await expect(editorTab).toHaveCount(1)

      await editorTab.click({ button: 'middle' })
      await expect(editorTab).toHaveCount(0)
      await expect(page.getByTestId('shell-show-chat')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('.tab-home')).toHaveCount(0)
    } finally {
      await closeAndSaveVideo(launched, 'tab-middle-click-close')
    }
  })
})
