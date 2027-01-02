import { expect, test } from '@playwright/test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  closeAndSaveVideo,
  launchShell,
  closeSettingsPage,
  openSettingsPage,
  waitForSettingsPage,
} from './helpers'

test('Settings uses one separate native window while Files, the active editor, and History retain their state', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nawa-settings-window-'))
  const documents = join(scratch, 'Documents')
  await mkdir(documents)
  const file = join(documents, 'settings-review.md')
  await writeFile(file, '# Keep this document open\n')
  const launched = await launchShell({
    onboardingSeen: true,
    settings: { defaultSaveDir: documents },
    openFile: file,
    videoDir: 'settings-window',
  })
  const { page, app } = launched
  const nativeEditor = () =>
    app.evaluate(({ BrowserWindow, WebContentsView }) => {
      for (const window of BrowserWindow.getAllWindows()) {
        const view = window.contentView.children.find(
          (child) =>
            child instanceof WebContentsView && child.webContents.getURL().includes('://markdown/'),
        )
        if (view) return { visible: view.getVisible(), bounds: view.getBounds() }
      }
      return null
    })
  const resizeMain = (width: number, height: number) =>
    app.evaluate(
      ({ BrowserWindow, WebContentsView }, size) => {
        const main = BrowserWindow.getAllWindows().find((window) =>
          window.contentView.children.some(
            (child) =>
              child instanceof WebContentsView &&
              child.webContents.getURL().includes('://markdown/'),
          ),
        )
        main!.setSize(size.width, size.height)
      },
      { width, height },
    )
  const settingsWindows = () =>
    app.evaluate(
      ({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().filter((window) =>
          /#settings(?:\?|$)/.test(window.webContents.getURL()),
        ).length,
    )
  try {
    const documentTab = page.getByRole('tab', { name: 'settings-review.md', exact: true })
    const section = page.locator('#shell-section-panel')
    await expect(documentTab).toBeVisible()
    await expect(documentTab.locator('.tab-title')).toHaveText('settings-review.md')
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(true)
    const markdown = app
      .context()
      .pages()
      .find((candidate) => candidate.url().includes('://markdown/'))!
    const initialBounds = (await nativeEditor())!.bounds
    let settings = await openSettingsPage(launched)
    await expect(settings.locator('.set-nav [role="tab"]')).toHaveCount(7)
    await expect(settings.locator('.set-window-host')).toBeVisible()
    await expect(settings.getByRole('tablist')).toHaveAttribute('aria-orientation', 'vertical')
    await expect(settings.locator('.set-header, .set-close')).toHaveCount(0)
    await expect(page.locator('.set-window-host, .set-panel-host, .set-overlay')).toHaveCount(0)
    await expect(section).toBeHidden()
    await expect.poll(settingsWindows).toBe(1)
    await expect.poll(nativeEditor).toEqual({ visible: true, bounds: initialBounds })
    await expect(documentTab).toHaveAttribute('aria-selected', 'true')
    await settings.locator('[role="tab"][data-section="about"]').click()
    const reused = await openSettingsPage(launched)
    expect(reused).toBe(settings)
    await expect(settings.locator('[role="tab"][data-section="about"]')).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect.poll(settingsWindows).toBe(1)
    await settings.screenshot({ path: test.info().outputPath('separate-settings-window.png') })

    // The editor deep link focuses this existing window and opens its AI & Models tab.
    await markdown.evaluate(() => window.markdownApi.openAiModelSettings())
    expect(await waitForSettingsPage(app)).toBe(settings)
    await expect(settings.locator('[role="tab"][data-section="aiModel"]')).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect.poll(nativeEditor).toEqual({ visible: true, bounds: initialBounds })
    await closeSettingsPage(launched, settings)
    await expect.poll(settingsWindows).toBe(0)

    // Opening Settings never replaces the current Files panel or changes editor geometry.
    await page.getByTestId('shell-destination-recent').click()
    await expect(section).toHaveAttribute('data-section', 'files')
    const filterButton = section.getByTestId('shell-files-filter')
    const filter = page.locator('#shell-file-filter')
    await filterButton.click()
    await filter.fill('settings')
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(false)
    await filter.press('Enter')
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(true)
    const filesBounds = (await nativeEditor())!.bounds
    settings = await openSettingsPage(launched)
    await expect(section).toHaveAttribute('data-section', 'files')
    await expect(filterButton).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(nativeEditor).toEqual({ visible: true, bounds: filesBounds })

    const historyButton = page.getByTestId('shell-destination-history')
    const historyPopup = page.locator('.nawa-history-panel')
    const mainBounds = (await page.locator('.nawa-shell-main').boundingBox())!
    await historyButton.click()
    await expect(historyPopup).toBeVisible()
    await expect(section).toHaveAttribute('data-section', 'files')
    await expect.poll(nativeEditor).toEqual({ visible: false, bounds: filesBounds })
    expect((await page.locator('.nawa-shell-main').boundingBox())!.width).toBeCloseTo(
      mainBounds.width,
      0,
    )
    await historyPopup.locator('.nawa-history-search-toggle').click()
    await expect(historyPopup.getByRole('searchbox')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(historyPopup).toHaveCount(0)
    await expect(historyButton).toBeFocused()
    await expect.poll(nativeEditor).toEqual({ visible: true, bounds: filesBounds })
    await expect(settings.locator('.set-window-host')).toBeVisible()
    await closeSettingsPage(launched, settings)
    await filterButton.click()
    await expect(filter).toHaveValue('settings')
    await filter.press('Escape')
    await expect(filterButton).toBeFocused()
    await page.getByTestId('shell-destination-recent').click()
    await expect(section).toBeHidden()

    await resizeMain(800, 760)
    await expect(page.getByTestId('nawa-explorer')).toHaveClass(/is-compact-shell/)
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(true)
    const compactEditor = await nativeEditor()
    settings = await openSettingsPage(launched)
    await expect.poll(nativeEditor).toEqual(compactEditor)
    await expect(section).toBeHidden()
    await historyButton.click()
    await expect(historyPopup).toBeVisible()
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(false)
    await historyButton.click()
    await expect(historyPopup).toHaveCount(0)
    await expect.poll(nativeEditor).toEqual(compactEditor)
    await expect(documentTab).toHaveAttribute('aria-selected', 'true')
    await page.screenshot({ path: test.info().outputPath('compact-editor-preserved.png') })
    await closeSettingsPage(launched, settings)
  } finally {
    await closeAndSaveVideo(launched, 'settings-window')
  }
})
