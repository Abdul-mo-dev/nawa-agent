import { expect, test } from '@playwright/test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { closeAndSaveVideo, launchShell } from './helpers'

test('Home asks which agent to use and only shares folders chosen for that chat', async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), 'nawa-home-chat-'))
  const folder = join(userDataDir, 'Reports')
  await mkdir(folder)
  await writeFile(join(folder, 'summary.md'), 'Summary')
  await writeFile(
    join(userDataDir, 'workspace-folders.json'),
    JSON.stringify({ version: 1, roots: [folder] }),
  )
  const launched = await launchShell({
    onboardingSeen: true,
    userDataDir,
    lang: 'en',
    videoDir: 'home-chat',
  })
  const { page } = launched
  try {
    const newChat = page.locator('.ex-quick-actions').getByRole('button', { name: 'New chat' })
    const item = (name: string) =>
      page.locator('.ex-menu').getByRole('menuitem', { name, exact: true })
    const browser = page.locator('.ex-browser')
    const file = browser.getByText('summary.md', { exact: true })
    const agent = page.getByTestId('shell-agent')
    const context = agent.locator('.nawa-composer-add')
    const draft = agent.locator('textarea')
    await newChat.click()
    await expect(item('Computer Use')).toBeVisible()
    await item('Workspace Agent').click()
    await expect(item('Reports')).toBeVisible()
    await expect(item('Add folder')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(item('Workspace Agent')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(newChat).toBeFocused()
    await newChat.click()
    await item('Workspace Agent').click()
    await item('Reports').click()
    await expect(file).toBeVisible()
    await expect(page.getByTestId('shell-show-chat')).toHaveAttribute('aria-pressed', 'true')
    await expect
      .poll(() =>
        page.evaluate(
          async (folder) => (await window.nawaHistory.list({ folder })).conversations.length,
          folder,
        ),
      )
      .toBe(1)
    await page.getByTestId('shell-show-chat').click()
    await page.getByRole('treeitem', { name: 'Reports', exact: true }).click()
    await expect(page.getByTestId('shell-show-chat')).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('shell-destination-home').click()
    await newChat.click()
    await item('General agent').click()
    await expect(agent).toBeVisible()
    await expect(browser).toBeHidden()
    await expect(agent.locator('.nawa-context-chips .chat-skill-chip')).toHaveCount(0)
    const toolbar = agent.locator('.nawa-composer-toolbar')
    const input = agent.locator('.ai-input-box')
    await expect(toolbar.locator('.nawa-composer-add')).toBeVisible()
    await expect(toolbar.locator('.nawa-chat-model-control')).toBeVisible()
    const menus = (await toolbar.boundingBox())!
    const empty = (await input.boundingBox())!
    expect(Math.abs(empty.y - menus.y - menus.height - 3)).toBeLessThanOrEqual(1)
    // Fractional display scaling rounds each border to a device pixel.
    await expect(draft).toHaveCSS('min-height', '38px')
    expect(Math.abs(empty.height - 60)).toBeLessThanOrEqual(1)
    await expect(agent.locator('.pi-folder-label, .pi-running-folder')).toHaveCount(0)
    await draft.fill('One\nTwo\nThree')
    await expect.poll(async () => (await input.boundingBox())!.height).toBeGreaterThan(empty.height)
    await draft.fill('Keep this draft')
    await expect.poll(async () => (await input.boundingBox())!.height).toBe(empty.height)
    await expect(agent.getByRole('button', { name: 'Tools', exact: true })).toHaveCount(0)
    await page.locator('.nawa-workspace-chat-header .nawa-chat-options-button:visible').click()
    await page.getByRole('menuitem', { name: 'Agent settings' }).click()
    const settings = page.getByRole('dialog', { name: 'Agent settings' })
    await expect(settings.getByLabel('Tool approvals')).toBeVisible()
    await settings.getByRole('button', { name: 'Close' }).click()
    await expect(draft).toHaveValue('Keep this draft')
    await context.click()
    await agent.getByText('Select workspace', { exact: true }).click()
    await agent
      .locator('.nawa-context-actions')
      .getByRole('button', { name: 'Reports', exact: true })
      .click()
    await expect(file).toBeVisible()
    await expect(draft).toHaveValue('Keep this draft')
    await expect(agent.locator('.nawa-context-chips .chat-skill-chip')).toHaveCount(1)
    const bounds = (await browser.boundingBox())!
    expect(bounds.x + bounds.width).toBeLessThanOrEqual((await agent.boundingBox())!.x + 1)
    await browser.getByRole('checkbox', { name: 'Attach to chat: summary.md' }).check()
    await expect(agent.locator('.nawa-context-chips .chat-skill-chip')).toHaveCount(2)
    await page.getByTestId('shell-destination-home').click()
    await newChat.click()
    await item('Computer Use').click()
    await expect(draft).toHaveValue('')
    await expect(browser).toBeHidden()
    await expect(agent.locator('.nawa-context-chips .chat-skill-chip')).toHaveCount(0)
    await page.locator('.tab-page').filter({ hasText: 'General agent' }).click()
    await expect(file).toBeVisible()
    await expect(draft).toHaveValue('Keep this draft')
    await expect(agent.locator('.nawa-context-chips .chat-skill-chip')).toHaveCount(2)
    await agent.getByRole('button', { name: /Remove from chat.*summary/ }).click()
    await expect(
      browser.getByRole('checkbox', { name: 'Attach to chat: summary.md' }),
    ).not.toBeChecked()
    await expect(file).toBeVisible()
    await agent.getByRole('button', { name: /Remove from chat.*Reports/ }).click()
    await expect(browser).toBeHidden()
    await expect(draft).toHaveValue('Keep this draft')
    await page.locator('.nawa-workspace-chat-header .nawa-chat-new:visible').click()
    await expect(draft).toHaveValue('')
    await expect(browser).toBeHidden()
    await expect(agent.locator('.nawa-context-chips .chat-skill-chip')).toHaveCount(0)
    await context.click()
    await agent.getByText('Select workspace', { exact: true }).click()
    await agent
      .locator('.nawa-context-actions')
      .getByRole('button', { name: 'Reports', exact: true })
      .click()
    await expect(file).toBeVisible()
    await page.getByTestId('shell-destination-agents').click()
    await page.locator('.ex-home-agent-card').filter({ hasText: 'General agent' }).click()
    await expect(page.locator('.tab-page').filter({ hasText: 'General agent' })).toHaveCount(2)
    await expect(browser).toBeHidden()
    await expect(agent.locator('.nawa-context-chips .chat-skill-chip')).toHaveCount(0)
    await expect(draft).toHaveValue('')
  } finally {
    await closeAndSaveVideo(launched, 'home-chat')
  }
})

