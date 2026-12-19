import { test, expect } from '@playwright/test'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchShell, closeAndSaveVideo } from './helpers'

test('Explorer shell keeps folder tabs, chat, settings, and native editors in their own surfaces', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nawa-explorer-layout-'))
  const documents = join(scratch, 'Documents')
  await mkdir(join(documents, 'Reports'), { recursive: true })
  const file = join(documents, 'Welcome.md')
  await writeFile(file, '# Welcome\n\nExplorer layout acceptance document.\n')
  await writeFile(join(documents, 'Reports', 'Report.md'), '# Report\n')
  const launched = await launchShell({
    onboardingSeen: true,
    settings: { defaultSaveDir: documents },
    videoDir: 'explorer-layout',
  })
  const { app, page } = launched
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
    await expect(page.locator('.ex-home-agent-cards')).toBeVisible()
    const sidebar = page.locator('.ex-explorer-navigation')
    expect((await sidebar.boundingBox()).y).toBe(0)
    expect((await sidebar.boundingBox()).height).toBe(await page.evaluate(() => window.innerHeight))
    expect((await page.locator('.tab-bar').boundingBox()).x).toBeGreaterThanOrEqual(
      (await sidebar.boundingBox()).width,
    )
    await expect(sidebar.getByTestId('shell-destination-home')).toBeVisible()
    await expect(sidebar.getByTestId('shell-destination-home')).toHaveAttribute(
      'aria-current',
      'page',
    )
    const workspaceAgent = sidebar.getByTestId('shell-show-chat')
    const generalAgent = sidebar.getByTestId('shell-destination-chat')
    await expect(workspaceAgent).toHaveAccessibleName('Workspace Agent')
    await expect(workspaceAgent).not.toHaveAttribute('aria-current')
    await expect(sidebar.getByTestId('shell-destination-files')).toHaveCount(0)
    await expect(workspaceAgent.locator('xpath=following-sibling::*[1]')).toHaveAttribute(
      'data-testid',
      'shell-destination-chat',
    )
    await expect(page.getByTestId('shell-destination-computer')).toHaveCount(0)
    await expect(page.locator('.ex-desktop-center .ex-home-agent-cards')).toBeVisible()
    await expect(sidebar.locator('.ex-home-dashboard, .ex-home-files-heading')).toHaveCount(0)
    for (const name of ['Desktop', 'Downloads', 'Pictures', 'Music', 'Videos'])
      await expect(sidebar.getByRole('button', { name, exact: true })).toHaveCount(0)
    const toggle = page.locator('.ex-sidebar-toggle')
    await page.locator('.ex-home-agent-cards').hover()
    await expect(toggle).toHaveCSS('opacity', '1')
    await expect(page.locator('.ex-sidebar-logo')).toHaveCSS('opacity', '1')
    const expandedLogoBounds = (await page.getByTestId('shell-window-brand').boundingBox())!
    const toggleBounds = (await toggle.boundingBox())!
    const sidebarBounds = (await sidebar.boundingBox())!
    expect(toggleBounds.x).toBeGreaterThan(expandedLogoBounds.x + expandedLogoBounds.width)
    expect(toggleBounds.x + toggleBounds.width).toBeLessThanOrEqual(
      sidebarBounds.x + sidebarBounds.width,
    )
    await toggle.hover()
    await expect(page.locator('.ex-sidebar-logo')).toHaveCSS('opacity', '1')
    await toggle.click()
    expect((await page.locator('.tab-bar').boundingBox()).x).toBeLessThan(100)
    await page.locator('.ex-home-agent-cards').hover()
    await expect(toggle).toHaveCSS('opacity', '0')
    await expect(page.locator('.ex-sidebar-logo')).toHaveCSS('opacity', '1')
    const brandBounds = (await page.getByTestId('shell-window-brand').boundingBox())!
    await page.mouse.move(
      brandBounds.x + brandBounds.width / 2,
      brandBounds.y + brandBounds.height / 2,
    )
    await expect(toggle).toHaveCSS('opacity', '1')
    await expect(page.locator('.ex-sidebar-logo')).toHaveCSS('opacity', '0')
    await toggle.click()
    await expect(toggle).toHaveCSS('opacity', '1')
    await expect(page.locator('.ex-sidebar-logo')).toHaveCSS('opacity', '1')
    await page.evaluate(async (folder) => {
      const workspace = await window.nawaHistory.create({ folder, folderName: 'Documents' })
      await window.nawaHistory.save({
        id: workspace.id,
        revision: workspace.revision,
        draft: '',
        modelId: '',
        baselineId: null,
        messages: [
          {
            id: 'home-question',
            role: 'user',
            text: 'Review the workspace plan',
            createdAt: Date.now(),
          },
          {
            id: 'home-answer',
            role: 'assistant',
            text: 'Saved workspace planning discussion.',
            createdAt: Date.now(),
          },
        ],
      })
      await window.nawaHistory.rename(workspace.id, 'Workspace planning')
      const agent = await window.nawaGeneralAgent.create()
      await window.nawaGeneralAgent.rename(agent.id, 'General planning')
      window.dispatchEvent(new Event('focus'))
      return { workspace: workspace.id, agent: agent.id }
    }, documents)
    await expect(page.locator('.ex-home-chat-list')).toContainText('Workspace planning')
    await expect(page.locator('.ex-home-chat-list')).toContainText('General planning')
    expect((await page.locator('.ex-home-agent-cards').boundingBox()).y).toBeLessThan(
      (await page.locator('.ex-home-recent-chats').boundingBox()).y,
    )
    expect((await page.locator('.ex-home-recent-chats').boundingBox()).y).toBeLessThan(
      (await page.locator('.ex-home-files-heading').boundingBox()).y,
    )
    await page
      .locator('.ex-home-chat-list')
      .getByRole('button', { name: /Workspace planning/ })
      .click()
    await expect(page.locator('.nawa-workspace-chat-title')).toContainText('Workspace planning')
    await page.getByTestId('shell-destination-home').click()
    await page
      .locator('.ex-home-chat-list')
      .getByRole('button', { name: /General planning/ })
      .click()
    await expect(page.getByTestId('shell-agent')).toBeVisible()
    await page.getByTestId('shell-destination-home').click()
    await page
      .locator('.ex-home-agent-cards')
      .getByRole('button', { name: /Workspace chat/i })
      .click()
    const browser = page.locator('.ex-browser')
    await expect(browser.getByText('Welcome.md', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Up one level', exact: true }).click()
    await expect(browser.getByText('Documents', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    const navigation = (await page.locator('.ex-explorer-navigation').boundingBox())!
    const content = (await browser.boundingBox())!
    const chat = (await page.locator('.nawa-workspace-control-panel').boundingBox())!
    expect(navigation.x + navigation.width).toBeLessThanOrEqual(content.x)
    expect(content.x + content.width).toBeLessThanOrEqual(chat.x)
    await page.getByRole('searchbox', { name: 'Search files', exact: true }).fill('Welcome')
    await expect(browser.getByText('Reports', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'New folder tab', exact: true })).toHaveCount(0)
    await expect(page.locator('.ex-folder-tab')).toHaveCount(1)
    await page.getByRole('searchbox', { name: 'Search files', exact: true }).fill('')
    await browser.getByText('Reports', { exact: true }).click()
    await expect(browser.getByText('Report.md', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(browser.getByText('Welcome.md', { exact: true })).toBeVisible()
    await expect(
      page.locator('.ex-command-bar').getByRole('button', { name: 'Chat', exact: true }),
    ).toHaveCount(0)
    await page.locator('.nawa-workspace-control-panel .ai-panel-collapse').click()
    await expect(page.locator('.nawa-workspace-control-panel')).toBeHidden()
    await page
      .locator('.ex-command-bar')
      .getByRole('button', { name: 'Details pane', exact: true })
      .click()
    await browser.getByRole('checkbox', { name: 'Select item: Welcome.md', exact: true }).check()
    await expect(page.locator('.ex-file-details')).toContainText('Welcome.md')
    await page.screenshot({ path: join(scratch, 'files.png') })
    await page
      .locator('.ex-file-details')
      .getByRole('button', { name: 'Close', exact: true })
      .click()
    await browser.getByRole('checkbox', { name: 'Select item: Welcome.md', exact: true }).uncheck()

    const workspaceRoot = page.locator(
      '.ex-navigation-folders .ex-tree-row[aria-level="1"] input[type="checkbox"]',
    )
    await workspaceRoot.check()
    await expect(page.locator('.ex-selection-count')).toHaveText('2 selected')
    await workspaceRoot.uncheck()
    await expect(page.locator('.ex-selection-count')).toHaveText('0 selected')
    await page.getByTestId('shell-show-chat').click()
    const chatPanel = page.locator('.nawa-workspace-control-panel')
    await expect(chatPanel).toBeVisible()
    await expect(chatPanel.locator('.nawa-chat-mode')).toHaveCount(0)
    const draft = chatPanel.locator('textarea:visible')
    await draft.fill('Keep my workspace conversation')
    await chatPanel.locator('.nawa-chat-options-button').click()
    await page.getByRole('menuitem', { name: 'Move AI panel to the left', exact: true }).click()
    await expect(page.locator('.explorer')).toHaveAttribute('data-chat-side', 'left')
    const leftChat = (await chatPanel.boundingBox())!
    expect(leftChat.x + leftChat.width).toBeLessThanOrEqual((await browser.boundingBox())!.x)
    await chatPanel.locator('.nawa-workspace-expand').click()
    await expect.poll(async () => (await chatPanel.boundingBox())!.width).toBeGreaterThan(1400)
    await expect(chatPanel).toHaveAttribute('aria-modal', 'true')
    await chatPanel.locator('.nawa-workspace-expand').click()
    await chatPanel.locator('.nawa-chat-options-button').click()
    await page.getByRole('menuitem', { name: 'Move AI panel to the right', exact: true }).click()
    await expect(page.locator('.explorer')).toHaveAttribute('data-chat-side', 'right')
    await chatPanel.locator('.ai-panel-collapse').click()
    await page.getByTestId('shell-show-chat').click()
    await expect(draft).toHaveValue('Keep my workspace conversation')
    await page.evaluate(() =>
      window.aiOffice.setAppearancePreferences({
        pattern: 'lattice',
        sidebar: true,
        directory: true,
      }),
    )
    await expect(
      page.locator('.ex-navigation-scroll [data-pattern-placement="sidebar"]'),
    ).toHaveAttribute('data-pattern-style', 'lattice')
    await expect(browser.locator('[data-pattern-placement="directory"]')).toHaveAttribute(
      'data-pattern-style',
      'lattice',
    )
    await page.getByTestId('shell-show-chat').focus()
    await page.getByTestId('shell-show-chat').press('ArrowDown')
    await expect(generalAgent).toBeFocused()

    await page.getByTestId('shell-destination-settings').click()
    await expect(page.locator('.set-panel-host')).toBeVisible()
    await expect(page.locator('.set-nav [role="tab"]')).toHaveCount(7)
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
    await page.locator('.set-nav [role="tab"]').nth(2).click()
    await page.locator('.ex-folder-tab').first().getByRole('tab').click()
    await page.getByTestId('shell-destination-settings').click()
    await expect(page.locator('.set-nav [role="tab"]').nth(2)).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await page.screenshot({ path: join(scratch, 'settings.png') })
    await page.getByRole('button', { name: 'Add chat profile', exact: true }).click()
    const profileName = page
      .locator('.lm-editor')
      .getByRole('textbox', { name: 'Display name', exact: true })
    await profileName.fill('Keep this profile draft')
    await page.locator('.ex-folder-tab').first().getByRole('tab').click()
    await page.getByTestId('shell-destination-settings').click()
    await expect(profileName).toHaveValue('Keep this profile draft')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await expect(page.getByRole('alertdialog')).toContainText('Discard unsaved settings?')
    await page.getByRole('button', { name: 'Keep editing', exact: true }).click()
    await expect(profileName).toHaveValue('Keep this profile draft')
    await page.locator('.set-close').click()
    await page.getByRole('button', { name: 'Discard and close', exact: true }).click()
    await page.getByTestId('shell-destination-settings').click()
    await page.locator('.set-nav [role="tab"]').nth(2).click()
    await expect(page.locator('.lm-editor')).toHaveCount(0)

    await page.getByTestId('shell-destination-chat').click()
    await expect(page.getByTestId('shell-agent')).toBeVisible()
    await expect(chatPanel.locator('.nawa-chat-mode')).toHaveCount(0)
    await expect(page.locator('.ex-browser')).toBeHidden()
    await page.getByTestId('shell-destination-history').click()
    await expect(page.locator('.ex-history-page .nawa-history-panel')).toBeVisible()
    await page.getByTestId('shell-destination-history').click()
    await page.locator('.ex-folder-tab').first().getByRole('tab').click()
    await expect(browser.getByText('Welcome.md', { exact: true })).toBeVisible()
    await browser.getByText('Welcome.md', { exact: true }).click()
    await expect(page.locator('.tab-title', { hasText: 'Welcome.md' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'New folder tab', exact: true })).toHaveCount(0)
    const editorSurface = (kind = 'markdown') =>
      app.evaluate(({ BrowserWindow, WebContentsView }, kind) => {
        const window = BrowserWindow.getAllWindows()[0]
        const editor = window.contentView.children.find(
          (child) =>
            child instanceof WebContentsView && child.webContents.getURL().includes(`://${kind}/`),
        )
        return editor ? { visible: editor.getVisible(), bounds: editor.getBounds() } : null
      }, kind)
    const editorVisible = async () => (await editorSurface())?.visible ?? false
    await expect.poll(editorVisible).toBe(true)
    await expect(page.locator('.ex-address-row')).toHaveCount(0)
    await page.evaluate(() => window.nawaSettingsWindow!.open({ section: 'knowledge' }))
    await expect.poll(editorVisible).toBe(false)
    await page.locator('.set-close').click()
    await expect.poll(editorVisible).toBe(true)
    await page.evaluate((dir) => window.aiOffice.newDoc({ dir }), documents)
    await expect.poll(async () => (await editorSurface('docs'))?.visible).toBe(true)
    await expect.poll(async () => (await editorSurface('docs'))?.bounds.x ?? 0).toBeGreaterThan(180)
    await toggle.click()
    await expect.poll(async () => (await editorSurface('docs'))?.bounds.x ?? 1000).toBeLessThan(100)
    expect((await page.locator('.tab-bar').boundingBox()).x).toBeLessThan(100)
    await toggle.click()
    await expect.poll(async () => (await editorSurface('docs'))?.bounds.x ?? 0).toBeGreaterThan(180)
    expect((await editorSurface('docs')).bounds.x).toBeCloseTo(
      (await page.locator('.tab-bar').boundingBox()).x,
      0,
    )
    await page.getByTestId('shell-show-chat').click()
    await expect(draft).toHaveValue('Keep my workspace conversation')
    await expect.poll(editorVisible).toBe(false)
    await chatPanel.locator('.ai-panel-collapse').click()

    await page.getByTestId('shell-destination-home').click()
    await expect(browser.getByText('Welcome.md', { exact: true })).toBeVisible()
    await page.screenshot({ path: join(scratch, 'home.png') })
    await page
      .locator('.ex-home-agent-cards')
      .getByRole('button', { name: /Workspace chat/i })
      .click()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(820, 700))
    await expect(browser).toBeVisible()
    await expect(page.getByTestId('shell-files-add')).toBeVisible()
    await expect(page.getByTestId('shell-files-add')).toBeInViewport()
    await page.getByRole('button', { name: 'Expand navigation', exact: true }).click()
    await expect(page.locator('.ex-navigation-folders')).toBeVisible()
    expect(
      (await page.locator('.ex-explorer-navigation').boundingBox())!.width,
    ).toBeGreaterThanOrEqual(180)
    await page.getByRole('button', { name: 'Collapse navigation', exact: true }).click()
    await expect(page.locator('.ex-navigation-folders')).toBeHidden()
    await page.getByTestId('shell-show-chat').click()
    await expect(chatPanel).toBeVisible()
    await chatPanel.locator('.nawa-workspace-expand').click()
    await expect.poll(async () => (await chatPanel.boundingBox())!.width).toBeGreaterThan(790)
    await chatPanel.locator('.nawa-workspace-expand').click()
    await chatPanel.locator('.ai-panel-collapse').click()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await page.screenshot({ path: join(scratch, 'compact.png') })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
    await page.screenshot({ path: join(scratch, 'dark.png') })
    await page.evaluate(() => window.aiOffice.setLanguage('ar'))
    await expect(page.locator('.explorer')).toHaveAttribute('dir', 'rtl')
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await page.screenshot({ path: join(scratch, 'arabic.png') })
    await page.getByTestId('shell-destination-chat').click()
    await page.reload()
    await expect(page.getByTestId('shell-agent')).toBeVisible()
    await expect(page.locator('.explorer')).toHaveAttribute('data-shell-page', 'agent')
    expect(errors).toEqual([])
    test.info().annotations.push({ type: 'screenshots', description: scratch })
  } finally {
    await closeAndSaveVideo(launched, 'explorer-layout')
  }
})
