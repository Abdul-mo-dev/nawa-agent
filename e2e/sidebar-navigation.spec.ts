import { test, expect } from '@playwright/test'
import { launchShell, closeAndSaveVideo } from './helpers'

for (const [lang, removedLabel, backLabel] of [
  ['en', 'Ask AI', 'Back'],
  ['ja', 'AIに質問', '戻る'],
  ['ar', 'اسأل الذكاء الاصطناعي', 'رجوع'],
] as const) {
  test(`${lang}: desktop navigation exposes the four shell destinations`, async () => {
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
      await page.getByTestId('shell-destination-files').click()
      await page.locator('.ex-file-options').click()
      await expect(page.locator('.ex-menu')).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Original home', exact: true })).toHaveCount(
        0,
      )
      await page.keyboard.press('Escape')

      for (const destination of ['agent', 'files', 'home']) {
        const button = page.getByTestId('shell-destination-' + destination)
        await button.click()
        await expect(button).toHaveAttribute('aria-current', 'page')
        await expect(page.getByTestId('nawa-explorer')).toBeVisible()
        await expect(page.locator('.ex-navigation')).toBeVisible()
      }

      // Search keeps the workspace navigation and provides a visible exit.
      await page.getByTestId('shell-destination-search').click()
      await expect(page.locator('.ex-workspace-search')).toBeVisible()
      await expect(page.locator('.ex-navigation')).toBeVisible()
      await expect(page.getByTestId('shell-destination-search')).toHaveAttribute(
        'aria-current',
        'page',
      )
      await expect(page.getByRole('button', { name: removedLabel, exact: true })).toHaveCount(0)
      await expect(page.locator('.kb-ask')).toHaveCount(0)
      await page.getByRole('button', { name: backLabel, exact: true }).click()
      await expect(page.getByTestId('shell-home')).toBeVisible()
      await expect(page.locator('.ex-workspace-search')).toBeHidden()
      await expect(page.locator('.ex-quick-nav')).toBeVisible()
      await expect(page.getByTestId('shell-destination-search')).toBeFocused()
    } finally {
      await closeAndSaveVideo(launched, `sidebar-navigation-${lang}`)
    }
  })
}
