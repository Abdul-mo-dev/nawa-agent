import { test, expect } from '@playwright/test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchShell, closeAndSaveVideo } from './helpers'

for (const [lang, workspaceLabel, agentLabel, removedLabel] of [
  ['en', 'Workspace Agent', 'General agent', 'Ask AI'],
  ['ja', 'ワークスペースエージェント', '汎用エージェント', 'AIに質問'],
  ['ar', 'وكيل مساحة العمل', 'الوكيل العام', 'اسأل الذكاء الاصطناعي'],
] as const) {
  test(`${lang}: agent destinations preserve both conversation drafts`, async () => {
    const launched = await launchShell({
      onboardingSeen: true,
      lang,
      videoDir: `sidebar-navigation-${lang}`,
    })
    const { app, page } = launched
    try {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
      const sidebar = page.locator('.ex-explorer-navigation')
      const workspace = sidebar.getByTestId('shell-show-chat')
      const agent = sidebar.getByTestId('shell-destination-chat')
      const historyButton = sidebar.getByTestId('shell-destination-history')
      const historyPopup = page.locator('.nawa-history-panel')
      const panel = page.locator('.nawa-workspace-control-panel')
      const activeChat = panel.locator('.nawa-workspace-panel:not([hidden])')
      const browser = page.locator('.ex-browser')
      await expect(workspace).toHaveAccessibleName(workspaceLabel)
      await expect(agent).toHaveAccessibleName(agentLabel)
      await expect(sidebar.getByTestId('shell-destination-files')).toHaveCount(0)
      await expect(page.locator('.ex-folder-tab-add')).toHaveCount(0)
      await expect(page.getByRole('button', { name: removedLabel, exact: true })).toHaveCount(0)
      await workspace.focus()
      await workspace.press('ArrowDown')
      await expect(agent).toBeFocused()
      const drafts = {
        agent: 'Preserve the general agent draft',
        workspace: 'Preserve the workspace agent draft',
      }
      for (const [destination, value] of [
        [agent, 'agent'],
        [workspace, 'workspace'],
      ] as const) {
        await destination.click()
        await expect(destination).toHaveAttribute('aria-current', 'page')
        await expect(panel).toBeVisible()
        await expect(panel.locator('.nawa-chat-mode')).toHaveCount(0)
        await expect(activeChat.locator('.nawa-composer-model select')).toBeVisible()
        if (value === 'workspace') {
          const newChat = (await panel.locator('.nawa-chat-new').boundingBox())!
          const options = (await panel.locator('.nawa-chat-options-button').boundingBox())!
          const gap = Math.min(
            Math.abs(options.x - (newChat.x + newChat.width)),
            Math.abs(newChat.x - (options.x + options.width)),
          )
          expect(gap).toBeLessThan(16)
        }
        const context = activeChat.locator('.nawa-composer-add')
        await expect(context).toHaveCount(1)
        await expect(
          activeChat.locator('.nawa-composer-toolbar .chat-source-menu-button'),
        ).toHaveCount(0)
        await expect(activeChat.locator('.ai-input-box .nawa-composer-add')).toHaveCount(0)
        await context.click()
        const contextPanel = activeChat.locator('.nawa-chat-context-menu')
        await expect(contextPanel).toBeVisible()
        await expect(contextPanel.locator('.nawa-context-details')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(contextPanel).toHaveCount(0)
        if (value === 'workspace') await expect(browser).toBeVisible()
        else await expect(browser).toBeHidden()
        const composer = activeChat.locator('textarea')
        await composer.fill(drafts[value])
        const textarea = await composer.elementHandle()
        await sidebar.getByTestId('shell-destination-settings').click()
        await expect(page.locator('.set-panel-host')).toBeVisible()
        const settingsTab = page.getByTestId('shell-settings-tab')
        await expect(settingsTab).toHaveAttribute('aria-selected', 'true')
        await destination.click()
        await expect(settingsTab).toHaveAttribute('aria-selected', 'false')
        await expect(composer).toHaveValue(drafts[value])
        expect(await textarea!.evaluate((node) => node.isConnected)).toBe(true)
        await historyButton.click()
        await expect(historyPopup).toBeVisible()
        await expect(historyButton).toHaveAttribute('aria-expanded', 'true')
        await historyButton.click()
        await expect(historyPopup).toBeHidden()
        await expect(composer).toHaveValue(drafts[value])
      }
      await agent.click()
      await expect(activeChat.locator('textarea')).toHaveValue(drafts.agent)
      await workspace.click()
      await expect(activeChat.locator('textarea')).toHaveValue(drafts.workspace)
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(820, 700))
      await expect(activeChat.locator('.nawa-composer-add')).toBeInViewport()
      await expect(activeChat.locator('.nawa-composer-model select')).toBeInViewport()
      await expect(activeChat.locator('.ai-send-btn')).toBeInViewport()
      await activeChat.locator('.nawa-composer-add').click()
      await expect(activeChat.locator('.nawa-chat-context-menu')).toBeVisible()
      if (lang === 'en')
        await page.screenshot({ path: test.info().outputPath('compact-context.png') })
      await page.keyboard.press('Escape')
      await expect(browser).toBeVisible()
      await panel.locator('.ai-panel-collapse').click()
      await expect(panel).toBeHidden()
      await expect(browser).toBeVisible()
      await workspace.click()
      await expect(activeChat.locator('textarea')).toHaveValue(drafts.workspace)
    } finally {
      await closeAndSaveVideo(launched, `sidebar-navigation-${lang}`)
    }
  })
}

