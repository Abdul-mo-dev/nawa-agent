import { test, expect } from '@playwright/test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { DEFAULT_RAG_SETTINGS } from '../apps/shell/src/shared/rag-api'
import { join } from 'node:path'
import { launchShell, closeAndSaveVideo } from './helpers'

for (const [lang, workspaceLabel, agentLabel, removedLabel] of [
  ['en', 'Workspace', 'Chat', 'Ask AI'],
  ['ja', 'ワークスペース', 'チャット', 'AIに質問'],
  ['ar', 'مساحة العمل', 'الدردشة', 'اسأل الذكاء الاصطناعي'],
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
      const workspace = sidebar.getByTestId('shell-destination-recent')
      const agent = sidebar.getByTestId('shell-destination-chat')
      const historyPopup = page.locator('.nawa-history-panel')
      const panel = page.locator('.nawa-workspace-control-panel')
      const activeChat = panel.locator('.nawa-workspace-panel:not([hidden])')
      const browser = page.locator('.ex-browser')
      await expect(sidebar.getByRole('button', { name: workspaceLabel, exact: true })).toHaveCount(
        0,
      )
      await expect(agent).toHaveAccessibleName(agentLabel)
      await expect(sidebar.getByTestId('shell-destination-agents')).toBeVisible()
      await expect(page.locator('.ex-folder-tab-add')).toHaveCount(0)
      await expect(page.getByRole('button', { name: removedLabel, exact: true })).toHaveCount(0)
      await sidebar.getByTestId('shell-destination-home').press('ArrowDown')
      await expect(sidebar.getByTestId('shell-destination-recent')).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(sidebar.getByTestId('shell-destination-starred')).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(sidebar.getByTestId('shell-destination-history')).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(agent).toBeFocused()
      await expect(
        sidebar.locator(
          '[data-testid="shell-destination-scheduler"] + .ex-files-navigation .ex-navigation-folders',
        ),
      ).toBeVisible()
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
        await expect(sidebar.getByTestId('shell-destination-recent')).toBeVisible()
        await expect(sidebar.getByTestId('shell-destination-starred')).toBeVisible()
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
        await expect(activeChat.locator('.nawa-composer-toolbar .nawa-composer-add')).toHaveCount(1)
        await context.click()
        const contextPanel = activeChat.locator('.nawa-chat-context-menu')
        await expect(contextPanel).toBeVisible()
        await expect(contextPanel.locator('.nawa-context-details')).toHaveCount(
          value === 'workspace' ? 1 : 0,
        )
        await page.keyboard.press('Escape')
        await expect(contextPanel).toHaveCount(0)
        if (value === 'workspace') await expect(browser).toBeVisible()
        else await expect(browser).toBeHidden()
        const composer = activeChat.locator('textarea')
        await composer.fill(drafts[value])
        const textarea = await composer.elementHandle()
        await sidebar.getByTestId('shell-destination-settings').click()
        await expect(page.locator('.set-panel-host')).toBeVisible()
        const settingsTab = page.getByTestId('workspace-tab')
        await expect(settingsTab).toHaveAttribute('aria-selected', 'true')
        await destination.click()
        await expect(settingsTab).toHaveText(value === 'agent' ? agentLabel : workspaceLabel)
        await expect(composer).toHaveValue(drafts[value])
        expect(await textarea!.evaluate((node) => node.isConnected)).toBe(true)
        const historyButton = page.getByTestId('chat-history')
        await historyButton.click()
        await expect(historyPopup).toBeVisible()
        expect((await historyPopup.boundingBox())!.height).toBeCloseTo(
          (await panel.boundingBox())!.height,
          0,
        )
        expect((await historyPopup.boundingBox())!.width).toBeLessThanOrEqual(300)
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
      const allHistory = sidebar.getByTestId('shell-destination-history')
      await allHistory.click()
      await expect(historyPopup).toBeVisible()
      const anchor = (await allHistory.boundingBox())!
      const popup = (await historyPopup.boundingBox())!
      const header = (await page.locator('.tab-bar').boundingBox())!
      const footer = (await page.locator('.ex-app-footer').boundingBox())!
      expect(popup.y).toBeGreaterThanOrEqual(header.y + header.height)
      expect(popup.y + popup.height).toBeLessThanOrEqual(footer.y)
      await expect(historyPopup.getByRole('searchbox')).toHaveCount(0)
      await historyPopup.locator('.nawa-history-search-toggle').click()
      await expect(historyPopup.getByRole('searchbox')).toBeFocused()
      const gap =
        lang === 'ar' ? anchor.x - popup.x - popup.width : popup.x - anchor.x - anchor.width
      expect(gap).toBeCloseTo(8, 0)
      await page.keyboard.press('Escape')
      await expect(allHistory).toBeFocused()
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
      await page.getByTestId('shell-show-chat').click()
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
    await page.getByTestId('shell-destination-recent').click()
    await page.locator('.ex-explorer-address').dblclick()
    const address = page.locator('.ex-explorer-address input')
    await address.fill(folder)
    await address.press('Enter')
    const directoryToolbar = page.locator('.ex-command-bar')
    const directoryMore = directoryToolbar.getByRole('button', {
      name: 'More actions',
      exact: true,
    })
    await expect(directoryToolbar.getByRole('button', { name: 'Cut', exact: true })).toHaveCount(0)
    await expect(directoryToolbar.getByRole('button', { name: 'Chat', exact: true })).toHaveCount(0)
    await expect(page.locator('.ex-desktop-status button')).toHaveCount(0)
    for (const name of ['Indexing', 'Data analysis']) {
      const button = directoryToolbar.getByRole('button', { name, exact: true })
      await expect(button).toBeEnabled()
      await button.click()
      const review = page.getByRole('dialog', { name, exact: true })
      await expect(review).toContainText('sales.csv')
      await review.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(review).toBeHidden()
      await expect(button).toBeFocused()
    }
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
    const context = panel.getByRole('button', { name: 'Add context', exact: true })
    const popup = panel.getByRole('region', { name: 'Add context', exact: true })
    await context.click()
    await expect(popup.getByRole('button', { name: 'Prepare & export', exact: true })).toHaveCount(
      0,
    )
    await page.keyboard.press('Escape')
    await page
      .locator('.ex-browser')
      .getByRole('checkbox', { name: 'Attach to chat: sales.csv', exact: true })
      .check()
    await expect(directoryToolbar.getByRole('button', { name: 'Cut', exact: true })).toHaveCount(0)
    await page.locator('.ex-file-row .ex-file-name').filter({ hasText: 'sales.csv' }).click()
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
    await expect(panel.locator('.nawa-context-chips')).toContainText('sales.csv')
    await expect(
      directoryToolbar.getByRole('button', { name: 'Prepare & export', exact: true }),
    ).toBeVisible()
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
    for (const name of [
      'New',
      'Sort',
      'View',
      'Indexing',
      'Data analysis',
      'Sources',
      'Details pane',
      'More actions',
    ]) {
      await expect(directoryToolbar.getByRole('button', { name, exact: true })).toBeInViewport()
    }
    await expect(directoryToolbar.locator('.ex-command-label').first()).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('directory-compact.png') })
    await expect(
      page.getByRole('checkbox', { name: 'Attach to chat: sales.csv', exact: true }),
    ).toBeChecked()
    await page.locator('.ex-file-row .ex-file-name').filter({ hasText: 'sales.csv' }).click()
    for (const name of [
      'Cut',
      'Copy',
      'Clear selection',
      'Indexing',
      'Data analysis',
      'Sources',
      'More actions',
    ]) {
      await expect(directoryToolbar.getByRole('button', { name, exact: true })).toBeInViewport()
    }
  } finally {
    await closeAndSaveVideo(launched, 'workspace-context')
  }
})

