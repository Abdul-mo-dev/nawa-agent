import { expect, test } from '@playwright/test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell } from './helpers'

test('Files shows multiple document roots, filters the current list, and retains editor and chat state', async () => {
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
    const filesButton = page.getByTestId('shell-destination-files')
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
    await expect(
      panel.locator('.nawa-section-header').getByTestId('shell-files-recent'),
    ).toBeVisible()
    await expect(
      panel.locator('.nawa-section-header').getByTestId('shell-files-starred'),
    ).toBeVisible()
    const filter = panel.getByRole('searchbox', { name: 'Filter files', exact: true })
    const add = panel.getByRole('button', { name: 'Add folder', exact: true })
    const remove = panel.getByRole('button', { name: 'Remove workspace folder', exact: true })
    expect((await add.boundingBox())!.x).toBeLessThan((await remove.boundingBox())!.x)
    expect((await remove.boundingBox())!.x).toBeLessThan((await filter.boundingBox())!.x)

    await tree.getByRole('button', { name: 'Expand folder · Nested', exact: true }).click()
    const document = tree.getByRole('treeitem', { name: 'budget-notes.md', exact: true })
    await expect(document).toBeVisible()
    await document.click()
    const documentTab = page.getByRole('tab', { name: 'budget-notes.md', exact: true })
    await expect(documentTab).toBeVisible()
    await expect(documentTab).toHaveAttribute('aria-selected', 'true')
    await expect(documentTab.locator('.tab-title')).toHaveCount(0)
    await expect(panel.locator('.ex-content-heading h1')).toHaveText('Nested')
    await expect(tree.getByRole('treeitem', { name: 'Archive', exact: true })).toBeVisible()
    await page.getByTestId('shell-show-chat').click()
    await expect(composer).toHaveValue(draft)
    await filesButton.click()
    await filter.fill('budget')
    await expect(panel.locator('.ex-file-row')).toHaveCount(1)
    const selected = panel
      .locator('.ex-file-row')
      .filter({ hasText: 'budget-notes.md' })
      .locator('input[type="checkbox"]')
    await selected.check()
    await page.getByTestId('shell-destination-home').click()
    await filesButton.click()
    await expect(filter).toHaveValue('budget')
    await expect(selected).toBeChecked()
    await filter.press('Escape')
    await expect(filter).toHaveValue('')
    await expect(panel.locator('.ex-file-row')).toHaveCount(2)
    await expect(selected).toBeChecked()
    await tree.getByRole('button', { name: 'Collapse folder · Documents', exact: true }).click()
    await expect(document).toHaveCount(0)
    await expect(tree.getByRole('treeitem', { name: 'archived.md', exact: true })).toBeVisible()
    await tree.getByRole('button', { name: 'Expand folder · Documents', exact: true }).click()
    await expect(document).toBeVisible()
    await tree.getByRole('treeitem', { name: 'Archive', exact: true }).click()
    await expect(panel.locator('.ex-content-heading h1')).toHaveText('Archive')
    await expect(panel.locator('.ex-file-row')).toContainText('archived.md')
    await expect(documentTab).toBeVisible()
    await expect(composer).toHaveValue(draft)
    await launched.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].setContentSize(960, 700)
    })
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(960)
    await expect(filter).toBeInViewport()
    await expect(page.getByTestId('shell-icon-rail')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('workspace-document-tree.png') })
  } finally {
    await closeAndSaveVideo(launched, 'workspace-document-tree')
  }
})
