// Modified for Nawa: product branding and upgrade compatibility.
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { launchShell, closeAndSaveVideo, screenshotPath } from './helpers'

test.describe('home screen', () => {
  test('starts with chat and opens compact Home and Files sections beside it', async () => {
    const launched = await launchShell({ onboardingSeen: true, videoDir: 'home-basics' })
    const { page } = launched
    try {
      const section = page.locator('#shell-section-panel')
      const homeButton = page.getByTestId('shell-destination-home')
      await expect(section).toBeHidden()
      await expect(page.locator('.nawa-main-chat')).toBeVisible()
      await homeButton.click()
      const home = page.getByTestId('shell-home')
      await expect(
        section.getByRole('heading', { level: 2, name: 'Home', exact: true }),
      ).toBeVisible()
      await expect(home.getByRole('button', { name: 'Open folder', exact: true })).toBeVisible()
      await expect(home.getByTestId('home-new-agent')).toBeVisible()
      await page.screenshot({ path: screenshotPath('home-overview') })
      await homeButton.focus()
      await page.keyboard.press('Enter')
      await expect(section).toBeHidden()
      await expect(homeButton).toBeFocused()
      await homeButton.press('Enter')
      await expect(home).toBeVisible()
      await home.getByTestId('home-new-agent').press('Enter')
      await expect(page.getByTestId('shell-agent')).toBeVisible()
      await expect(page.locator('.nawa-workspace-panel:not([hidden]) .nawa-chat-mode')).toHaveValue(
        'agent',
      )
      await page.getByTestId('shell-destination-files').click()
      await expect(page.getByRole('toolbar', { name: 'File commands' })).toHaveCount(0)
      await expect(section.getByTestId('shell-files-add')).toBeVisible()
      await expect(section.locator('.nawa-index-selected')).toBeVisible()
      await expect(section.getByTestId('shell-files-recent')).toBeVisible()
      await expect(section.getByTestId('shell-files-starred')).toBeVisible()
      await expect(
        section.getByRole('searchbox', { name: 'Filter files', exact: true }),
      ).toBeVisible()
      await expect(section.locator('.ex-new-button, .ex-file-list')).toHaveCount(0)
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
      await page.getByTestId('shell-destination-home').click()
      await expect(page.locator('#shell-section-title')).toHaveText('ホーム')
      await expect(
        page
          .getByTestId('shell-home')
          .getByRole('button', { name: 'フォルダーを開く', exact: true }),
      ).toBeVisible()
      await page.screenshot({ path: screenshotPath('home-ja') })
      await page.getByTestId('shell-destination-files').click()
      await expect(page.getByTestId('shell-files-add')).toHaveAttribute(
        'aria-label',
        'フォルダーを追加',
      )
      await expect(page.locator('.ex-new-button')).toHaveCount(0)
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
        await page.getByTestId('shell-destination-home').click()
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
