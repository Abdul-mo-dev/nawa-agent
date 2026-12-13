// Modified for Nawa: product branding and upgrade compatibility.
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { launchShell, closeAndSaveVideo, screenshotPath } from './helpers'

test.describe('chat and workspace navigation', () => {
  test('starts with one Chat destination and opens Files beside it', async () => {
    const launched = await launchShell({ onboardingSeen: true, videoDir: 'home-basics' })
    const { page } = launched
    try {
      const section = page.locator('#shell-section-panel')
      const chatButton = page.getByTestId('shell-show-chat')
      const filesButton = page.getByTestId('shell-destination-files')
      await expect(section).toBeHidden()
      await expect(page.locator('.nawa-main-chat')).toBeVisible()
      await expect(chatButton).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByTestId('shell-destination-home')).toHaveCount(0)
      await expect(page.getByTestId('shell-destination-agent')).toHaveCount(0)
      await filesButton.click()
      await expect(
        section.getByRole('heading', { level: 2, name: 'Files', exact: true }),
      ).toBeVisible()
      await expect(section.getByTestId('shell-files-add')).toBeVisible()
      await expect(section.locator('.nawa-index-selected')).toBeVisible()
      await expect(section.getByTestId('shell-files-recent')).toBeVisible()
      await expect(section.getByTestId('shell-files-starred')).toBeVisible()
      const filter = page.getByRole('searchbox', { name: 'Filter files', exact: true })
      await expect(filter).toBeHidden()
      await section.getByTestId('shell-files-filter').click()
      await expect(filter).toBeFocused()
      await filter.press('Escape')
      await expect(filter).toBeHidden()
      await expect(section.locator('.ex-new-button, .ex-file-list')).toHaveCount(0)
      await page.screenshot({ path: screenshotPath('home-overview') })
      await filesButton.focus()
      await page.keyboard.press('Enter')
      await expect(section).toBeHidden()
      await expect(filesButton).toBeFocused()
      const mode = page.locator('.nawa-workspace-panel:not([hidden]) .nawa-chat-mode')
      await mode.selectOption('agent')
      await expect(mode).toHaveValue('agent')
      await filesButton.click()
      await chatButton.click()
      await expect(section).toBeHidden()
      await expect(mode).toHaveValue('agent')
      await expect(page.locator('.tab-bar .tab-item.tab-home')).toHaveCount(0)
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
      await expect(page.getByTestId('shell-show-chat')).toHaveAttribute('aria-label', 'チャット')
      await page.getByTestId('shell-destination-files').click()
      await expect(page.locator('#shell-section-title')).toHaveText('ファイル')
      await page.screenshot({ path: screenshotPath('home-ja') })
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
        await page.getByTestId('shell-show-chat').click()
        await page.getByTestId('shell-destination-files').click()
        await page.getByTestId('shell-files-recent').click()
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
