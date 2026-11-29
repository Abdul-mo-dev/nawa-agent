import { expect, test } from '@playwright/test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell } from './helpers'

test('Settings shares the editor panel and restores native document views when switching back', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nawa-settings-panel-'))
  const documents = join(scratch, 'Documents')
  await mkdir(documents)
  const file = join(documents, 'settings-review.md')
  await writeFile(file, '# Keep this document open\n')
  const launched = await launchShell({
    onboardingSeen: true,
    settings: { defaultSaveDir: documents },
    openFile: file,
    videoDir: 'settings-panel',
  })
  const { page, app } = launched
  const nativeEditorVisible = () =>
    app.evaluate(({ BrowserWindow, WebContentsView }) => {
      const view = BrowserWindow.getAllWindows()[0].contentView.children.find(
        (child) =>
          child instanceof WebContentsView && child.webContents.getURL().includes('://markdown/'),
      )
      return view?.getVisible()
    })
  try {
    const documentTab = page.locator('.tab-item').filter({ hasText: 'settings-review.md' })
    await expect(documentTab).toBeVisible()
    await expect.poll(nativeEditorVisible).toBe(true)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const panel = page.getByRole('region', { name: 'Settings', exact: true })
    await expect(page.locator('.ex-center .set-panel')).toBeVisible()
    await expect(page.locator('.set-overlay')).toHaveCount(0)
    await expect.poll(nativeEditorVisible).toBe(false)
    await expect(page.locator('.ex-navigation')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('settings-in-editor.png') })
    await documentTab.click()
    await expect(panel).not.toBeVisible()
    await expect.poll(nativeEditorVisible).toBe(true)

    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(panel).toBeVisible()
    await panel.locator('.set-close').click()
    await expect(panel).toHaveCount(0)
    await expect.poll(nativeEditorVisible).toBe(true)

    // The editor's model-settings shortcut changes the active tab and requests a section together.
    const markdown = app
      .context()
      .pages()
      .find((candidate) => candidate.url().includes('://markdown/'))!
    await markdown.evaluate(() => window.markdownApi.openAiModelSettings())
    await expect(panel).toBeVisible()
    await expect(panel.locator('.set-nav-item.active')).toHaveText('AI & Models')
    await documentTab.click()
    await expect(panel).not.toBeVisible()
    await expect.poll(nativeEditorVisible).toBe(true)
    await page.screenshot({ path: test.info().outputPath('editor-restored.png') })

    await page.getByTestId('shell-destination-search').click()
    const search = page.locator('.ex-workspace-search')
    await expect(search).toBeVisible()
    const query = search.getByRole('searchbox')
    await query.fill('document')
    await search.locator('.file-search-settings').click()
    await expect(panel).toBeVisible()
    await expect(page.locator('.set-overlay')).toHaveCount(0)
    await expect(panel.locator('.set-nav-item.active')).toHaveText('AI Media & Search')
    await expect(search).not.toBeVisible()
    await panel.locator('.set-close').click()
    await expect(search).toBeVisible()
    await expect(query).toHaveValue('document')
  } finally {
    await closeAndSaveVideo(launched, 'settings-panel')
  }
})
