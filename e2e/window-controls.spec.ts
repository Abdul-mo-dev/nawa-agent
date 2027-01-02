import { expect, test, type Page } from '@playwright/test'
import { closeAndSaveVideo, launchShell } from './helpers'

async function box(page: Page, selector: string) {
  const rect = await page.locator(selector).first().boundingBox()
  expect(rect, `${selector} is visible`).not.toBeNull()
  return rect!
}

test.skip(process.platform === 'darwin', 'macOS keeps its native traffic lights')

test('custom window controls follow the UI reading direction in RTL and LTR', async () => {
  const launched = await launchShell({
    onboardingSeen: true,
    lang: 'ar',
    videoDir: 'window-controls',
  })
  const { page } = launched
  try {
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.getByTestId('window-controls')).toBeVisible()
    await expect(page.locator('.tab-bar-caption-spacer')).toHaveCount(0)

    const viewportWidth = await page.evaluate(() => window.innerWidth)
    const labels = () =>
      page
        .locator('.window-controls .window-control-btn')
        .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')))

    // Arabic: sidebar and logo are on the right; controls mirror to the left and stay clear.
    expect(await labels()).toEqual(['تصغير', 'تكبير', 'إغلاق'])
    const arSidebar = await box(page, '.ex-explorer-navigation')
    const arControls = await box(page, '.window-controls')
    const arLogo = await box(page, 'img.nawa-brand-logo')
    expect(arSidebar.x).toBeGreaterThan(viewportWidth / 2)
    expect(arControls.x + arControls.width).toBeLessThanOrEqual(arSidebar.x + 1)
    expect(arLogo.width).toBeGreaterThan(0)
    expect(arLogo.x).toBeGreaterThanOrEqual(arSidebar.x)
    const logo = page.locator('img.nawa-brand-logo')
    const logoSrc = await logo.getAttribute('src')
    expect(logoSrc).toMatch(/\/logo(?:-[\w-]+)?\.png$/)
    const plus = page.locator('.tab-new-btn')
    await plus.click()
    const menu = page.getByRole('menu', { name: 'علامة تبويب جديدة' })
    await expect(menu.getByRole('menuitem', { name: 'وكيل مساحة العمل' })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'استخدام الكمبيوتر' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(plus).toBeFocused()

    // Switching the display language live keeps the controls at the inline end.
    await page.evaluate(() => window.aiOffice.setLanguage('en'))
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
    await expect(logo).toHaveAttribute('src', logoSrc!)
    await expect.poll(labels).toEqual(['Minimize', 'Maximize', 'Close'])
    const enSidebar = await box(page, '.ex-explorer-navigation')
    const enControls = await box(page, '.window-controls')
    expect(enSidebar.x).toBeLessThan(viewportWidth / 2)
    expect(enControls.x).toBeGreaterThanOrEqual(enSidebar.x + enSidebar.width)
    expect(enControls.x + enControls.width).toBeCloseTo(viewportWidth, 0)
  } finally {
    await closeAndSaveVideo(launched, 'window-controls')
  }
})
