import { expect, test } from '@playwright/test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell } from './helpers'

test('Files uses one selectable document tree and retains editor and chat state', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nawa-document-tree-'))
  const documents = join(scratch, 'Documents')
  const archive = join(scratch, 'Archive')
  const nested = join(documents, 'Nested')
  const userDataDir = join(scratch, 'state')
  await Promise.all([mkdir(nested, { recursive: true }), mkdir(archive), mkdir(userDataDir)])
  await writeFile(join(nested, 'budget-notes.md'), '# Budget\n\nReview the annual budget.\n')
  await writeFile(join(nested, 'meeting-notes.md'), '# Meeting\n')
  await writeFile(join(archive, 'archived.md'), '# Archived\n')
  await writeFile(
    join(userDataDir, 'workspace-folders.json'),
    JSON.stringify({ version: 1, roots: [documents, archive] }),
  )
  const launched = await launchShell({
    userDataDir,
    onboardingSeen: true,
    settings: { defaultSaveDir: documents },
    videoDir: 'workspace-document-tree',
  })
  const { page } = launched
  try {
    const panel = page.locator('#shell-section-panel')
    const filesButton = page.getByTestId('shell-destination-recent')
    const composer = page.locator('.nawa-shell-main .nawa-workspace-panel:not([hidden]) textarea')
    const draft = 'Keep this chat while opening a document from either root.'
    await composer.fill(draft)
    await filesButton.click()
    const tree = panel.getByRole('tree', { name: 'Files', exact: true })
    await expect(tree).toBeVisible()
    await expect(tree.getByRole('treeitem', { name: 'Documents', exact: true })).toBeVisible()
    await expect(tree.getByRole('treeitem', { name: 'Archive', exact: true })).toBeVisible()
    await expect(tree.getByRole('treeitem', { name: 'archived.md', exact: true })).toBeVisible()
    await expect(panel.locator('.ex-root-tabs, [role="tablist"]')).toHaveCount(0)
    await expect(
      panel.getByRole('heading', { name: 'Workspace folders', exact: true }),
    ).toHaveCount(0)
    await expect(panel.locator('.ex-address-input, .ex-address-edit')).toHaveCount(0)
    await expect(page.getByTestId('shell-destination-search')).toHaveCount(0)
    await expect(page.locator('.ex-workspace-search')).toHaveCount(0)
    await expect(panel.locator('.ex-file-list, .ex-new-button')).toHaveCount(0)
    await expect(
      panel.locator('.nawa-section-header').getByTestId('shell-files-recent'),
    ).toBeVisible()
    await expect(
      panel.locator('.nawa-section-header').getByTestId('shell-files-starred'),
    ).toBeVisible()
    const filterButton = panel.getByTestId('shell-files-filter')
    const filter = page.getByRole('searchbox', { name: 'Filter files', exact: true })
    const add = panel.getByTestId('shell-files-add')
    const index = panel.locator('.nawa-files-header-actions .nawa-index-selected')
    const recent = panel.getByTestId('shell-files-recent')
    expect((await add.boundingBox())!.x).toBeLessThan((await index.boundingBox())!.x)
    expect((await index.boundingBox())!.x).toBeLessThan((await recent.boundingBox())!.x)
    await expect(tree.getByTestId('shell-root-remove')).toHaveCount(2)
    const archiveRoot = tree.getByRole('treeitem', { name: 'Archive', exact: true })
    const remove = archiveRoot.getByRole('button', {
      name: 'Remove workspace folder: Archive',
      exact: true,
    })
    const rootBounds = (await archiveRoot.boundingBox())!
    const removeBounds = (await remove.boundingBox())!
    expect(removeBounds.x + removeBounds.width).toBeGreaterThanOrEqual(
      rootBounds.x + rootBounds.width - 6,
    )

    await tree.getByRole('button', { name: 'Expand folder · Nested', exact: true }).click()
    const document = tree.getByRole('treeitem', { name: 'budget-notes.md', exact: true })
    await expect(document).toBeVisible()
    const appMenu = page.locator('.tab-app-menu-btn')
    const menuBefore = await appMenu.boundingBox()
    const rootCheck = tree
      .getByRole('treeitem', { name: 'Documents', exact: true })
      .getByRole('checkbox')
    const nestedCheck = tree
      .getByRole('treeitem', { name: 'Nested', exact: true })
      .getByRole('checkbox')
    await rootCheck.check()
    await expect(nestedCheck).toBeChecked()
    await expect(document.getByRole('checkbox')).toBeChecked()
    await expect(tree.getByRole('checkbox', { checked: true })).toHaveCount(4)
    await document.getByRole('checkbox').uncheck()
    await expect
      .poll(() => rootCheck.evaluate((el: HTMLInputElement) => el.indeterminate))
      .toBe(true)
    await document.getByRole('checkbox').check()
    await expect(rootCheck).toBeChecked()
    await nestedCheck.uncheck()
    await expect(tree.getByRole('checkbox', { checked: true })).toHaveCount(0)
    await document.click()
    const documentTab = page.getByRole('tab', { name: 'budget-notes.md', exact: true })
    await expect(documentTab).toBeVisible()
    await expect(documentTab).toHaveAttribute('aria-selected', 'true')
    await expect(documentTab.locator('.tab-title')).toHaveText('budget-notes.md')
    await expect.poll(() => appMenu.boundingBox()).toEqual(menuBefore)
    await tree.getByRole('treeitem', { name: 'meeting-notes.md', exact: true }).click()
    const secondTab = page.getByRole('tab', { name: 'meeting-notes.md', exact: true })
    await expect(secondTab).toHaveAttribute('aria-selected', 'true')
    const panelBefore = await panel.boundingBox()
    await secondTab.locator('.tab-close').click()
    await expect(secondTab).toHaveCount(0)
    await expect(documentTab).toHaveAttribute('aria-selected', 'true')
    await expect.poll(() => appMenu.boundingBox()).toEqual(menuBefore)
    await expect.poll(() => panel.boundingBox()).toEqual(panelBefore)
    await expect(panel.locator('.nawa-file-location')).toHaveText('Nested')
    await expect(panel.locator('.ex-file-list')).toHaveCount(0)
    await expect(tree.getByRole('treeitem', { name: 'Archive', exact: true })).toBeVisible()
    await page.getByTestId('shell-show-chat').click()
    await expect(composer).toHaveValue(draft)
    await filesButton.click()
    await filterButton.click()
    await filter.fill('budget')
    await filter.press('Enter')
    await expect(tree.locator('[data-kind="file"]')).toHaveCount(1)
    const selected = document.getByRole('checkbox')
    await selected.check()
    await page.getByTestId('shell-show-chat').click()
    await filesButton.click()
    await expect(filterButton).toHaveAttribute('aria-pressed', 'true')
    await filterButton.click()
    await expect(filter).toHaveValue('budget')
    await expect(selected).toBeChecked()
    await filter.press('Escape')
    await expect(filter).toBeHidden()
    await expect(filterButton).toHaveAttribute('aria-pressed', 'false')
    await expect(tree.locator('[data-kind="file"]')).toHaveCount(3)
    await expect(selected).toBeChecked()
    await filterButton.click()
    await filter.fill('no-such-name')
    await filter.press('Enter')
    const empty = panel.locator('.nawa-filter-empty')
    await expect(empty).toContainText('No matching files in expanded folders.')
    await empty.getByRole('button', { name: 'Clear search' }).click()
    await expect(filterButton).toBeFocused()
    await expect(empty).toHaveCount(0)
    await expect(tree.locator('[data-kind="file"]')).toHaveCount(3)
    await expect(selected).toBeChecked()
    await tree.getByRole('button', { name: 'Collapse folder · Documents', exact: true }).click()
    await expect(document).toHaveCount(0)
    await expect(tree.getByRole('treeitem', { name: 'archived.md', exact: true })).toBeVisible()
    await tree.getByRole('button', { name: 'Expand folder · Documents', exact: true }).click()
    await expect(document).toBeVisible()
    await tree.getByRole('treeitem', { name: 'Archive', exact: true }).click()
    await expect(panel.locator('.nawa-file-location')).toHaveText('Archive')
    await expect(tree.getByRole('treeitem', { name: 'archived.md', exact: true })).toBeVisible()
    await expect(panel.locator('.ex-file-list')).toHaveCount(0)
    await expect(documentTab).toBeVisible()
    await expect(composer).toHaveValue(draft)
    await launched.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].setContentSize(960, 700)
    })
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(960)
    await filterButton.click()
    await expect(filter).toBeInViewport()
    await filter.press('Escape')
    await expect(page.getByTestId('shell-icon-rail')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('workspace-document-tree.png') })
  } finally {
    await closeAndSaveVideo(launched, 'workspace-document-tree')
  }
})
