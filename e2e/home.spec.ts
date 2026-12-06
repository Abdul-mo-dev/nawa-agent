// Modified for Nawa: product branding and upgrade compatibility.
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { launchShell, closeAndSaveVideo, screenshotPath } from './helpers'

test.describe('home screen', () => {
  test('shows Explorer navigation, contextual file controls and tab bar', async () => {
    const launched = await launchShell({ onboardingSeen: true, videoDir: 'home-basics' })
    const { page } = launched
    try {
      const home = page.getByTestId('shell-home')
      await expect(home.getByRole('heading', { level: 1, name: 'Home', exact: true })).toBeVisible()
      await expect(home.getByRole('button', { name: 'Open folder', exact: true })).toBeVisible()
      await expect(home.getByTestId('home-new-agent')).toBeVisible()
      await page.screenshot({ path: screenshotPath('home-overview') })
      const collapse = page.locator('.ex-nav-hide')
      await collapse.focus()
      await page.keyboard.press('Enter')
      const expand = page.locator('.ex-quick-nav.is-collapsed .ex-nav-toggle')
      await expect(expand).toBeFocused()
      await expand.press('Enter')
      await expect(collapse).toBeFocused()
      await home.getByTestId('home-new-agent').press('Enter')
      await expect(
        page
          .getByTestId('shell-agent')
          .getByRole('heading', { level: 2, name: 'General agent', exact: true }),
      ).toBeFocused()
      await page.getByTestId('shell-destination-files').click()
      await expect(page.getByRole('toolbar', { name: 'File commands' })).toHaveCount(0)
      await expect(page.locator('.ex-address-row .ex-layout-controls')).toBeVisible()
      await page.locator('.ex-content-heading .ex-new-button').click()
      for (const kind of ['Document', 'Spreadsheet', 'Presentation', 'Markdown', 'HTML', 'PDF']) {
        await expect(page.getByRole('menuitem', { name: kind, exact: true })).toBeVisible()
      }
      await expect(page.locator('.tab-bar .tab-item.tab-home')).toBeVisible()
    } finally {
      await closeAndSaveVideo(launched, 'home-basics')
    }
  })

  test('renders localized UI when NAWA_LANG=ja', async () => {
    const launched = await launchShell({
      onboardingSeen: true,
      lang: 'ja',
      videoDir: 'home-ja',
    })
    const { page } = launched
    try {
      await expect(
        page.getByTestId('shell-home').getByRole('heading', { name: 'ホーム', level: 1 }),
      ).toBeVisible()
      await page.screenshot({ path: screenshotPath('home-ja') })
      await page.getByTestId('shell-destination-files').click()
      await expect(page.locator('.ex-new-button')).toContainText('新規')
    } finally {
      await closeAndSaveVideo(launched, 'home-ja')
    }
  })

  test('recent files outside workspace folders do not request analytics status', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nawa-external-recent-'))
    const file = join(dir, 'external.md')
    await writeFile(file, '# External recent\n')
    try {
      const launched = await launchShell({
        onboardingSeen: true,
        openFile: file,
        videoDir: 'home-external-recent',
      })
      try {
        const { page } = launched
        await expect(page.locator('.tab-bar .tab-item:not(.tab-home)')).toHaveCount(1)
        await page.locator('.tab-bar .tab-item.tab-home').click()
        const home = page.getByTestId('shell-home')
        const recent = home
          .locator('section')
          .filter({ has: page.getByRole('heading', { name: 'Recent files' }) })
        await expect(recent.getByRole('button', { name: /external\.md/ })).toBeVisible()
        await recent.getByRole('button', { name: 'See all', exact: true }).click()
        const row = page.locator('.ex-file-row', { hasText: 'external.md' })
        await expect(row).toBeVisible()
        await expect(row.locator('.ex-column-indexed')).toHaveText('—')
        await expect(row.locator('.ex-column-data')).toHaveText('—')
      } finally {
        await closeAndSaveVideo(launched, 'home-external-recent')
      }
    } finally {
      await unlink(file)
      await rmdir(dir)
    }
  })
})
