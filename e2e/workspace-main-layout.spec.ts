import { expect, test } from '@playwright/test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell, closeSettingsPage, openSettingsPage } from './helpers'

test('workspace keeps file groups, recent controls and editors in the main layout', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nawa-main-layout-'))
  const documents = join(scratch, 'Documents')
  await mkdir(documents)
  const first = join(documents, 'first.md')
  const second = join(documents, 'second.md')
  await Promise.all([writeFile(first, '# First\n'), writeFile(second, '# Second\n')])
  const launched = await launchShell({
    onboardingSeen: true,
    settings: { defaultSaveDir: documents },
    videoDir: 'workspace-main-layout',
  })
  const { page } = launched
  try {
    const explorer = page.getByTestId('nawa-explorer')
    await expect(explorer).toBeVisible()
    await explorer.evaluate((element) => element.setAttribute('data-persisted-layout', 'yes'))
    await page.getByTestId('shell-destination-files').click()
    await page.getByRole('treeitem', { name: 'Documents', exact: true }).click()
    await expect(page.locator('.nawa-files-tree-view')).toBeVisible()
    await expect(page.locator('.ex-file-list')).toHaveCount(0)
    await page.getByRole('treeitem', { name: 'first.md', exact: true }).click()
    await expect(page.locator('.tab-bar .tab-item:not(.tab-home)')).toHaveCount(1)
    await page.getByTestId('shell-show-chat').click()
    await page.getByTestId('shell-destination-files').click()
    await page.evaluate(
      async (paths) => {
        for (const path of paths) await window.aiOffice.toggleStar(path)
      },
      [first, second],
    )

    const rows = page.locator('.ex-file-row')
    const row = (name: string) => rows.filter({ hasText: name })
    await page.getByTestId('shell-files-starred').click()
    await expect(rows).toHaveCount(2)
    await row('first.md').locator('input[type="checkbox"]').check()
    await row('second.md').locator('input[type="checkbox"]').check()
    const groupDialog = page.getByRole('dialog', { name: 'Move to group', exact: true })
    const openGroupDialog = async (name: string) => {
      await row(name).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Move to group…', exact: true }).click()
      await expect(groupDialog).toBeVisible()
    }
    await openGroupDialog('first.md')
    await groupDialog.getByRole('textbox', { name: 'Group name' }).fill('Projects')
    await groupDialog.getByRole('button', { name: 'New group', exact: true }).click()
    await expect(groupDialog).toHaveCount(0)
    const filter = page.getByRole('combobox', { name: 'Filter by group' })
    await expect(filter.locator('option', { hasText: 'Projects' })).toHaveCount(1)
    await filter.selectOption('Projects')
    await expect(rows).toHaveCount(2)

    await page.locator('.ex-file-options').click()
    await page.getByRole('menuitem', { name: 'Clear selection', exact: true }).click()
    await row('first.md').locator('input[type="checkbox"]').check()
    await openGroupDialog('first.md')
    await groupDialog.getByRole('textbox', { name: 'Group name' }).fill('Personal')
    await groupDialog.getByRole('button', { name: 'New group', exact: true }).click()
    await expect(row('first.md')).toHaveCount(0)
    await expect(row('second.md')).toBeVisible()
    await filter.selectOption('Personal')
    await expect(row('first.md')).toBeVisible()
    await openGroupDialog('first.md')
    await groupDialog.getByRole('button', { name: 'Projects', exact: true }).click()
    await expect(rows).toHaveCount(2)
    await expect(filter).toHaveValue('')
    await filter.selectOption('Projects')
    await row('first.md').locator('input[type="checkbox"]').check()
    await row('second.md').locator('input[type="checkbox"]').check()
    await openGroupDialog('first.md')
    await groupDialog.getByRole('button', { name: 'Remove from group', exact: true }).click()
    await expect(filter).toHaveCount(0)
    await expect(rows).toHaveCount(2)
    await row('first.md').locator('input[type="checkbox"]').check()
    await row('second.md').locator('input[type="checkbox"]').check()
    await row('first.md').click({ button: 'right' })
    await page.getByRole('menuitemcheckbox', { name: 'Unstar', exact: true }).click()
    await expect(rows).toHaveCount(0)
    expect(existsSync(first) && existsSync(second)).toBe(true)

    await page.locator('.ex-file-options').click()
    await page.getByRole('menuitem', { name: 'Clear selection', exact: true }).click()
    await page.getByTestId('shell-files-recent').click()
    await expect(row('first.md')).toBeVisible()
    await row('first.md').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Remove from list', exact: true }).click()
    await expect(row('first.md')).toHaveCount(0)
    expect(existsSync(first)).toBe(true)
    await page.locator('.tab-bar .tab-item:not(.tab-home)').click()
    await expect(page.getByTestId('shell-icon-rail')).toBeVisible()
    await expect(page.locator('#shell-section-panel')).toHaveAttribute('data-section', 'files')
    await page.getByTestId('shell-show-chat').click()
    await page.getByTestId('shell-destination-files').click()
    await expect(explorer).toHaveAttribute('data-persisted-layout', 'yes')
    await expect(page.locator('.home.workspace-home, .ex-legacy-back')).toHaveCount(0)
    await page.locator('.ex-file-options').click()
    await expect(page.getByRole('menuitem', { name: 'Original home', exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    // A document tab preserves the current Files view, including an empty Recent list.
    await page.getByTestId('shell-files-recent').click()
    await page.getByRole('treeitem', { name: 'Documents', exact: true }).click()
    const header = page.locator('.nawa-workspace-chat-header')
    await expect(header.locator('.nawa-chat-brand, .nawa-icon')).toHaveCount(0)
    await expect(header.locator('.nawa-chat-new')).toBeVisible()
    const history = page.getByTestId('shell-destination-history')
    await expect(history).toBeVisible()
    await expect(header.locator('.nawa-chat-history, .nawa-chat-mode')).toHaveCount(0)
    await expect(header.locator('.nawa-chat-conversation')).toHaveCount(0)
    const composer = page.getByRole('textbox', { name: 'Message Nawa', exact: true })
    await composer.fill('Retain this design review draft')
    await page.getByRole('button', { name: 'Chat context', exact: true }).click()
    const context = page.getByRole('region', { name: 'Chat context', exact: true })
    await expect(context).toBeVisible()
    await context.getByRole('button', { name: 'Choose files in workspace', exact: true }).click()
    await expect(context).not.toBeVisible()
    await expect(page.locator('.nawa-files-tree-view [role="treeitem"]:focus')).toHaveCount(1)
    await expect(composer).toHaveValue('Retain this design review draft')
    await page.getByRole('button', { name: 'More chat options', exact: true }).click()
    await expect(
      page.getByRole('menuitem', { name: 'Knowledge settings', exact: true }),
    ).toHaveCount(0)
    await page.keyboard.press('Escape')
    const settings = await openSettingsPage(launched)
    await settings.locator('[role="tab"][data-section="knowledge"]').click()
    await expect(settings.locator('[role="tab"][data-section="knowledge"]')).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(composer).toHaveValue('Retain this design review draft')
    await closeSettingsPage(launched, settings)
    await history.click()
    const active = page.locator('.nawa-history-open[aria-current="true"]')
    await expect(active).toBeVisible()
    const originalConversation = await active.getAttribute('data-conversation-id')
    await page.keyboard.press('Escape')
    await header.locator('.nawa-chat-new').click()
    await expect(composer).toHaveValue('')
    await history.click()
    await expect(page.locator('.nawa-history-open')).toHaveCount(2)
    await page.locator(`.nawa-history-open[data-conversation-id="${originalConversation}"]`).click()
    await expect(composer).toHaveValue('Retain this design review draft')
    await page.screenshot({ path: test.info().outputPath('workspace-main-layout.png') })
  } finally {
    await closeAndSaveVideo(launched, 'workspace-main-layout')
  }
})
