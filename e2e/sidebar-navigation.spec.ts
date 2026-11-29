import { test, expect } from '@playwright/test'
import { launchShell, closeAndSaveVideo } from './helpers'

for (const [lang, removedLabel, backLabel] of [
  ['en', 'Ask AI', 'Back to files'],
  ['ja', 'AIに質問', 'ファイルに戻る'],
  ['ar', 'اسأل الذكاء الاصطناعي', 'العودة إلى الملفات'],
] as const) {
  test(`${lang}: sidebar navigation has no standalone Ask AI screen`, async () => {
    const launched = await launchShell({
      onboardingSeen: true,
      lang,
      videoDir: `sidebar-navigation-${lang}`,
    })
    const { page } = launched
    try {
      const navigation = page.locator('.ex-quick-nav')
      await expect(navigation.locator('button')).toHaveCount(4)
      await expect(page.getByRole('button', { name: removedLabel, exact: true })).toHaveCount(0)
      await page.locator('.ex-file-options').click()
      await expect(page.locator('.ex-menu')).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Original home', exact: true })).toHaveCount(
        0,
      )
      await page.keyboard.press('Escape')

      for (const index of [1, 2, 0]) {
        const button = navigation.locator('button').nth(index)
        await button.click()
        await expect(button).toHaveAttribute('aria-current', 'page')
        await expect(page.getByTestId('nawa-explorer')).toBeVisible()
        await expect(page.locator('.ex-navigation')).toBeVisible()
      }

      // Search keeps the workspace navigation and provides a visible exit.
      await navigation.locator('button').nth(3).click()
      await expect(page.locator('.ex-workspace-search')).toBeVisible()
      await expect(page.locator('.ex-navigation')).toBeVisible()
      await expect(navigation.locator('button').nth(3)).toHaveAttribute('aria-current', 'page')
      await expect(page.getByRole('button', { name: removedLabel, exact: true })).toHaveCount(0)
      await expect(page.locator('.kb-ask')).toHaveCount(0)
      await page.getByRole('button', { name: backLabel, exact: true }).click()
      await expect(page.locator('.ex-workspace-search')).toHaveCount(0)
      await expect(page.locator('.ex-quick-nav')).toBeVisible()
      await expect(navigation.locator('button').nth(3)).toBeFocused()
    } finally {
      await closeAndSaveVideo(launched, `sidebar-navigation-${lang}`)
    }
  })
}
