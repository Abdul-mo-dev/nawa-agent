import { expect, test } from '@playwright/test'
import { launchShell, closeAndSaveVideo } from './helpers'

test('Connections keeps one provider in view and preserves setup drafts at narrow widths', async () => {
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'connections-layout' })
  try {
    const settings = launched.page
    await expect(settings.getByRole('searchbox', { name: 'Search files' })).toBeVisible()
    await settings.evaluate(() => window.nawaSettingsWindow!.open({ section: 'connections' }))
    const pane = settings.locator('.connections-settings')
    const providers = pane.locator('.connection-providers button')
    const google = pane.locator('[data-setup-provider="google"] input').first()
    await expect(google).toBeVisible()
    await expect(pane.locator('.connection-provider-pane:visible')).toHaveCount(1)
    await settings.screenshot({ path: test.info().outputPath('connections-wide.png') })
    await google.fill('sample-draft')
    await providers.nth(1).click()
    await expect(google).toBeHidden()
    await expect(pane.locator('[data-setup-provider="microsoft"]')).toBeVisible()
    const handle = await launched.app.browserWindow(settings)
    await handle.evaluate((window) => {
      window.setMinimumSize(420, 480)
      window.setContentSize(640, 680)
    })
    await expect.poll(() => settings.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(640)
    await settings.screenshot({ path: test.info().outputPath('connections-narrow.png') })
    expect(await pane.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await providers.first().click()
    await expect(google).toHaveValue('sample-draft')
    await google.clear()
    await expect(
      settings.locator('.connection-setup-form:visible button[type=button]'),
    ).toHaveCount(0)
  } finally {
    await closeAndSaveVideo(launched, 'connections-layout')
  }
})
