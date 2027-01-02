import { test, expect } from '@playwright/test'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchShell, closeAndSaveVideo } from './helpers'

test('Back, Forward and Up restore the highlighted folder, chat, draft and history together', async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), 'nawa-workspace-navigation-'))
  const documents = join(userDataDir, 'Documents')
  const reports = join(documents, 'Reports')
  await mkdir(reports, { recursive: true })
  await writeFile(join(reports, 'summary.md'), 'Summary')
  await writeFile(
    join(userDataDir, 'workspace-folders.json'),
    JSON.stringify({ version: 1, roots: [documents] }),
  )
  const launched = await launchShell({
    userDataDir,
    lang: 'en',
    onboardingSeen: true,
    videoDir: 'workspace-navigation',
  })
  const { page } = launched
  try {
    await page.evaluate(
      async ({ documents, reports }) => {
        for (const [folder, folderName] of [
          [documents, 'Documents'],
          [reports, 'Reports'],
        ]) {
          const chat = await window.nawaHistory.create({ folder, folderName })
          await window.nawaHistory.save({
            id: chat.id,
            revision: chat.revision,
            draft: '',
            modelId: '',
            baselineId: null,
            messages: [
              {
                id: chat.id + '-question',
                role: 'user',
                text: 'Review ' + folderName,
                createdAt: Date.now(),
              },
            ],
          })
          await window.nawaHistory.rename(chat.id, folderName + ' discussion')
        }
      },
      { documents, reports },
    )
    const tree = page.locator('.ex-navigation-folders')
    const row = (name: string) => tree.getByRole('treeitem', { name, exact: true })
    const draft = page.locator('.nawa-workspace-control-panel textarea:visible')
    const travel = (name: string) =>
      page.locator('.ex-travel-buttons').getByRole('button', { name, exact: true }).click()
    const check = async (name: string, text: string) => {
      await expect(row(name)).toHaveAttribute('aria-current', 'location')
      await expect(row(name)).toHaveAttribute('aria-selected', 'true')
      await expect(tree.locator('[aria-selected="true"]')).toHaveCount(1)
      await expect(row(name)).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(page.locator('.nawa-workspace-chat-title')).toContainText(name + ' discussion')
      await expect(draft).toHaveValue(text)
    }
    await row('Documents').click()
    await check('Documents', '')
    await draft.fill('Parent draft')
    await page.locator('.ex-browser').getByText('Reports', { exact: true }).dblclick()
    await check('Reports', '')
    await draft.fill('Child draft')
    const checked = page
      .locator('.ex-browser')
      .getByRole('checkbox', { name: 'Attach to chat: summary.md' })
    const chips = page.locator('.nawa-workspace-panel .nawa-context-chips')
    const detached = async () => {
      await expect(page.locator('.nawa-workspace-control-panel')).toBeHidden()
      await expect(page.getByTestId('shell-show-chat')).toHaveAttribute('aria-pressed', 'false')
      await expect(page.locator('.nawa-workspace-panel .ws-chat-composer')).toHaveCount(0)
      await expect(page.locator('.ex-clear-sources')).toHaveCount(0)
    }
    await checked.check()
    await expect(chips).toContainText('summary.md')
    await travel('Back')
    await check('Documents', 'Parent draft')
    await expect(chips).not.toContainText('summary.md')
    await travel('Back')
    await detached()
    await travel('Forward')
    await check('Documents', 'Parent draft')
    await travel('Forward')
    await check('Reports', 'Child draft')
    await expect(checked).toBeChecked()
    await expect(chips).toContainText('summary.md')
    await page.getByTestId('shell-destination-starred').click()
    await detached()
    await travel('Back')
    await check('Reports', 'Child draft')
    await expect(checked).toBeChecked()
    await travel('Up one level')
    await check('Documents', 'Parent draft')
    await row('Reports').click()
    await check('Reports', 'Child draft')
    await page.getByTestId('chat-history').click()
    const popup = page.locator('.nawa-history-panel')
    await expect(popup).toContainText('Reports discussion')
    await expect(popup).not.toContainText('Documents discussion')
    await page.keyboard.press('Escape')
    await page.getByTestId('shell-destination-recent').click()
    await detached()
    expect(
      await page.evaluate(
        async () => (await window.nawaHistory.list({ folder: null, workspaceOnly: true })).total,
      ),
    ).toBe(0)
    await page.getByTestId('shell-destination-history').click()
    await expect(popup).toContainText('Documents discussion')
    await popup.getByText('Documents discussion', { exact: true }).click()
    await check('Documents', 'Parent draft')
    await page.locator('.ex-folder-tab .tab-close').click()
    await expect(page.locator('.ex-quick-actions')).toBeVisible()
    await expect(page.locator('.nawa-workspace-control-panel')).toBeHidden()
    await page.locator('.ex-home-chat').filter({ hasText: 'Reports discussion' }).click()
    await check('Reports', 'Child draft')
    await expect(checked).not.toBeChecked()
    expect(
      await page.evaluate(
        async () => (await window.nawaHistory.list({ folder: null, workspaceOnly: true })).total,
      ),
    ).toBe(0)
  } finally {
    await closeAndSaveVideo(launched, 'workspace-navigation')
  }
})