test('the header opens page, agent and document tabs without logo navigation', async () => {
  const launched = await launchShell({ onboardingSeen: true, lang: 'en', videoDir: 'new-tab-menu' })
  const { page } = launched
  try {
    const plus = page.locator('.tab-new-btn')
    const menu = page.locator('.ex-menu')
    const item = (name: string) => menu.getByRole('menuitem', { name, exact: true })
    const tab = (name: string) =>
      page.locator('.tab-page').and(page.getByRole('tab', { name, exact: true }))
    const open = async (name: string) => {
      await plus.click()
      await item(name).click()
      await expect(tab(name)).toHaveAttribute('aria-selected', 'true')
    }
    await expect(plus).toHaveAccessibleName('New tab')
    if (process.platform !== 'darwin') {
      const appMenu = page.locator('.tab-app-menu-btn')
      expect((await appMenu.boundingBox())!.x).toBeGreaterThan((await plus.boundingBox())!.x)
    }
    await open('Settings')
    const logo = page.getByTestId('shell-window-brand')
    await logo.click()
    await expect(tab('Settings')).toHaveAttribute('aria-selected', 'true')
    const toggle = page.locator('.ex-sidebar-toggle')
    const initial = await logo.boundingBox()
    await toggle.click()
    await logo.hover()
    await expect(toggle).toHaveCount(0)
    await expect(logo).toHaveCSS('opacity', '1')
    await expect(logo.locator('img')).toHaveAttribute('src', /logo-collapsed.*\.png$/)
    await logo.click()
    await expect(toggle).toBeVisible()
    expect((await logo.boundingBox())!.width).toBe(initial!.width)
    await expect(tab('Settings')).toHaveAttribute('aria-selected', 'true')
    await open('Home')
    const scratch = await mkdtemp(join(tmpdir(), 'nawa-header-workspace-'))
    const folder = join(scratch, 'Research')
    await mkdir(folder)
    await launched.app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
    })
    await plus.click()
    await expect(item('Workspace Agent')).toHaveCount(0)
    await expect(item('General agent')).toHaveCount(0)
    await item('Workspace').click()
    await expect(tab('Home')).toHaveAttribute('aria-selected', 'true')
    await launched.app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, folder)
    const chooseWorkspace = async () => {
      await plus.click()
      await item('Workspace').click()
    }
    await chooseWorkspace()
    const workspaceTabs = tab('Research')
    await expect(workspaceTabs).toHaveAttribute('aria-selected', 'true')
    const workDraft = page.locator('.nawa-workspace-panel[aria-label="Workspace chat"] textarea')
    await workDraft.fill('Research draft')
    await chooseWorkspace()
    await expect(workspaceTabs).toHaveCount(2)
    await expect(workspaceTabs.last()).toHaveAttribute('aria-selected', 'true')
    await expect(workDraft).toHaveValue('')
    await workDraft.fill('Second draft')
    await workspaceTabs.first().click()
    await expect(workDraft).toHaveValue('Research draft')
    await workspaceTabs.last().click()
    await expect(workDraft).toHaveValue('Second draft')
    await workspaceTabs.last().locator('.tab-close').click()
    await expect(workDraft).toHaveValue('Research draft')
    await expect
      .poll(() =>
        page.evaluate(async (folder) => (await window.nawaHistory.list({ folder })).total, folder),
      )
      .toBe(2)
    await tab('Home').click()
    await page.locator('.ex-quick-actions').getByRole('button', { name: 'New chat' }).click()
    await item('General agent').click()
    await expect(tab('General agent')).toHaveAttribute('aria-selected', 'true')
    await expect(
      page.getByTestId('shell-agent').locator('.nawa-context-chips .chat-skill-chip'),
    ).toHaveCount(0)
    const composer = page.getByTestId('shell-agent').locator('textarea')
    await composer.fill('General draft')
    await open('Computer Use')
    await expect(composer).toHaveValue('')
    await composer.fill('Computer draft')
    await page.evaluate(() =>
      window.nawaGeneralAgent.saveSpecialist({
        name: 'Copy editor',
        instructions: 'Check spelling.',
      }),
    )
    await open('Copy editor')
    await expect(page.getByTestId('shell-agent')).toBeVisible()
    await expect(composer).toHaveValue('')
    const previous = page.getByTestId('chat-previous-tab')
    const next = page.getByTestId('chat-next-tab')
    const history = page.getByTestId('chat-history')
    const all = page.getByTestId('shell-destination-history')
    const popup = page.locator('.nawa-history-panel')
    const heading = popup.locator('.nawa-history-heading strong')
    const rows = popup.locator('.nawa-history-open')
    const expectBeside = async (trigger: typeof history) => {
      await expect(popup).toBeVisible()
      const button = (await trigger.boundingBox())!
      const panel = (await popup.boundingBox())!
      const gap = Math.max(button.x - panel.x - panel.width, panel.x - button.x - button.width)
      expect(gap).toBeCloseTo(8, 0)
      expect(panel.y).toBeLessThanOrEqual(button.y + 1)
      expect(panel.y + panel.height).toBeGreaterThan(button.y)
    }
    await expect(next).toBeDisabled()
    await expect(history).toHaveAccessibleName(/Copy editor/)
    await history.click()
    await expect(heading).toContainText('Copy editor')
    await expectBeside(history)
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('Copy editor')
    await expect(rows.first()).toHaveText('Copy editor')
    await expect(rows.first().locator('.nawa-history-row-title > bdi')).toHaveCSS(
      'font-weight',
      '400',
    )
    await previous.click()
    await expect(heading).toBeHidden()
    await expect(composer).toHaveValue('Computer draft')
    await expect(history).toHaveAccessibleName(/Computer Use/)
    await history.click()
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('Computer Use')
    await next.click()
    await expect(tab('Copy editor')).toHaveAttribute('aria-selected', 'true')
    await all.click()
    await expect(heading).toHaveText('Conversations')
    await expectBeside(all)
    await expect(rows.filter({ hasText: 'Copy editor' })).toHaveCount(1)
    await expect(rows.filter({ hasText: 'Computer Use' })).toHaveCount(1)
    await rows.filter({ hasText: 'Computer Use' }).click()
    await expect(tab('Computer Use')).toHaveAttribute('aria-selected', 'true')
    await expect(heading).toBeHidden()
    await tab('Research').click()
    await history.click()
    await expect(heading).toContainText('Workspace Agent')
    await expectBeside(history)
    await expect(page.locator('.nawa-history-rows[aria-busy="false"]')).toBeVisible()
    await expect(rows.filter({ hasText: /Computer Use|Copy editor/ })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(history).toBeFocused()
    const filesHistory = page.getByTestId('files-history')
    await filesHistory.click()
    await expectBeside(filesHistory)
    await expect(history).toHaveAttribute('aria-expanded', 'false')
    await filesHistory.click()
    await expect(popup).toBeHidden()
    await page.locator('.ex-folder-tab .tab-close').click()
    await expect(page.getByTestId('workspace-tab')).toHaveCount(0)
    await expect(tab('Research')).toHaveAttribute('aria-selected', 'true')
    await tab('General agent').click()
    await expect(composer).toHaveValue('General draft')
    await history.click()
    await expect(heading).toContainText('General agent')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).not.toContainText(/Computer Use|Copy editor/)
    await history.click()
    await tab('Computer Use').click()
    await expect(composer).toHaveValue('Computer draft')
    await tab('Settings').click()
    await expect(page.locator('#shell-settings-page')).toBeVisible()
    await tab('Settings').locator('.tab-close').click()
    await expect(tab('Settings')).toHaveCount(0)
    await plus.click()
    await item('New document').click()
    await item('Markdown').click()
    await expect(page.locator('.tab-document.active')).toBeVisible()
    await logo.click()
    await expect(page.locator('.tab-document.active')).toBeVisible()
    await tab('Copy editor').click()
    await next.click()
    await expect(page.locator('.tab-document.active')).toBeVisible()
    await open('Home')
    await expect(page.locator('.ex-quick-actions')).toBeVisible()
    await all.click()
    await expect(heading).toHaveText('Conversations')
    await expect(rows.filter({ hasText: 'Copy editor' })).toHaveCount(1)
    await all.click()
    await tab('Home').locator('.tab-close').click()
    await expect(tab('Research')).toHaveAttribute('aria-selected', 'true')
    await expect(previous).toBeDisabled()
    await workspaceTabs.first().locator('.tab-close').click()
    await expect(tab('General agent')).toHaveAttribute('aria-selected', 'true')
    await expect(workDraft).toHaveCount(0)
    await expect(composer).toHaveValue('General draft')
    await expect
      .poll(() =>
        page.evaluate(
          async (path) => (await window.nawaHistory.list({ folder: path })).total,
          folder,
        ),
      )
      .toBe(2)
    await tab('Copy editor').click()
    await composer.fill('Original editor draft')
    await page.locator('.nawa-workspace-chat-header .nawa-chat-new').click()
    await expect(composer).toHaveValue('')
    await history.click()
    await expect(heading).toContainText('Copy editor')
    await expect(rows).toHaveCount(2)
    await rows.last().click()
    await expect(composer).toHaveValue('Original editor draft')
    await previous.click()
    await next.click()
    await expect(composer).toHaveValue('Original editor draft')
  } finally {
    await closeAndSaveVideo(launched, 'new-tab-menu')
  }
})
