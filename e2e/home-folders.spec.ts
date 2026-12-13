// Modified for Nawa: product branding and upgrade compatibility.
import { test, expect } from '@playwright/test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createNewFile, launchShell, closeAndSaveVideo, screenshotPath } from './helpers'

/** Explorer folder operations against a scratch workspace on the real disk. */
test.describe('home folders panel', () => {
  let root: string

  test.beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'nawa-e2e-root-')))
    mkdirSync(join(root, 'Clients', 'Contracts'), { recursive: true })
    mkdirSync(join(root, 'Personal'))
    writeFileSync(join(root, 'Clients', 'Contracts', 'deal.md'), '# deal')
  })

  test.afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  test('browses, creates, moves, renames and deletes folders and files', async () => {
    const launched = await launchShell({
      onboardingSeen: true,
      settings: { defaultSaveDir: root },
      videoDir: 'home-folders',
    })
    const { page } = launched
    try {
      await page.getByTestId('shell-destination-files').click()
      const tree = page.getByRole('tree', { name: 'Files', exact: true })
      await expect(tree.getByRole('treeitem', { name: 'Clients' })).toBeVisible()
      await expect(tree.getByRole('treeitem', { name: 'Personal' })).toBeVisible()
      await tree
        .getByRole('treeitem', { name: 'Clients' })
        .getByRole('button', { name: 'Expand folder · Clients' })
        .click()
      await tree.getByRole('treeitem', { name: 'Contracts' }).click()
      await expect(tree.getByRole('treeitem', { name: 'Contracts', exact: true })).toHaveAttribute(
        'aria-expanded',
        'true',
      )
      await expect(tree.getByRole('treeitem', { name: 'deal.md', exact: true })).toBeVisible()
      await expect(page.locator('.ex-file-list, .ex-new-button')).toHaveCount(0)
      await page.screenshot({ path: screenshotPath('home-folders-contracts') })

      await tree.getByRole('treeitem', { name: 'Contracts', exact: true }).focus()
      await page.keyboard.press('ControlOrMeta+Shift+N')
      const createDialog = page.getByRole('dialog', { name: 'Create folder' })
      await createDialog.getByRole('textbox', { name: 'Name' }).fill('Drafts')
      await createDialog.getByRole('button', { name: 'Save' }).click()
      await expect(tree.getByRole('treeitem', { name: 'Drafts', exact: true })).toBeVisible()
      expect(existsSync(join(root, 'Clients', 'Contracts', 'Drafts'))).toBe(true)

      await tree.getByRole('treeitem', { name: 'deal.md', exact: true }).click({ button: 'right' })
      await page.getByRole('menuitem', { name: /^Cut\b/ }).click()
      await tree.getByRole('treeitem', { name: 'Personal' }).click()
      await tree.getByRole('treeitem', { name: 'Personal', exact: true }).focus()
      await page.keyboard.press('ControlOrMeta+V')
      await expect(tree.getByRole('treeitem', { name: 'Personal', exact: true })).toHaveAttribute(
        'aria-expanded',
        'true',
      )
      const moved = tree.getByRole('treeitem', { name: 'deal.md', exact: true })
      // Both expanded folders refresh asynchronously. Wait for a single row at its new path.
      await expect
        .poll(() => moved.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-path'))))
        .toEqual([join(root, 'Personal', 'deal.md')])
      await expect(moved).toBeVisible()
      expect(existsSync(join(root, 'Personal', 'deal.md'))).toBe(true)
      expect(existsSync(join(root, 'Clients', 'Contracts', 'deal.md'))).toBe(false)

      await tree.getByRole('treeitem', { name: 'Contracts' }).click()
      await tree.getByRole('treeitem', { name: 'Drafts', exact: true }).click({ button: 'right' })
      await page.getByRole('menuitem', { name: /^Rename\b/ }).click()
      const renameDialog = page.getByRole('dialog', { name: 'Rename item' })
      await renameDialog.getByRole('textbox', { name: 'Name' }).fill('Final')
      await renameDialog.getByRole('button', { name: 'Save' }).click()
      await expect(tree.getByRole('treeitem', { name: 'Final', exact: true })).toBeVisible()
      expect(existsSync(join(root, 'Clients', 'Contracts', 'Final'))).toBe(true)

      await tree.getByRole('treeitem', { name: 'Final', exact: true }).click({ button: 'right' })
      await page.getByRole('menuitem', { name: /^Move to Recycle Bin\b/ }).click()
      await page
        .getByRole('dialog', { name: 'Move selected items to Recycle Bin?' })
        .getByRole('button', { name: 'Move to Recycle Bin' })
        .click()
      await expect(tree.getByRole('treeitem', { name: 'Final', exact: true })).toHaveCount(0)
      expect(existsSync(join(root, 'Clients', 'Contracts', 'Final'))).toBe(false)

      await tree.getByRole('treeitem', { name: 'Personal' }).click()
      await expect(tree.getByRole('treeitem', { name: 'deal.md', exact: true })).toBeVisible()
      await page.screenshot({ path: screenshotPath('home-folders-personal') })
    } finally {
      await closeAndSaveVideo(launched, 'home-folders')
    }
  })

  test('new files created from a folder view land in that folder', async () => {
    const launched = await launchShell({
      onboardingSeen: true,
      settings: { defaultSaveDir: root },
      videoDir: 'home-folders-new-file',
    })
    const { page } = launched
    try {
      await page.getByTestId('shell-destination-files').click()
      await page.getByRole('treeitem', { name: 'Personal' }).click()
      await expect(page.locator('.nawa-file-location')).toHaveText('Personal')
      await createNewFile(page, 'PDF')
      const hasFile = (dir: string, extension: string) =>
        existsSync(dir) && readdirSync(dir).some((file) => file.endsWith(extension))
      await expect.poll(() => hasFile(join(root, 'Personal'), '.pdf')).toBe(true)
      expect(hasFile(root, '.pdf')).toBe(false)
      await expect(page.getByRole('tab', { name: /\.pdf$/i })).toBeVisible()

      await page.getByTestId('shell-show-chat').click()
      await page.getByTestId('shell-destination-files').click()
      await expect(page.locator('.nawa-file-location')).toHaveText('Personal')
      await createNewFile(page, 'Spreadsheet')
      expect(hasFile(join(root, 'Personal'), '.xlsx')).toBe(false)
      expect(hasFile(root, '.xlsx')).toBe(false)
    } finally {
      await closeAndSaveVideo(launched, 'home-folders-new-file')
    }
  })
})