test('Explorer shell keeps navigation, chat, settings, and native editors in their own surfaces', async () => {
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
    await expect(page.locator('.ex-quick-actions')).toBeVisible()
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
    const files = sidebar.getByTestId('shell-destination-recent')
    const generalAgent = sidebar.getByTestId('shell-destination-chat')
    await expect(files).toHaveAccessibleName('Recent')
    await expect(sidebar.getByTestId('shell-destination-files')).toHaveCount(0)
    await expect(generalAgent).toHaveAccessibleName('Chat')
    await expect(page.getByTestId('workspace-tab')).toHaveText('Home')
    await expect(page.getByTestId('agent-creator-card')).toBeHidden()
    await page.keyboard.press('Control+Shift+p')
    await expect(page.locator('.ex-palette')).toHaveCount(0)
    await sidebar.getByTestId('shell-destination-agents').click()
    await expect(page.getByTestId('workspace-tab')).toHaveText('Agents')
    await expect(page.getByTestId('agent-creator-card')).toBeVisible()
    await sidebar.getByTestId('shell-destination-scheduler').click()
    await expect(page.getByTestId('workspace-tab')).toHaveText('Automations')
    for (const name of ['Running', 'Run history', 'All tasks']) {
      const filter = page.locator('.schedule-views').getByRole('button', { name, exact: true })
      await filter.click()
      await expect(filter).toHaveAttribute('aria-pressed', 'true')
    }
    await sidebar.getByTestId('shell-destination-home').click()
    await page.keyboard.press('Control+,')
    const settingsSearch = page.locator('.set-search input')
    await settingsSearch.fill('Appearance')
    await settingsSearch.press('Enter')
    await expect(page.locator('.set-nav [data-section="appearance"]')).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await page.locator('.set-header .set-close').click()
    await expect(page.getByTestId('workspace-tab')).toHaveText('Home')
    for (const name of ['Desktop', 'Downloads', 'Pictures', 'Music', 'Videos'])
      await expect(sidebar.getByRole('button', { name, exact: true })).toHaveCount(0)
    const toggle = page.locator('.ex-sidebar-toggle')
    await page.locator('.ex-quick-actions').hover()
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
    await page.locator('.ex-quick-actions').hover()
    await expect(toggle).toHaveCount(0)
    await expect(page.locator('.ex-sidebar-logo')).toHaveCSS('opacity', '1')
    const brandBounds = (await page.getByTestId('shell-window-brand').boundingBox())!
    await page.mouse.move(
      brandBounds.x + brandBounds.width / 2,
      brandBounds.y + brandBounds.height / 2,
    )
    await expect(toggle).toHaveCount(0)
    await expect(page.locator('.ex-sidebar-logo')).toHaveCSS('opacity', '1')
    expect(brandBounds.height).toBe(brandBounds.width)
    await expect(sidebar.locator('.nawa-brand-logo')).toHaveAttribute(
      'src',
      /logo-collapsed.*\.png$/,
    )
    expect(brandBounds.width).toBeLessThan(expandedLogoBounds.width)
    expect(brandBounds.width).toBeLessThanOrEqual((await sidebar.boundingBox())!.width)
    await expect(sidebar.getByRole('button', { name: 'Expand navigation' })).toBeVisible()
    await page.getByTestId('shell-window-brand').click()
    await expect(page.getByTestId('workspace-tab')).toHaveText('Home')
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
    const chats = page.locator('#home-recent-chats + .ex-home-chat-list')
    await expect(chats).toContainText('Workspace planning')
    await expect(chats).toContainText('General planning')
    await chats.getByText('Workspace planning').click()
    await expect(page.locator('.nawa-workspace-chat-title')).toContainText('Workspace planning')
    await page.getByTestId('shell-destination-home').click()
    await chats.getByText('General planning').click()
    await expect(page.getByTestId('shell-agent')).toBeVisible()
    await files.click()
    await page.locator('.ex-explorer-address').dblclick()
    const address = page.locator('.ex-explorer-address input')
    await address.fill(documents)
    await address.press('Enter')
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
    await browser.getByText('Reports', { exact: true }).dblclick()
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
    await browser.getByRole('checkbox', { name: 'Attach to chat: Welcome.md', exact: true }).check()
    await browser.getByText('Welcome.md', { exact: true }).click()
    await expect(page.locator('.ex-file-details')).toContainText('Welcome.md')
    await page.locator('.ex-clear-selection').click()
    await page.screenshot({ path: join(scratch, 'files.png') })
    await page
      .locator('.ex-file-details')
      .getByRole('button', { name: 'Close', exact: true })
      .click()
    await browser
      .getByRole('checkbox', { name: 'Attach to chat: Welcome.md', exact: true })
      .uncheck()

    const workspaceRoot = page.locator('.ex-navigation-folders .ex-tree-row[aria-level="1"]')
    await expect(sidebar.getByRole('checkbox')).toHaveCount(0)
    await workspaceRoot.press('Space')
    await expect(page.locator('.ex-clear-sources')).toContainText('2')
    await workspaceRoot.press('Space')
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
    await expect(chatPanel.locator('.nawa-workspace-expand')).toHaveCount(0)
    await expect(chatPanel).not.toHaveAttribute('aria-modal', 'true')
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
    await sidebar.getByTestId('shell-destination-starred').press('ArrowDown')
    await expect(sidebar.getByTestId('shell-destination-history')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(generalAgent).toBeFocused()

    await page.getByTestId('shell-destination-settings').click()
    await expect(page.locator('.set-panel-host')).toBeVisible()
    await expect(page.locator('.set-nav [role="tab"]')).toHaveCount(10)
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
    await page.locator('.set-nav [role="tab"]').nth(2).click()
    await files.click()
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
    await files.click()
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
    await page.getByTestId('chat-history').click()
    await expect(page.locator('.nawa-history-panel')).toBeVisible()
    await expect(page.getByTestId('workspace-tab')).toHaveText('Chat')
    await page.getByTestId('chat-history').click()
    await workspaceRoot.click()
    await expect(browser.getByText('Welcome.md', { exact: true })).toBeVisible()
    await browser.getByText('Welcome.md', { exact: true }).dblclick()
    await expect(page.locator('.tab-title', { hasText: 'Welcome.md' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'New folder tab', exact: true })).toHaveCount(0)
    const editorSurface = (kind = 'markdown') =>
      app.evaluate(({ BrowserWindow, WebContentsView }, kind) => {
        const window = BrowserWindow.getAllWindows()[0]
        const editor = window.contentView.children.find(
          (child) =>
            child instanceof WebContentsView && child.webContents.getURL().includes(`://${kind}/`),
        )
        return editor instanceof WebContentsView
          ? {
              visible: editor.getVisible(),
              bounds: editor.getBounds(),
              zoom: Math.round(editor.webContents.getZoomFactor() * 100),
            }
          : null
      }, kind)
    const editorVisible = async () => (await editorSurface())?.visible ?? false
    await expect.poll(editorVisible).toBe(true)
    await expect(page.locator('.ex-address-row')).toHaveCount(0)
    const windowZoom = page.getByRole('group', { name: 'App zoom' })
    await windowZoom.getByRole('button', { name: 'Zoom in' }).click()
    await expect.poll(async () => (await editorSurface())?.zoom).toBe(110)
    await windowZoom.getByRole('button', { name: /Reset app zoom/ }).click()
    await expect.poll(async () => (await editorSurface())?.zoom).toBe(100)
    await windowZoom.getByRole('button', { name: 'Zoom out' }).click()
    await expect.poll(async () => (await editorSurface())?.bounds.y).toBe(36)
    await windowZoom.getByRole('button', { name: /Reset app zoom/ }).click()
    await expect.poll(async () => (await editorSurface())?.bounds.y).toBe(40)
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
    await expect(toggle).toHaveCount(0)
    await page.getByTestId('shell-window-brand').click()
    await expect.poll(async () => (await editorSurface('docs'))?.visible).toBe(true)
    await expect.poll(async () => (await editorSurface('docs'))?.bounds.x ?? 0).toBeGreaterThan(180)
    expect((await editorSurface('docs')).bounds.x).toBeCloseTo(
      (await page.locator('.tab-bar').boundingBox()).x,
      0,
    )
    await page.getByTestId('workspace-tab').click()
    await expect(draft).toHaveValue('Keep my workspace conversation')
    await expect.poll(editorVisible).toBe(false)
    // Close the scratch editors while the workspace stays active, before reloading the shell.
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
    })
    await page.evaluate(async () => {
      for (const tab of await window.aiOfficeTabs.list()) {
        if (tab.kind !== 'home') await window.aiOfficeTabs.close(tab.id)
      }
    })
    await expect(page.locator('.tab-document')).toHaveCount(0)
    await expect(draft).toHaveValue('Keep my workspace conversation')
    await chatPanel.locator('.ai-panel-collapse').click()

    await page.getByTestId('shell-destination-home').click()
    await expect(
      page.locator('.ex-home-dashboard:visible').getByText('Welcome.md', { exact: true }),
    ).toBeVisible()
    await page.screenshot({ path: join(scratch, 'home.png') })
    await files.click()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(820, 700))
    await expect(browser).toBeVisible()
    await expect(page.getByTestId('shell-files-add')).toBeVisible()
    await expect(page.getByTestId('shell-files-add')).toBeInViewport()
    await expect(toggle).toHaveCount(0)
    await page.getByRole('button', { name: 'Expand navigation', exact: true }).press('Enter')
    await expect(page.locator('.ex-navigation-folders')).toBeVisible()
    expect(
      (await page.locator('.ex-explorer-navigation').boundingBox())!.width,
    ).toBeGreaterThanOrEqual(180)
    await page.getByRole('button', { name: 'Collapse navigation', exact: true }).click()
    await expect(page.locator('.ex-navigation-folders')).toBeHidden()
    await page.getByTestId('shell-show-chat').click()
    await expect(chatPanel).toBeVisible()
    await expect(chatPanel.locator('.nawa-workspace-expand')).toHaveCount(0)
    const compactChat = (await chatPanel.boundingBox())!
    expect(compactChat.width).toBeLessThan(820)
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
