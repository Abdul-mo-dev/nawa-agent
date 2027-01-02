// Modified for Nawa: product branding and upgrade compatibility.
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { launchShell, closeAndSaveVideo, screenshotPath } from './helpers'

test.describe('chat and workspace navigation', () => {
  test('opens Files and Chat from Home in the same workspace tab', async () => {
    const launched = await launchShell({ onboardingSeen: true, videoDir: 'home-basics' })
    const { page } = launched
    try {
      const workspace = page.getByTestId('workspace-tab')
      await expect(workspace).toHaveText('Home')
      await expect(page.locator('.ex-quick-actions')).toBeVisible()
      await page.screenshot({ path: screenshotPath('home-overview') })
      const files = page.getByTestId('shell-destination-recent')
      await files.focus()
      await files.press('Enter')
      await expect(workspace).toHaveText('Workspace')
      await expect(page.getByTestId('shell-destination-recent')).toBeVisible()
      await expect(page.getByTestId('shell-destination-starred')).toBeVisible()
      const filter = page.locator('.ex-explorer-search input')
      await filter.fill('meeting notes')
      await page.getByTestId('shell-destination-chat').click()
      await expect(workspace).toHaveText('Chat')
      await expect(page.locator('#shell-agent-page')).toBeVisible()
      await expect(filter).toBeHidden()
      await files.click()
      await expect(filter).toHaveValue('meeting notes')
      await expect(page.locator('.tab-bar [role="tab"]')).toHaveCount(1)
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
      await expect(page.getByTestId('shell-destination-chat')).toHaveAttribute(
        'aria-label',
        'チャット',
      )
      await page.getByTestId('shell-destination-recent').click()
      await expect(page.getByTestId('workspace-tab')).toHaveText('ワークスペース')
      await page.screenshot({ path: screenshotPath('home-ja') })
      await expect(
        page
          .locator('.ex-explorer-navigation')
          .getByRole('button', { name: 'フォルダーを追加', exact: true }),
      ).toHaveAttribute('aria-label', 'フォルダーを追加')
      await expect(page.locator('.ex-command-bar')).toBeVisible()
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
        await page.getByTestId('shell-destination-recent').click()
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