test('Workspace context groups file selection, source details and table actions', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'nawa-chat-context-'))
  await writeFile(join(folder, 'sales.csv'), 'item,amount\nA,25\n')
  const launched = await launchShell({
    onboardingSeen: true,
    settings: { defaultSaveDir: folder },
    videoDir: 'workspace-context',
  })
  const { app, page } = launched
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
    await page.getByTestId('shell-show-chat').click()
    const directoryToolbar = page.locator('.ex-command-bar')
    const directoryMore = directoryToolbar.getByRole('button', {
      name: 'More actions',
      exact: true,
    })
    await expect(directoryToolbar.getByRole('button', { name: 'Cut', exact: true })).toHaveCount(0)
    await expect(directoryToolbar.getByRole('button', { name: 'Chat', exact: true })).toHaveCount(0)
    await expect(page.locator('.ex-desktop-status button')).toHaveCount(0)
    await directoryMore.click()
    const directoryMenu = page.locator('.ex-menu')
    await expect(
      directoryMenu.getByRole('menuitem', { name: 'Open file', exact: true }),
    ).toBeVisible()
    await expect(directoryMenu.getByRole('menuitem', { name: 'Refresh', exact: true })).toHaveCount(
      0,
    )
    await expect(
      directoryMenu.getByRole('menuitem', { name: 'Create folder', exact: true }),
    ).toHaveCount(0)
    await page.keyboard.press('Escape')
    await directoryToolbar.getByRole('button', { name: 'View', exact: true }).click()
    await expect(
      directoryMenu.getByRole('menuitemcheckbox', { name: 'Compact spacing', exact: true }),
    ).toBeVisible()
    await expect(
      directoryMenu.getByRole('menuitem', { name: 'Reset file view', exact: true }),
    ).toBeVisible()
    await directoryMenu.getByRole('menuitemcheckbox', { name: 'Large icons', exact: true }).click()
    await expect(page.locator('.ex-file-list.is-tiles')).toBeVisible()
    await directoryToolbar.getByRole('button', { name: 'View', exact: true }).click()
    await directoryMenu.getByRole('menuitemcheckbox', { name: 'Details', exact: true }).click()
    await expect(page.locator('.ex-file-list.is-tiles')).toHaveCount(0)
    const panel = page.locator('.nawa-workspace-control-panel')
    const context = panel.getByRole('button', { name: 'Chat context', exact: true })
    const popup = panel.getByRole('region', { name: 'Chat context', exact: true })
    await context.click()
    await expect(popup.getByRole('button', { name: 'Prepare & export', exact: true })).toHaveCount(
      0,
    )
    await page.keyboard.press('Escape')
    await page
      .locator('.ex-browser')
      .getByRole('checkbox', { name: 'Select item: sales.csv', exact: true })
      .check()
    await expect(directoryToolbar.getByRole('button', { name: 'Cut', exact: true })).toBeVisible()
    await expect(directoryToolbar.getByRole('button', { name: 'Copy', exact: true })).toBeVisible()
    await expect(
      directoryToolbar.getByRole('button', { name: 'Clear selection', exact: true }),
    ).toBeVisible()
    await directoryToolbar.getByRole('button', { name: 'Sources', exact: true }).click()
    await expect(
      directoryMenu.getByRole('menuitem', { name: 'Index for file chat', exact: true }),
    ).toBeVisible()
    await expect(
      directoryMenu.getByRole('menuitem', { name: 'Prepare tables for analysis', exact: true }),
    ).toBeVisible()
    await expect(
      directoryMenu.getByRole('menuitem', { name: 'RAG & Analytics · Sources', exact: true }),
    ).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('directory-sources.png') })
    await page.keyboard.press('Escape')
    await context.click()
    await expect(popup.locator('.nawa-chat-context-files')).toContainText('sales.csv')
    await expect(popup.getByRole('button', { name: 'Prepare & export', exact: true })).toBeVisible()
    await popup.locator('.nawa-context-details summary').click()
    await expect(popup.locator('.chat-source-status-body')).toHaveCSS('overflow-y', 'visible')
    await expect(popup.getByRole('button', { name: 'Recheck sources', exact: true })).toBeVisible()
    await expect(
      popup.getByRole('button', { name: 'Manage in RAG & Analytics', exact: true }),
    ).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('workspace-context.png') })
    await page.keyboard.press('Escape')
    await panel.getByRole('button', { name: 'More chat options', exact: true }).click()
    const options = panel.getByRole('menu', { name: 'More chat options', exact: true })
    await expect(
      options.getByRole('menuitem', { name: 'Prepare & export', exact: true }),
    ).toHaveCount(0)
    await expect(
      options.getByRole('menuitem', { name: 'Knowledge settings', exact: true }),
    ).toHaveCount(0)
    await expect(
      options.getByRole('menuitem', { name: 'Conversation details', exact: true }),
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await directoryMore.click()
    await directoryMenu.getByRole('menuitem', { name: 'Selection actions', exact: true }).click()
    await expect(directoryMenu.getByRole('menuitem', { name: /^Copy path/ })).toBeVisible()
    await expect(
      directoryMenu.getByRole('menuitem', { name: 'Index for file chat', exact: true }),
    ).toHaveCount(0)
    await expect(directoryMenu.getByRole('menuitem', { name: 'Cut', exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await directoryToolbar.getByRole('button', { name: 'Clear selection', exact: true }).click()
    await expect(directoryToolbar.getByRole('button', { name: 'Cut', exact: true })).toHaveCount(0)
    await expect(page.locator('.ex-selection-count')).toContainText('0 selected')
    await page.screenshot({ path: test.info().outputPath('directory-idle.png') })
    await panel.locator('.ai-panel-collapse').click()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(820, 700))
    for (const name of ['New', 'Sort', 'View', 'Sources', 'Details pane', 'More actions']) {
      await expect(directoryToolbar.getByRole('button', { name, exact: true })).toBeInViewport()
    }
    await expect(directoryToolbar.locator('.ex-command-label').first()).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('directory-compact.png') })
    await page
      .locator('.ex-browser')
      .getByRole('checkbox', { name: 'Select item: sales.csv', exact: true })
      .check()
    for (const name of ['Cut', 'Copy', 'Clear selection', 'Sources', 'More actions']) {
      await expect(directoryToolbar.getByRole('button', { name, exact: true })).toBeInViewport()
    }
  } finally {
    await closeAndSaveVideo(launched, 'workspace-context')
  }
})

