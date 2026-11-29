import { expect, test } from '@playwright/test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell } from './helpers'

test('search preserves workspace folders, selection and routes back to files', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nawa-search-navigation-'))
  const documents = join(scratch, 'Documents')
  const archive = join(scratch, 'Archive')
  const nested = join(documents, 'Nested')
  const userDataDir = join(scratch, 'state')
  await Promise.all([mkdir(nested, { recursive: true }), mkdir(archive), mkdir(userDataDir)])
  await writeFile(join(nested, 'budget-notes.md'), '# Budget\n\nReview the annual budget.\n')
  await writeFile(join(archive, 'archived.md'), '# Archived\n')
  await writeFile(
    join(userDataDir, 'workspace-folders.json'),
    JSON.stringify({ version: 1, roots: [documents, archive] }),
  )
  const launched = await launchShell({
    userDataDir,
    onboardingSeen: true,
    settings: { defaultSaveDir: documents },
    videoDir: 'workspace-search-navigation',
  })
  const { page } = launched
  try {
    const navigation = page.locator('.ex-navigation')
    const searchButton = page.getByTestId('shell-destination-search')
    await page.getByRole('treeitem', { name: 'Documents', exact: true }).click()
    await page.locator('.ex-file-row').filter({ hasText: 'Nested' }).dblclick()
    const selected = page
      .locator('.ex-file-row')
      .filter({ hasText: 'budget-notes.md' })
      .locator('input[type="checkbox"]')
    await selected.check()
    const before = await navigation.boundingBox()
    const search = page.locator('.ex-workspace-search')
    const query = search.getByRole('searchbox')
    const expectFolders = async () => {
      await expect(navigation).toBeVisible()
      await expect(navigation.getByRole('tab', { name: 'Documents', exact: true })).toBeVisible()
      await expect(navigation.getByRole('tab', { name: 'Archive', exact: true })).toBeVisible()
      expect((await navigation.boundingBox())!.width).toBeCloseTo(before!.width, 0)
      await expect(page.locator('.home.workspace-home')).toHaveCount(0)
    }
    const expectSelection = async () => {
      await expect(search).toBeHidden()
      await expect(page.locator('.ex-files-screen .ex-content-heading h1')).toHaveText('Nested')
      await expect(selected).toBeChecked()
    }

    await searchButton.click()
    await expect(search).toBeVisible()
    await expectFolders()
    await expect(query).toBeFocused()
    await query.fill('budget')
    await expect(search.locator('.search-row')).toHaveCount(1)
    await page.screenshot({ path: test.info().outputPath('workspace-search.png') })
    await search.locator('.search-row').focus()
    await page.keyboard.press('Delete')
    await expect(page.locator('.ex-dialog-backdrop')).toHaveCount(0)
    await search.getByRole('button', { name: 'Back to files', exact: true }).click()
    await expectSelection()
    await expect(searchButton).toBeFocused()

    await searchButton.click()
    await query.fill('budget')
    await query.press('Escape')
    await expect(query).toHaveValue('')
    await expect(search).toBeVisible()
    await query.press('Escape')
    await expectSelection()

    await searchButton.click()
    await query.press('Alt+ArrowLeft')
    await expectSelection()

    await searchButton.click()
    await navigation.getByRole('treeitem', { name: 'Documents', exact: true }).click()
    await expect(search).toBeHidden()
    await expect(page.locator('.ex-files-screen .ex-content-heading h1')).toHaveText('Documents')

    await searchButton.click()
    await query.fill('budget')
    await expect(search.locator('.search-row')).toHaveCount(1)
    await search.locator('.search-row').click()
    await expect(page.locator('.tab-bar .tab-item', { hasText: 'budget-notes' })).toBeVisible()
    await page.evaluate(() => window.aiOfficeTabs.activate('home'))
    await expect(search).toBeVisible()
    await expect(query).toHaveValue('budget')
    await expectFolders()
    await launched.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].setContentSize(960, 700)
    })
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(960)
    await expect(
      search.getByRole('button', { name: 'Back to files', exact: true }),
    ).toBeInViewport()
    await search.getByRole('button', { name: 'Back to files', exact: true }).click()
    await expect(page.locator('.ex-quick-nav')).toBeVisible()
    await searchButton.click()
    await query.fill('budget')
    await search.locator('.ex-search-chat').click()
    await expect(selected).toBeChecked()
    await expect(page.locator('.nawa-workspace-control-panel')).toBeVisible()
  } finally {
    await closeAndSaveVideo(launched, 'workspace-search-navigation')
  }
})
