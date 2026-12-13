import { test, expect } from '@playwright/test'
import { launchShell, closeAndSaveVideo, closeSettingsPage, openSettingsPage } from './helpers'

for (const [lang, removedLabel] of [
  ['en', 'Ask AI'],
  ['ja', 'AIに質問'],
  ['ar', 'اسأل الذكاء الاصطناعي'],
] as const) {
  test(`${lang}: Chat modes and section menus preserve both conversation drafts`, async () => {
    const launched = await launchShell({
      onboardingSeen: true,
      lang,
      videoDir: `sidebar-navigation-${lang}`,
    })
    const { page } = launched
    try {
      const rail = page.getByTestId('shell-icon-rail')
      const panel = page.locator('#shell-section-panel')
      const main = page.locator('.nawa-shell-main')
      const files = page.getByTestId('shell-destination-files')
      const historyButton = page.getByTestId('shell-destination-history')
      const historyPopup = page.locator('.nawa-history-panel')
      await expect(rail).toBeVisible()
      await expect(page.getByTestId('shell-window-brand')).toBeVisible()
      await expect(page.getByTestId('shell-window-brand').locator('.nawa-icon')).toHaveCount(1)
      await expect(rail.locator('.nawa-icon')).toHaveCount(0)
      await expect(page.getByTestId('shell-show-chat').locator('[data-icon="chat"]')).toHaveCount(1)
      await expect(panel).toBeHidden()
      await expect(rail.locator('[data-testid^="shell-destination-"]')).toHaveCount(3)
      await expect(page.getByTestId('shell-destination-agent')).toHaveCount(0)
      await expect(page.getByTestId('shell-destination-home')).toHaveCount(0)
      await expect(page.getByTestId('shell-destination-search')).toHaveCount(0)
      await expect(page.locator('.ex-workspace-search')).toHaveCount(0)
      await expect(page.getByRole('button', { name: removedLabel, exact: true })).toHaveCount(0)
      await expect(main.locator('.nawa-chat-history')).toHaveCount(0)

      const activeChat = main.locator('.nawa-workspace-panel:not([hidden])')
      const mode = activeChat.locator('.nawa-chat-mode')
      const drafts = {
        agent: 'Preserve the agent draft while changing sections',
        workspace: 'Preserve the workspace draft while changing sections',
      }
      for (const value of ['agent', 'workspace'] as const) {
        await mode.selectOption(value)
        await expect(mode).toHaveValue(value)
        const composer = activeChat.locator('textarea')
        await composer.fill(drafts[value])
        const textarea = await composer.elementHandle()
        await files.click()
        await expect(panel).toBeVisible()
        await expect(panel).toHaveAttribute('data-section', 'files')
        await expect(
          rail.locator('[aria-controls="shell-section-panel"][aria-expanded="true"]'),
        ).toHaveCount(1)
        await expect(files).toHaveAttribute('aria-expanded', 'true')
        await expect(composer).toHaveValue(drafts[value])
        expect(await textarea!.evaluate((node) => node.isConnected)).toBe(true)
        const separate = await openSettingsPage(launched)
        await expect(separate.locator('.set-window-host')).toBeVisible()
        await expect(panel).toHaveAttribute('data-section', 'files')
        await closeSettingsPage(launched, separate)
        await expect(composer).toHaveValue(drafts[value])
        expect(await textarea!.evaluate((node) => node.isConnected)).toBe(true)
        const bounds = (await main.boundingBox())!
        await historyButton.click()
        await expect(historyPopup).toBeVisible()
        await expect(historyPopup).toHaveAttribute('role', 'dialog')
        await expect(panel).toHaveAttribute('data-section', 'files')
        const whileOpen = (await main.boundingBox())!
        expect(whileOpen.x).toBeCloseTo(bounds.x, 0)
        expect(whileOpen.width).toBeCloseTo(bounds.width, 0)
        await expect(composer).toHaveValue(drafts[value])
        await historyPopup.locator('input[type="search"]').focus()
        await page.keyboard.press('Escape')
        await expect(historyPopup).toHaveCount(0)
        await expect(historyButton).toBeFocused()
        await expect(panel).toHaveAttribute('data-section', 'files')
        await page.getByTestId('shell-destination-files').click()
      }

      await mode.selectOption('agent')
      await expect(mode).toHaveValue('agent')
      await expect(activeChat.locator('textarea')).toHaveValue(drafts.agent)
      await page.getByTestId('shell-show-chat').click()
      await expect(mode).toHaveValue('agent')
      await expect(activeChat.locator('textarea')).toHaveValue(drafts.agent)
      await mode.selectOption('workspace')
      await expect(activeChat.locator('textarea')).toHaveValue(drafts.workspace)

      await page.getByTestId('shell-destination-files').click()
      const fileActions = panel.locator('.nawa-files-header-actions')
      await expect(fileActions.getByTestId('shell-files-add')).toBeVisible()
      await expect(fileActions.locator('.nawa-index-selected')).toBeVisible()
      await expect(panel.locator('.ex-new-button')).toHaveCount(0)
      await expect(panel.locator('.nawa-files-tree-view')).toBeVisible()
      await expect(panel.locator('.ex-file-list')).toHaveCount(0)
      await panel.locator('.ex-file-options').click()
      await expect(page.locator('.ex-menu')).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Original home', exact: true })).toHaveCount(
        0,
      )
      await page.keyboard.press('Escape')
      const filterButton = panel.getByTestId('shell-files-filter')
      await filterButton.click()
      const filter = page.locator('#shell-file-filter')
      await filter.fill('document')
      await filter.press('Enter')
      await expect(filterButton).toHaveAttribute('aria-pressed', 'true')
      const settings = await openSettingsPage(launched)
      await expect(panel).toHaveAttribute('data-section', 'files')
      await closeSettingsPage(launched, settings)
      await filterButton.click()
      await expect(filter).toHaveValue('document')
      await filter.press('Escape')
      await expect(filter).toBeHidden()
      await expect(filterButton).toHaveAttribute('aria-pressed', 'false')
      await expect(filterButton).toBeFocused()
      await expect(panel).toBeVisible()
      await filterButton.press('Escape')
      await expect(panel).toBeHidden()
      await expect(page.getByTestId('shell-destination-files')).toBeFocused()
      await expect(main).toBeVisible()
      await expect(rail).toBeVisible()
    } finally {
      await closeAndSaveVideo(launched, `sidebar-navigation-${lang}`)
    }
  })
}
