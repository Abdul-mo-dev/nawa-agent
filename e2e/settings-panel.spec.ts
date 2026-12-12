import { expect, test } from '@playwright/test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell } from './helpers'

test('Settings preserves the editor and History overlays it without changing document bounds', async () => {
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
  const nativeEditor = () =>
    app.evaluate(({ BrowserWindow, WebContentsView }) => {
      const view = BrowserWindow.getAllWindows()[0].contentView.children.find(
        (child) =>
          child instanceof WebContentsView && child.webContents.getURL().includes('://markdown/'),
      )
      return view ? { visible: view.getVisible(), bounds: view.getBounds() } : null
    })
  try {
    const documentTab = page.getByRole('tab', { name: 'settings-review.md', exact: true })
    const section = page.locator('#shell-section-panel')
    const settingsButton = page.getByTestId('shell-destination-settings')
    const panel = section.getByRole('region', { name: 'Settings', exact: true })
    await expect(documentTab).toBeVisible()
    await expect(documentTab).toHaveAttribute('aria-label', 'settings-review.md')
    await expect(documentTab.locator('.tab-title')).toHaveText('settings-review.md')
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(true)
    const markdown = app
      .context()
      .pages()
      .find((candidate) => candidate.url().includes('://markdown/'))!
    const documentTitle = markdown.locator('.nawa-document-title')
    await expect(documentTitle).toBeVisible()
    await expect(documentTitle.locator('.nawa-document-title-name')).toHaveText(
      'settings-review.md',
    )
    expect(
      await documentTitle.evaluate((node) =>
        node.previousElementSibling?.getAttribute('aria-label'),
      ),
    ).toBe('Save')
    const initialBounds = (await nativeEditor())!.bounds
    await settingsButton.click()
    await expect(panel).toBeVisible()
    await expect(page.locator('.set-overlay')).toHaveCount(0)
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(true)
    await expect
      .poll(async () => {
        const bounds = (await nativeEditor())!.bounds
        const sectionBounds = (await section.boundingBox())!
        return (
          bounds.x >= sectionBounds.x + sectionBounds.width - 1 &&
          bounds.width < initialBounds.width
        )
      })
      .toBe(true)
    await expect(page.getByTestId('shell-icon-rail')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('settings-beside-editor.png') })
    await section.locator('.nawa-section-close').click()
    await expect(panel).toHaveCount(0)
    await expect.poll(async () => (await nativeEditor())!.bounds.width).toBe(initialBounds.width)

    // The editor shortcut opens the same Settings section without changing document tabs.
    await markdown.evaluate(() => window.markdownApi.openAiModelSettings())
    await expect(panel).toBeVisible()
    await expect(panel.locator('.set-category-select')).toHaveValue('aiModel')
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(true)
    await documentTab.click()
    await expect(panel).toBeVisible()

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(800, 760))
    await expect(page.getByTestId('nawa-explorer')).toHaveClass(/is-compact-shell/)
    await expect(panel).toBeVisible()
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(false)
    await settingsButton.click()
    await expect(section).toBeHidden()
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(true)
    await page.screenshot({ path: test.info().outputPath('compact-editor-restored.png') })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800))

    await expect(page.getByTestId('nawa-explorer')).not.toHaveClass(/is-compact-shell/)
    await settingsButton.click()
    await expect(panel).toBeVisible()
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(true)
    const beforeHistory = (await nativeEditor())!.bounds
    const mainBounds = (await page.locator('.nawa-shell-main').boundingBox())!
    const historyButton = page.getByTestId('shell-destination-history')
    const historyPopup = page.locator('.nawa-history-panel')
    await historyButton.click()
    await expect(historyPopup).toBeVisible()
    await expect(historyPopup).toHaveAttribute('role', 'dialog')
    await expect(section).toHaveAttribute('data-section', 'settings')
    await expect(panel).toBeVisible()
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(false)
    expect((await nativeEditor())!.bounds).toEqual(beforeHistory)
    const historyBounds = (await page.locator('.nawa-shell-main').boundingBox())!
    expect(historyBounds.x).toBeCloseTo(mainBounds.x, 0)
    expect(historyBounds.width).toBeCloseTo(mainBounds.width, 0)
    const railBounds = (await page.getByTestId('shell-icon-rail').boundingBox())!
    expect((await historyPopup.boundingBox())!.x).toBeGreaterThanOrEqual(
      railBounds.x + railBounds.width,
    )
    await historyPopup.locator('input[type="search"]').focus()
    await page.keyboard.press('Escape')
    await expect(historyPopup).toHaveCount(0)
    await expect(historyButton).toBeFocused()
    await expect(panel).toBeVisible()
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(true)
    expect((await nativeEditor())!.bounds).toEqual(beforeHistory)
    await expect(documentTab).toHaveAttribute('aria-selected', 'true')
    await section.locator('.nawa-section-close').click()
    await expect(section).toBeHidden()

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(800, 760))
    await expect(page.getByTestId('nawa-explorer')).toHaveClass(/is-compact-shell/)
    const compactBounds = (await page.locator('.nawa-shell-main').boundingBox())!
    await historyButton.click()
    await expect(historyPopup).toBeVisible()
    await expect(section).toBeHidden()
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(false)
    const compactHistoryBounds = (await page.locator('.nawa-shell-main').boundingBox())!
    expect(compactHistoryBounds.x).toBeCloseTo(compactBounds.x, 0)
    expect(compactHistoryBounds.width).toBeCloseTo(compactBounds.width, 0)
    await historyButton.click()
    await expect(historyPopup).toHaveCount(0)
    await expect.poll(async () => (await nativeEditor())?.visible).toBe(true)
    await expect(documentTab).toHaveAttribute('aria-selected', 'true')
    await page.screenshot({ path: test.info().outputPath('history-preserves-editor.png') })
  } finally {
    await closeAndSaveVideo(launched, 'settings-panel')
  }
})
