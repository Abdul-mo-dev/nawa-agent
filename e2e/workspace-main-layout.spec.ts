import { expect, test } from '@playwright/test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell } from './helpers'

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
    await page.getByRole('treeitem', { name: 'Documents', exact: true }).click()
    await page.locator('.ex-file-row').getByText('first.md', { exact: true }).dblclick()
    await expect(page.locator('.tab-bar .tab-item:not(.tab-home)')).toHaveCount(1)
    await page.locator('.tab-bar .tab-home').click()
    await page.evaluate(
      async (paths) => {
        for (const path of paths) await window.aiOffice.toggleStar(path)
      },
      [first, second],
    )

    const nav = page.locator('.ex-quick-nav button')
    const rows = page.locator('.ex-file-row')
    const row = (name: string) => rows.filter({ hasText: name })
    await nav.nth(2).click()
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

    await row('first.md').click()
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

    await nav.nth(1).click()
    await expect(row('first.md')).toBeVisible()
    await row('first.md').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Remove from list', exact: true }).click()
    await expect(row('first.md')).toHaveCount(0)
    expect(existsSync(first)).toBe(true)
    await page.locator('.tab-bar .tab-item:not(.tab-home)').click()
    await expect(page.locator('.ex-navigation')).toBeVisible()
    await page.locator('.tab-bar .tab-home').click()
    await expect(explorer).toHaveAttribute('data-persisted-layout', 'yes')
    await expect(page.locator('.home.workspace-home, .ex-legacy-back')).toHaveCount(0)
    await page.locator('.ex-file-options').click()
    await expect(page.getByRole('menuitem', { name: 'Original home', exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    const header = page.locator('.nawa-workspace-chat-header')
    await expect(header.locator('.nawa-chat-brand, .nawa-icon')).toHaveCount(0)
    await expect(header.locator('.nawa-chat-new')).toBeVisible()
    const history = header.locator('.nawa-chat-history')
    await expect(history).toBeVisible()
    await expect(header.locator('.nawa-chat-conversation')).toHaveCount(0)
    const composer = page.getByRole('textbox', { name: 'Message Nawa', exact: true })
    await composer.fill('Retain this design review draft')
    await page.getByRole('button', { name: 'Chat context', exact: true }).click()
    const context = page.getByRole('menu', { name: 'Chat context', exact: true })
    await expect(context).toBeVisible()
    await context.getByRole('menuitem', { name: 'Choose files in workspace', exact: true }).click()
    await expect(context).not.toBeVisible()
    await expect(page.locator('.ex-file-list')).toBeFocused()
    await expect(composer).toHaveValue('Retain this design review draft')
    await page.getByRole('button', { name: 'More chat options', exact: true }).click()
    await page.getByRole('button', { name: 'Knowledge settings', exact: true }).click()
    await expect(page.locator('.set-dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'More chat options', exact: true })).toBeFocused()
    await header.locator('.nawa-chat-new').click()
    await expect(composer).toHaveValue('')
    await expect(history.locator('option')).toHaveCount(2)
    await history.selectOption(originalConversation)
    await expect(composer).toHaveValue('Retain this design review draft')
    await page.screenshot({ path: test.info().outputPath('workspace-main-layout.png') })
  } finally {
    await closeAndSaveVideo(launched, 'workspace-main-layout')
  }
})