test('directory ribbon embeds a CSV and prepares its tables independently', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'nawa-ribbon-'))
  const csv = join(folder, 'sales.csv')
  await writeFile(csv, 'id,amount\nA,25\nB,35\n')
  const launched = await launchShell({
    onboardingSeen: true,
    settings: { defaultSaveDir: folder },
    videoDir: 'directory-preparation',
  })
  const { page } = launched
  let requests = 0
  const server = createServer(async (request, response) => {
    if (request.url !== '/v1/embeddings') {
      response.writeHead(404).end()
      return
    }
    let body = ''
    for await (const chunk of request) body += chunk
    const { input } = JSON.parse(body) as { input: string[] }
    requests++
    response.setHeader('Content-Type', 'application/json')
    response.end(
      JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [0.6, 0.8] })) }),
    )
  })
  try {
    await new Promise<void>((resolve, reject) =>
      server.once('error', reject).listen(0, '127.0.0.1', resolve),
    )
    const address = server.address() as { port: number }
    await page.evaluate(
      async (settings) => {
        await window.nawaRag.save(settings)
      },
      {
        ...DEFAULT_RAG_SETTINGS,
        enabled: true,
        model: 'test-embeddings',
        dimensions: 2,
        tokenizer: 'conservative',
        baseUrl: 'http://127.0.0.1:' + address.port + '/v1',
      },
    )
    await page.getByTestId('shell-destination-recent').click()
    await page.locator('.ex-explorer-address').dblclick()
    const entry = page.locator('.ex-explorer-address input')
    await entry.fill(folder)
    await entry.press('Enter')
    const ribbon = page.locator('.ex-command-bar')
    await ribbon.getByRole('button', { name: 'Indexing', exact: true }).click()
    await page.getByRole('button', { name: 'Start indexing', exact: true }).click()
    await expect
      .poll(() =>
        page.evaluate(async (path) => (await window.nawaRag.statuses([path]))[0]?.status, csv),
      )
      .toBe('embedded')
    expect(requests).toBeGreaterThan(0)
    const before = requests
    const tableStatus = () =>
      page.evaluate(async (path) => (await window.nawaAnalytics.statuses([path]))[0], csv)
    expect((await tableStatus()).state).toBe('not-imported')
    await page.locator('.ex-file-row .ex-file-name').filter({ hasText: 'sales.csv' }).click()
    await ribbon.getByRole('button', { name: 'Data analysis', exact: true }).click()
    await expect.poll(async () => (await tableStatus()).state).toMatch(/^(ready|needs-review)$/)
    expect((await tableStatus()).tables).toBe(1)
    expect(requests).toBe(before)
    const checked = page.locator('.ex-file-row input[type=checkbox]')
    await expect(checked).not.toBeChecked()
    await page.locator('.ex-batch-progress').click()
    const panel = page.locator('dialog.ex-prep-panel')
    await expect(panel).toContainText('sales.csv')
    await expect(panel.getByRole('progressbar')).toHaveCount(2)
    await expect(panel).toContainText('Needs review')
    await page.screenshot({ path: test.info().outputPath('preparation.png') })
    await panel.getByRole('button', { name: 'Review table data', exact: true }).click()
    await panel.getByRole('button', { name: 'Review table', exact: true }).click()
    const policy = page.getByRole('dialog', { name: /Review table ·/ })
    await policy.getByRole('checkbox', { name: /I confirm/ }).check()
    await policy.getByRole('button', { name: 'Validate and approve table' }).click()
    await expect(policy).toBeHidden()
    await panel.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(panel.getByText('Agent ready', { exact: true })).toBeVisible()
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(page.locator('.ex-file-row [data-ready="agentReady"]')).toBeVisible()
    await ribbon.getByRole('button', { name: 'Sources', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Use indexed directory', exact: true }).click()
    await expect(panel).toContainText('sales.csv')
    await page.screenshot({ path: test.info().outputPath('indexed-directory.png') })
    await panel.getByRole('button', { name: /Attach to chat/ }).click()
    await expect(checked).toBeChecked()
    const chat = page.locator('.nawa-workspace-control-panel')
    await chat.getByRole('button', { name: 'Add context', exact: true }).click()
    await expect(chat.locator('.nawa-context-chips')).toContainText('sales.csv')
    await expect(
      chat.getByRole('button', { name: 'Use indexed directory', exact: true }),
    ).toHaveCount(0)
    await page.keyboard.press('Escape')
    await ribbon.getByRole('button', { name: 'Sources', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Use indexed directory', exact: true }).click()
    await panel.getByRole('button', { name: 'Agent chat', exact: true }).click()
    await expect(page.locator('#shell-agent-page')).toBeVisible()
  } finally {
    server.close()
    await closeAndSaveVideo(launched, 'directory-preparation')
  }
})

test('Settings keeps its draft behind a document and closes back to the file', async () => {
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'settings-tab' })
  const { app, page } = launched
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
    const path = join(launched.userDataDir, 'settings-tab-test.md')
    await writeFile(path, '# Test document\n')
    await page.evaluate((file) => window.aiOffice.openPath(file), path)
    const fileTab = page.getByRole('tab', { name: 'settings-tab-test.md', exact: true })
    const settings = page.getByTestId('shell-destination-settings')
    const settingsTab = page.getByTestId('workspace-tab')
    const settingsPanel = page.locator('#shell-settings-page')
    await expect(fileTab).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.ex-folder-tab-add')).toHaveCount(0)
    await settings.click()
    await expect(settingsTab).toHaveAttribute('aria-selected', 'true')
    await expect(fileTab).toHaveAttribute('aria-selected', 'false')
    await expect(settingsPanel).toBeVisible()
    const section = settingsPanel.locator('.set-nav [data-section="aiModel"]')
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
    await settingsPanel.locator('.set-close').click()
    await expect(page.getByRole('alertdialog')).toContainText('Discard unsaved settings?')
    await page.getByRole('button', { name: 'Keep editing', exact: true }).click()
    await expect(profileName).toHaveValue('Unsaved settings draft')
    await settingsPanel.locator('.set-close').click()
    await page.getByRole('button', { name: 'Discard and close', exact: true }).click()
    await expect(settingsTab).toHaveText('Home')
    await expect(fileTab).toHaveAttribute('aria-selected', 'true')
    await expect(settingsPanel).toHaveCount(0)
  } finally {
    await closeAndSaveVideo(launched, 'settings-tab')
  }
})