test('Settings stays open beside folder and document tabs and closes back to the file', async () => {
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'settings-tab' })
  const { app, page } = launched
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
    const path = join(launched.userDataDir, 'settings-tab-test.md')
    await writeFile(path, '# Test document\n')
    await page.evaluate((file) => window.aiOffice.openPath(file), path)
    const fileTab = page.getByRole('tab', { name: 'settings-tab-test.md', exact: true })
    const settings = page.getByTestId('shell-destination-settings')
    const settingsTab = page.getByTestId('shell-settings-tab')
    const settingsPanel = page.locator('#shell-settings-page')
    await expect(fileTab).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.ex-folder-tab-add')).toHaveCount(0)
    await settings.click()
    await expect(settingsTab).toHaveAttribute('aria-selected', 'true')
    await expect(fileTab).toHaveAttribute('aria-selected', 'false')
    await expect(settingsPanel).toBeVisible()
    const section = settingsPanel.locator('.set-nav [role="tab"]').nth(2)
    await section.click()
    await settingsPanel.getByRole('button', { name: 'Add chat profile', exact: true }).click()
    const profileName = settingsPanel
      .locator('.lm-editor')
      .getByRole('textbox', { name: 'Display name', exact: true })
    await profileName.fill('Unsaved settings draft')
    await fileTab.click()
    await expect(fileTab).toHaveAttribute('aria-selected', 'true')
    await expect(settingsTab).toHaveAttribute('aria-selected', 'false')
    await expect(settingsPanel).toBeHidden()
    await settingsTab.click()
    await expect(settingsTab).toHaveAttribute('aria-selected', 'true')
    await expect(section).toHaveAttribute('aria-selected', 'true')
    await expect(profileName).toHaveValue('Unsaved settings draft')
    await settings.click()
    await expect(settingsTab).toHaveCount(1)
    await settingsTab.locator('.tab-close').click()
    await expect(page.getByRole('alertdialog')).toContainText('Discard unsaved settings?')
    await page.getByRole('button', { name: 'Keep editing', exact: true }).click()
    await expect(profileName).toHaveValue('Unsaved settings draft')
    await settingsTab.locator('.tab-close').click()
    await page.getByRole('button', { name: 'Discard and close', exact: true }).click()
    await expect(settingsTab).toHaveCount(0)
    await expect(fileTab).toHaveAttribute('aria-selected', 'true')
    await expect(settingsPanel).toHaveCount(0)
  } finally {
    await closeAndSaveVideo(launched, 'settings-tab')
  }
})
