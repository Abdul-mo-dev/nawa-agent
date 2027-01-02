import { test, expect } from '@playwright/test'
import { launchShell, closeAndSaveVideo } from './helpers'

test('app zoom follows the window controls, keyboard and wheel, and survives reload', async () => {
  const launched = await launchShell({ onboardingSeen: true, lang: 'en', videoDir: 'window-zoom' })
  const { app, page } = launched
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
  try {
    const group = page.getByRole('group', { name: 'App zoom' })
    const reset = group.getByRole('button', { name: /Reset app zoom/ })
    const zoomIn = group.getByRole('button', { name: 'Zoom in' })
    const zoomOut = group.getByRole('button', { name: 'Zoom out' })
    const check = async (percent: number) => {
      await expect(reset).toHaveText(`${percent}%`)
      await expect
        .poll(() =>
          app.evaluate(({ BrowserWindow }) =>
            Math.round(100 * BrowserWindow.getAllWindows()[0].webContents.getZoomFactor()),
          ),
        )
        .toBe(percent)
    }
    await check(100)
    await zoomIn.click()
    await check(110)
    await page.keyboard.press(`${modifier}+Equal`)
    await check(125)
    await page.reload()
    await check(125)
    await page.keyboard.press(`${modifier}+Minus`)
    await check(110)
    await page.keyboard.press(`${modifier}+0`)
    await check(100)
    await zoomOut.click()
    await check(90)
    await reset.click()
    await check(100)
    await page.mouse.move(320, 230)
    await page.keyboard.down(modifier)
    await page.mouse.wheel(0, -100)
    await page.keyboard.up(modifier)
    await check(110)
    for (let i = 0; i < 7; i++) await page.keyboard.press(`${modifier}+Equal`)
    await check(200)
    await expect(zoomIn).toBeDisabled()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(720, 550))
    await expect(reset).toBeInViewport({ ratio: 1 })
    await page.keyboard.press(`${modifier}+0`)
    for (let i = 0; i < 5; i++) await page.keyboard.press(`${modifier}+Minus`)
    await check(70)
    await expect(zoomOut).toBeDisabled()
    await reset.click()
    await check(100)
    await page.getByTestId('shell-destination-recent').click()
    const chat = page.locator('.nawa-workspace-control-panel')
    if (!(await chat.isVisible())) await page.getByTestId('shell-show-chat').click()
    await expect(chat).toBeVisible()
    await zoomIn.click({ timeout: 4000 })
    await check(110)
    await reset.click({ timeout: 4000 })
    await check(100)
  } finally {
    await closeAndSaveVideo(launched, 'window-zoom')
  }
})
