import { expect, test } from '@playwright/test'
import { launchShell, closeAndSaveVideo } from './helpers'
import { deskDiveTools, engines, supportsDeskDive } from '../apps/shell/src/shared/computer-use'

test('DeskDive managed setup exposes all six live tools in a scratch profile', async () => {
  test.skip(
    process.env.NAWA_TEST_DESKDIVE !== '1' || !supportsDeskDive(process.platform, process.arch),
    'Needs the release download and an interactive desktop',
  )
  test.setTimeout(150000)
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'deskdive-setup' })
  try {
    const { page } = launched
    await expect(page.getByRole('searchbox', { name: 'Search files' })).toBeVisible()
    await page.evaluate(() => window.nawaSettingsWindow!.open({ section: 'integrations' }))
    await page.getByRole('button', { name: 'Set up DeskDive', exact: true }).click()
    const form = page.locator('.set-computer form')
    await expect(form).toContainText(engines.deskdive.version)
    await form.getByRole('button', { name: 'Install and launch' }).click()
    const inventory = () =>
      page.evaluate(async () =>
        (await window.nawaGeneralAgent.mcpInventory()).servers.find((s) => s.name === 'deskdive'),
      )
    await expect.poll(async () => (await inventory())?.running, { timeout: 90000 }).toBe(true)
    const server = await inventory()
    expect(server?.tools.map((t) => t.name).sort()).toEqual([...deskDiveTools].sort())
    expect(server?.computer).toMatchObject({ limit: 50, engine: 'deskdive', skill: true })
    await page.evaluate(() => window.nawaGeneralAgent.manageMcp({ action: 'stopComputer' }))
    expect((await inventory())?.running).toBe(false)
    await page.evaluate(() =>
      window.nawaGeneralAgent.manageMcp({ action: 'remove', name: 'deskdive' }),
    )
    expect(await inventory()).toBeUndefined()
  } finally {
    await closeAndSaveVideo(launched, 'deskdive-setup')
  }
})
